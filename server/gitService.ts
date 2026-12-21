import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { controlContainer } from './dockerService.ts';
import { scanRepoForLeakedSecrets } from './envVaultService.ts';
import {
  clearDefaultOrg,
  clearGithubAppConfig,
  clearGlobalPat,
  deleteEncryptedRepoToken,
  getDefaultOrg,
  getEncryptedRepoToken,
  getGithubAppSecrets,
  getGlobalPat,
  hasStoredRepoToken,
  saveDefaultOrg,
  saveGlobalPat,
  setEncryptedRepoToken,
} from './githubAuthStore.ts';
import {
  applyRepoBranchProtection,
  clearGithubAppTokenCache,
  configureAndVerifyGithubApp,
  GithubApiError,
  type GithubAuthMode,
  type GithubVerificationReport,
  githubRequest,
  resolveGithubCredential,
  sanitizeSecretText,
  setGithubDefaultBranch,
  verifyGithubCapabilities,
} from './githubClient.ts';
import type { RepoCreationProgressEvent } from './repoQuickstartService.ts';
import { scaffoldStackFiles } from './templates/stackScaffolder.ts';
import { getTemplateById, getTemplateKind } from './templates/stackTemplates.ts';

const execFileAsync = promisify(execFile);

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getRemotesRoot(): string {
  return path.join(getWorkspacesRoot(), '_remotes');
}

function getRegistryFile(): string {
  return path.join(getWorkspacesRoot(), 'registry.json');
}

export type SyncStrategy = 'rebase-autostash' | 'merge' | 'ff-only';
export type PostPullAction = 'none' | 'npm_install' | 'npm_build' | 'npm_install_and_build';

export interface SyncPolicy {
  strategy: SyncStrategy;
  autoSnapshot: boolean;
  autoSyncOnWebhook: boolean;
  useStagingBranch: boolean;
  stagingBranchName: string;
  postPullAction: PostPullAction;
  protectedPaths: string[];
  driftIntervalMinutes: number;
  linkedContainers: string[];
}

export interface BranchSetupState {
  defaultBranch: string;
  prodBranch: string;
  stagingBranch: string;
  hasMain: boolean;
  hasDevelop: boolean;
  mainPushed: boolean;
  developPushed: boolean;
  defaultBranchSet: boolean;
  mainProtected: boolean;
  pendingSteps: Array<'push_main' | 'push_develop' | 'set_default_branch' | 'protect_main'>;
  warnings: string[];
  updatedAt: string;
}

export interface ManagedRepo {
  id: string;
  name: string;
  localPath: string;
  remoteUrl: string;
  githubOwnerRepo: string | null;
  branch: string;
  isSandbox: boolean;
  bareRemotePath?: string;
  templateId?: string;
  projectId?: string;
  kind?: 'backend' | 'frontend';
  branchSetup?: BranchSetupState;
  policy: SyncPolicy;
  createdAt: string;
  lastSyncAt: string | null;
}

export interface SyncLogEntry {
  id: string;
  repoId: string;
  repoName: string;
  direction: 'github-to-server' | 'server-to-github' | 'bidirectional' | 'fetch' | 'webhook' | 'rollback' | 'conflict-resolve';
  status: 'success' | 'conflict' | 'error' | 'info';
  summary: string;
  details: string;
  commitHash?: string;
  durationMs: number;
  timestamp: string;
}

export interface RepoFileChange {
  path: string;
  status: 'modified' | 'added' | 'deleted' | 'untracked' | 'conflicted' | 'renamed';
  code: string;
}

export interface CommitInfo {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  message: string;
  refs: string;
}

export interface SnapshotTag {
  name: string;
  commit: string;
  date: string;
}

export interface RepoStatusDetail {
  repo: Omit<ManagedRepo, 'localPath' | 'bareRemotePath'> & {
    hasToken: boolean;
    workspaceFolder: string;
    workspacePath: string;
    absoluteWorkspacePath: string;
  };
  currentBranch: string;
  branches: string[];
  ahead: number;
  behind: number;
  changes: RepoFileChange[];
  conflicts: string[];
  commits: CommitInfo[];
  snapshots: SnapshotTag[];
  stateLabel: 'Synchronisé' | 'Serveur en avance' | 'GitHub en avance' | 'Divergence' | 'Conflit' | 'Modifications locales';
  githubMeta?: {
    stars: number;
    openIssues: number;
    defaultBranch: string;
    visibility: string;
    pushedAt: string;
  } | null;
}

let syncLogs: SyncLogEntry[] = [];

const SAFE_REF_REGEX = /^[a-zA-Z0-9._/-]+$/;
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const GITHUB_HTTPS_REGEX = /^https:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/.*)?\/?$/;
const GITHUB_SSH_REGEX = /^git@github\.com:([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?$/;
const GITHUB_SHORTHAND_REGEX = /^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?$/;

export function assertSafeRef(ref: string): string {
  const trimmed = ref.trim();
  if (!trimmed || trimmed.startsWith('-') || trimmed.includes('..') || !SAFE_REF_REGEX.test(trimmed)) {
    throw new Error(`Nom de référence Git invalide : ${ref}`);
  }
  return trimmed;
}

export function resolveSafeRepoFile(repoDir: string, relPath: string): string {
  const cleaned = relPath.replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) {
    throw new Error('Chemin de fichier invalide.');
  }
  const resolved = path.resolve(repoDir, cleaned);
  if (!resolved.startsWith(repoDir + path.sep)) {
    throw new Error('Accès hors du répertoire du dépôt interdit.');
  }
  const relative = path.relative(repoDir, resolved);
  if (relative === '.git' || relative.startsWith('.git' + path.sep)) {
    throw new Error('Modification directe du dossier .git interdite.');
  }
  return resolved;
}

function defaultPolicy(): SyncPolicy {
  return {
    strategy: 'rebase-autostash',
    autoSnapshot: true,
    autoSyncOnWebhook: false,
    useStagingBranch: false,
    stagingBranchName: 'sync/server-live',
    postPullAction: 'none',
    protectedPaths: ['.env', '.env.local', 'uploads/', 'logs/'],
    driftIntervalMinutes: 5,
    linkedContainers: [],
  };
}

async function getEffectiveToken(repoId: string): Promise<string | undefined> {
  const repoToken = await getEncryptedRepoToken(repoId);
  const cred = await resolveGithubCredential({ repoToken }).catch(() => null);
  return cred?.token || repoToken || (await getGlobalPat()) || process.env.GITHUB_TOKEN?.trim() || undefined;
}

export function sanitizeGitSecrets(text: string, token?: string): string {
  return sanitizeSecretText(text, token);
}

export function buildGitAuthEnv(baseEnv: NodeJS.ProcessEnv, token?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...baseEnv,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
  };
  const trimmedToken = token?.trim();
  if (trimmedToken) {
    const basic = Buffer.from(`x-access-token:${trimmedToken}`, 'utf-8').toString('base64');
    const parsedCount = Number.parseInt(String(baseEnv.GIT_CONFIG_COUNT || '0'), 10);
    const idx = Number.isFinite(parsedCount) && parsedCount >= 0 ? parsedCount : 0;
    env.GIT_CONFIG_COUNT = String(idx + 1);
    env[`GIT_CONFIG_KEY_${idx}`] = 'http.extraheader';
    env[`GIT_CONFIG_VALUE_${idx}`] = `AUTHORIZATION: basic ${basic}`;
  }
  return env;
}

async function runGit(
  cwd: string,
  args: string[],
  token?: string
): Promise<{ stdout: string; stderr: string }> {
  const env = buildGitAuthEnv(process.env, token);
  try {
    const res = await execFileAsync('git', args, {
      cwd,
      env,
      maxBuffer: 4 * 1024 * 1024,
    });
    return {
      stdout: sanitizeGitSecrets(res.stdout, token),
      stderr: sanitizeGitSecrets(res.stderr, token),
    };
  } catch (err: unknown) {
    const rawErr = err as Error & {
      stdout?: string;
      stderr?: string;
      cmd?: string;
      code?: string | number;
    };
    const sanitizedMsg = sanitizeGitSecrets(
      rawErr?.message || 'Erreur lors de l’exécution de git.',
      token
    );
    const wrapped = new Error(sanitizedMsg) as Error & {
      stdout?: string;
      stderr?: string;
      cmd?: string;
      code?: string | number;
    };
    if (typeof rawErr?.stdout === 'string') {
      wrapped.stdout = sanitizeGitSecrets(rawErr.stdout, token);
    }
    if (typeof rawErr?.stderr === 'string') {
      wrapped.stderr = sanitizeGitSecrets(rawErr.stderr, token);
    }
    if (typeof rawErr?.cmd === 'string') {
      wrapped.cmd = sanitizeGitSecrets(rawErr.cmd, token);
    }
    if (rawErr?.code !== undefined) {
      wrapped.code = rawErr.code;
    }
    throw wrapped;
  }
}

async function ensureGitIdentity(cwd: string): Promise<void> {
  try {
    await runGit(cwd, ['config', 'user.name']);
  } catch {
    await runGit(cwd, ['config', 'user.name', 'Git Sync Manager']);
  }
  try {
    await runGit(cwd, ['config', 'user.email']);
  } catch {
    await runGit(cwd, ['config', 'user.email', 'sync-manager@local.server']);
  }
}

function addLog(entry: Omit<SyncLogEntry, 'id' | 'timestamp'>): SyncLogEntry {
  const item: SyncLogEntry = {
    ...entry,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
  };
  syncLogs = [item, ...syncLogs].slice(0, 120);
  return item;
}

async function readRegistry(): Promise<ManagedRepo[]> {
  try {
    const raw = await fs.readFile(getRegistryFile(), 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeRegistry(repos: ManagedRepo[]): Promise<void> {
  await fs.mkdir(getWorkspacesRoot(), { recursive: true });
  await fs.writeFile(getRegistryFile(), JSON.stringify(repos, null, 2), 'utf-8');
}

export async function initializeWorkspaces(): Promise<void> {
  await fs.mkdir(getWorkspacesRoot(), { recursive: true });
  await fs.mkdir(getRemotesRoot(), { recursive: true });

  const existing = await readRegistry();
  if (existing.length > 0) {
    const sb = existing.find((r) => r.id === 'sandbox-platforme');
    if (sb) {
      const composePath = path.join(sb.localPath, 'docker-compose.yml');
      const hasCompose = await fs.access(composePath).then(() => true).catch(() => false);
      if (!hasCompose) {
        await fs.writeFile(
          composePath,
          `services:
  nginx-proxy:
    image: nginx:1.27-alpine
    container_name: proxy-gateway
    ports:
      - "80:80"
      - "443:443"
    networks:
      - frontend-net

  web-platform:
    image: node:22-alpine
    container_name: platforme-web
    ports:
      - "3000:3000"
    networks:
      - frontend-net
      - backend-net

  api-worker:
    image: node:22-alpine
    container_name: api-sync-worker
    ports:
      - "4000:4000"
    networks:
      - backend-net

  postgres-db:
    image: postgres:18.7-alpine
    container_name: postgres-primary
    ports:
      - "5432:5432"
    networks:
      - backend-net

networks:
  frontend-net:
    driver: bridge
  backend-net:
    driver: bridge
`,
          'utf-8'
        );
        await ensureGitIdentity(sb.localPath);
        await runGit(sb.localPath, ['add', 'docker-compose.yml']);
        await runGit(sb.localPath, ['commit', '-m', 'chore: ajout architecture docker-compose']);
        await runGit(sb.localPath, ['push', 'origin', sb.branch]);
      }
    }
    return;
  }

  // Provision a real interactive sandbox repo with an actual bare remote mirror
  const sandboxId = 'sandbox-platforme';
  const bareDir = path.join(getRemotesRoot(), 'platforme-prod.git');
  const workDir = path.join(getWorkspacesRoot(), sandboxId);

  await fs.mkdir(bareDir, { recursive: true });
  await runGit(bareDir, ['init', '--bare', '-b', 'main']);

  await fs.mkdir(workDir, { recursive: true });
  await runGit(workDir, ['init', '-b', 'main']);
  await ensureGitIdentity(workDir);

  await fs.writeFile(
    path.join(workDir, 'README.md'),
    `# Plateforme Production — Sandbox Bidirectionnel\n\nDépôt réel initialisé sur votre serveur pour tester la synchronisation bidirectionnelle avec GitHub.\n`,
    'utf-8'
  );
  await fs.writeFile(
    path.join(workDir, '.gitignore'),
    `node_modules/\n.env\n.env.local\nuploads/\nlogs/\n`,
    'utf-8'
  );
  await fs.writeFile(
    path.join(workDir, 'config.json'),
    JSON.stringify({ appName: 'Plateforme Production', version: '1.0.0', syncMode: 'bidirectional' }, null, 2) + '\n',
    'utf-8'
  );
  await fs.writeFile(
    path.join(workDir, 'docker-compose.yml'),
    `services:
  nginx-proxy:
    image: nginx:1.27-alpine
    container_name: proxy-gateway
    ports:
      - "80:80"
      - "443:443"
    networks:
      - frontend-net

  web-platform:
    image: node:22-alpine
    container_name: platforme-web
    ports:
      - "3000:3000"
    networks:
      - frontend-net
      - backend-net

  api-worker:
    image: node:22-alpine
    container_name: api-sync-worker
    ports:
      - "4000:4000"
    networks:
      - backend-net

  postgres-db:
    image: postgres:18.7-alpine
    container_name: postgres-primary
    ports:
      - "5432:5432"
    networks:
      - backend-net

networks:
  frontend-net:
    driver: bridge
  backend-net:
    driver: bridge
`,
    'utf-8'
  );

  await runGit(workDir, ['add', '.']);
  await runGit(workDir, ['commit', '-m', 'chore: initialisation plateforme serveur']);
  await runGit(workDir, ['remote', 'add', 'origin', bareDir]);
  await runGit(workDir, ['push', '-u', 'origin', 'main']);

  // Seed one incoming commit directly via a temp clone so user sees live GitHub-ahead state or clean sync
  const sandboxRepo: ManagedRepo = {
    id: sandboxId,
    name: 'plateforme-prod (Sandbox Serveur ↔ Remote)',
    localPath: workDir,
    remoteUrl: bareDir,
    githubOwnerRepo: null,
    branch: 'main',
    isSandbox: true,
    bareRemotePath: bareDir,
    policy: defaultPolicy(),
    createdAt: new Date().toISOString(),
    lastSyncAt: new Date().toISOString(),
  };

  await writeRegistry([sandboxRepo]);

  addLog({
    repoId: sandboxId,
    repoName: sandboxRepo.name,
    direction: 'bidirectional',
    status: 'info',
    summary: 'Sandbox bidirectionnel initialisé',
    details: 'Dépôt Git local et miroir distant prêts sur le serveur (branche main).',
    durationMs: 120,
  });
}

async function getRepoOrThrow(id: string): Promise<ManagedRepo> {
  if (!SAFE_ID_REGEX.test(id)) {
    throw new Error('Identifiant de dépôt invalide.');
  }
  const repos = await readRegistry();
  const found = repos.find((r) => r.id === id);
  if (!found) {
    throw new Error('Dépôt introuvable.');
  }
  return found;
}

async function updateRepoRecord(updated: ManagedRepo): Promise<void> {
  const repos = await readRegistry();
  const next = repos.map((r) => (r.id === updated.id ? updated : r));
  await writeRegistry(next);
}

function parsePorcelainStatus(output: string): {
  branch: string;
  ahead: number;
  behind: number;
  changes: RepoFileChange[];
  conflicts: string[];
} {
  let branch = 'main';
  let ahead = 0;
  let behind = 0;
  const changes: RepoFileChange[] = [];
  const conflicts: string[] = [];

  for (const line of output.split('\n')) {
    if (!line) continue;
    if (line.startsWith('# branch.head ')) {
      branch = line.slice('# branch.head '.length).trim();
    } else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(\d+)\s+-(\d+)/);
      if (m) {
        ahead = Number(m[1]);
        behind = Number(m[2]);
      }
    } else if (line.startsWith('u ')) {
      const parts = line.split(' ');
      const filePath = parts.slice(10).join(' ');
      conflicts.push(filePath);
      changes.push({ path: filePath, status: 'conflicted', code: 'UU' });
    } else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const xy = line.slice(2, 4);
      const parts = line.split('\t')[0].split(' ');
      const filePath = line.startsWith('2 ')
        ? line.split('\t')[1] || parts[parts.length - 1]
        : parts.slice(8).join(' ');
      let status: RepoFileChange['status'] = 'modified';
      if (xy.includes('A')) status = 'added';
      else if (xy.includes('D')) status = 'deleted';
      else if (xy.includes('R')) status = 'renamed';
      changes.push({ path: filePath, status, code: xy });
    } else if (line.startsWith('? ')) {
      const filePath = line.slice(2);
      changes.push({ path: filePath, status: 'untracked', code: '??' });
    }
  }

  return { branch, ahead, behind, changes, conflicts };
}

async function fetchGithubMetadata(ownerRepo: string, token?: string) {
  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Git-Sync-Manager',
    };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`https://api.github.com/repos/${ownerRepo}`, {
      headers,
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return {
      stars: Number(data.stargazers_count ?? 0),
      openIssues: Number(data.open_issues_count ?? 0),
      defaultBranch: String(data.default_branch ?? 'main'),
      visibility: String(data.visibility ?? (data.private ? 'private' : 'public')),
      pushedAt: String(data.pushed_at ?? ''),
    };
  } catch {
    return null;
  }
}

export async function getRepoStatus(id: string): Promise<RepoStatusDetail> {
  const repo = await getRepoOrThrow(id);
  const { stdout: statusOut } = await runGit(repo.localPath, [
    'status',
    '--porcelain=v2',
    '--branch',
  ]);
  const parsed = parsePorcelainStatus(statusOut);

  let branches: string[] = [parsed.branch];
  try {
    const { stdout: brOut } = await runGit(repo.localPath, [
      'branch',
      '--format=%(refname:short)',
    ]);
    branches = brOut
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    // ignore
  }

  let commits: CommitInfo[] = [];
  try {
    const { stdout: logOut } = await runGit(repo.localPath, [
      'log',
      '-n',
      '15',
      '--pretty=format:%H|%h|%an|%aI|%s|%D',
    ]);
    commits = logOut
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [hash, shortHash, author, date, message, refs] = line.split('|');
        return { hash, shortHash, author, date, message, refs: refs || '' };
      });
  } catch {
    commits = [];
  }

  let snapshots: SnapshotTag[] = [];
  try {
    const { stdout: tagOut } = await runGit(repo.localPath, [
      'for-each-ref',
      '--sort=-creatordate',
      '--format=%(refname:short)|%(objectname:short)|%(creatordate:iso-strict)',
      'refs/tags/backup/*',
    ]);
    snapshots = tagOut
      .split('\n')
      .filter(Boolean)
      .slice(0, 8)
      .map((line) => {
        const [name, commit, date] = line.split('|');
        return { name, commit, date };
      });
  } catch {
    snapshots = [];
  }

  let stateLabel: RepoStatusDetail['stateLabel'] = 'Synchronisé';
  if (parsed.conflicts.length > 0) stateLabel = 'Conflit';
  else if (parsed.ahead > 0 && parsed.behind > 0) stateLabel = 'Divergence';
  else if (parsed.behind > 0) stateLabel = 'GitHub en avance';
  else if (parsed.ahead > 0) stateLabel = 'Serveur en avance';
  else if (parsed.changes.length > 0) stateLabel = 'Modifications locales';

  const effectiveToken = repo.githubOwnerRepo ? await getEffectiveToken(repo.id) : undefined;
  const githubMeta = repo.githubOwnerRepo
    ? await fetchGithubMetadata(repo.githubOwnerRepo, effectiveToken)
    : null;
  const storedRepoToken = await hasStoredRepoToken(repo.id);
  const appSecrets = await getGithubAppSecrets();

  return {
    repo: {
      id: repo.id,
      name: repo.name,
      remoteUrl: repo.remoteUrl,
      githubOwnerRepo: repo.githubOwnerRepo,
      branch: parsed.branch || repo.branch,
      isSandbox: repo.isSandbox,
      templateId: repo.templateId,
      projectId: repo.projectId,
      kind: repo.kind,
      branchSetup: repo.branchSetup,
      policy: repo.policy,
      createdAt: repo.createdAt,
      lastSyncAt: repo.lastSyncAt,
      hasToken: Boolean(storedRepoToken || effectiveToken || appSecrets),
      workspaceFolder: path.basename(repo.localPath),
      workspacePath: path.relative(process.cwd(), repo.localPath) || `.git-sync-workspaces/${path.basename(repo.localPath)}`,
      absoluteWorkspacePath: repo.localPath,
    },
    currentBranch: parsed.branch || repo.branch,
    branches,
    ahead: parsed.ahead,
    behind: parsed.behind,
    changes: parsed.changes,
    conflicts: parsed.conflicts,
    commits,
    snapshots,
    stateLabel,
    githubMeta,
  };
}

export async function listReposWithStatus(): Promise<RepoStatusDetail[]> {
  await initializeWorkspaces();
  const repos = await readRegistry();
  const results = await Promise.all(repos.map((r) => getRepoStatus(r.id)));
  return results;
}

const SAFE_GITHUB_SLUG_REGEX = /^[a-zA-Z0-9._-]{1,100}$/;

export function parseGithubOwnerRepo(rawUrl: string): string | null {
  const clean = String(rawUrl || '').trim();
  const match =
    clean.match(GITHUB_HTTPS_REGEX) ||
    clean.match(GITHUB_SSH_REGEX) ||
    clean.match(GITHUB_SHORTHAND_REGEX);
  if (!match) return null;
  const owner = match[1];
  const repo = match[2];
  if (!SAFE_GITHUB_SLUG_REGEX.test(owner) || !SAFE_GITHUB_SLUG_REGEX.test(repo)) {
    return null;
  }
  return `${owner}/${repo}`;
}

export interface GithubOrgRepoItem {
  id: number;
  fullName: string;
  name: string;
  owner: string;
  description: string | null;
  defaultBranch: string;
  private: boolean;
  language: string | null;
  htmlUrl: string;
  cloneUrl: string;
  updatedAt: string | null;
  archived: boolean;
  alreadyImported: boolean;
  existingRepoId?: string;
  existingProjectId?: string;
}

interface RawGithubRepoPayload {
  id?: number;
  full_name?: string;
  name?: string;
  owner?: { login?: string };
  description?: string | null;
  default_branch?: string;
  private?: boolean;
  language?: string | null;
  html_url?: string;
  clone_url?: string;
  updated_at?: string | null;
  pushed_at?: string | null;
  archived?: boolean;
}

/**
 * Lists GitHub repositories accessible to the server-configured GitHub App / PAT
 * without exposing any tokens or secrets to callers.
 */
export async function listAccessibleGithubOrgRepos(opts?: {
  query?: string;
  orgOverride?: string;
  tokenOverride?: string;
}): Promise<{
  githubReady: boolean;
  org: string | null;
  source: 'org' | 'installation' | 'user' | 'none';
  repos: GithubOrgRepoItem[];
}> {
  const [defaultOrg, cred, existingRepos] = await Promise.all([
    getDefaultOrg(),
    resolveGithubCredential({ explicitToken: opts?.tokenOverride }).catch(() => null),
    readRegistry().catch(() => [] as ManagedRepo[]),
  ]);

  if (!cred?.token) {
    return {
      githubReady: false,
      org: defaultOrg || null,
      source: 'none',
      repos: [],
    };
  }

  const targetOrg = (opts?.orgOverride || defaultOrg || '').trim().replace(/^@/, '');
  if (targetOrg && !SAFE_GITHUB_SLUG_REGEX.test(targetOrg)) {
    throw new Error('Nom d’organisation GitHub invalide.');
  }

  let rawRepos: RawGithubRepoPayload[] = [];
  let source: 'org' | 'installation' | 'user' = 'user';
  let resolvedOrg: string | null = targetOrg || null;

  const fetchPages = async (basePath: string, maxPages = 2): Promise<RawGithubRepoPayload[]> => {
    const out: RawGithubRepoPayload[] = [];
    for (let page = 1; page <= maxPages; page += 1) {
      const sep = basePath.includes('?') ? '&' : '?';
      const res = await githubRequest<RawGithubRepoPayload[]>(
        `${basePath}${sep}per_page=100&page=${page}`,
        { token: cred.token, timeoutMs: 12000 }
      );
      const batch = Array.isArray(res.data) ? res.data : [];
      out.push(...batch);
      if (batch.length < 100) break;
    }
    return out;
  };

  if (targetOrg) {
    try {
      rawRepos = await fetchPages(`/orgs/${encodeURIComponent(targetOrg)}/repos?sort=updated&type=all`);
      source = 'org';
    } catch (err) {
      if (err instanceof GithubApiError && err.status === 404) {
        if (cred.authMode === 'github-app') {
          const res = await githubRequest<{ repositories?: RawGithubRepoPayload[] }>(
            '/installation/repositories?per_page=100',
            { token: cred.token, timeoutMs: 12000 }
          );
          rawRepos = Array.isArray(res.data?.repositories) ? res.data.repositories : [];
          source = 'installation';
          resolvedOrg = cred.accountLogin || targetOrg;
        } else {
          rawRepos = await fetchPages(
            `/users/${encodeURIComponent(targetOrg)}/repos?sort=updated&type=owner`
          );
          source = 'user';
        }
      } else {
        throw err;
      }
    }
  } else if (cred.authMode === 'github-app') {
    const res = await githubRequest<{ repositories?: RawGithubRepoPayload[] }>(
      '/installation/repositories?per_page=100',
      { token: cred.token, timeoutMs: 12000 }
    );
    rawRepos = Array.isArray(res.data?.repositories) ? res.data.repositories : [];
    source = 'installation';
    resolvedOrg = cred.accountLogin || null;
  } else {
    rawRepos = await fetchPages('/user/repos?sort=updated&affiliation=owner,organization_member');
    source = 'user';
  }

  const importedBySlug = new Map<string, ManagedRepo>();
  for (const r of existingRepos) {
    if (r.githubOwnerRepo) {
      importedBySlug.set(r.githubOwnerRepo.toLowerCase(), r);
    }
  }

  const q = (opts?.query || '').trim().toLowerCase();
  const seen = new Set<string>();
  const repos: GithubOrgRepoItem[] = [];

  for (const item of rawRepos) {
    const fullName = String(item.full_name || '').trim();
    if (!fullName || !parseGithubOwnerRepo(fullName)) continue;
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const name = String(item.name || fullName.split('/')[1] || '').trim();
    const owner = String(item.owner?.login || fullName.split('/')[0] || '').trim();
    const description = typeof item.description === 'string' && item.description.trim()
      ? item.description.trim()
      : null;

    if (q) {
      const hay = `${fullName} ${description || ''} ${item.language || ''}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const existing = importedBySlug.get(key);
    repos.push({
      id: Number(item.id) || 0,
      fullName,
      name,
      owner,
      description,
      defaultBranch: String(item.default_branch || 'main'),
      private: Boolean(item.private),
      language: typeof item.language === 'string' ? item.language : null,
      htmlUrl: `https://github.com/${fullName}`,
      cloneUrl: `https://github.com/${fullName}.git`,
      updatedAt: item.pushed_at || item.updated_at || null,
      archived: Boolean(item.archived),
      alreadyImported: Boolean(existing),
      existingRepoId: existing?.id,
      existingProjectId: existing?.projectId || (existing ? 'proj-default' : undefined),
    });
  }

  repos.sort((a, b) => {
    const ta = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    const tb = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    return tb - ta;
  });

  return {
    githubReady: true,
    org: resolvedOrg,
    source,
    repos,
  };
}

async function detectImportedRepoTemplateId(repoDir: string): Promise<{
  templateId?: string;
  hasDockerfile: boolean;
  hasCompose: boolean;
  hasCiWorkflow: boolean;
}> {
  const exists = (rel: string) =>
    fs
      .access(path.join(repoDir, rel))
      .then(() => true)
      .catch(() => false);

  const [hasDockerfile, hasCompose, hasCiWorkflow] = await Promise.all([
    exists('Dockerfile'),
    Promise.any([exists('docker-compose.yml'), exists('docker-compose.yaml'), exists('compose.yml')])
      .then(Boolean)
      .catch(() => false),
    fs
      .readdir(path.join(repoDir, '.github', 'workflows'))
      .then((list) => list.some((f) => /\.ya?ml$/i.test(f)))
      .catch(() => false),
  ]);

  let templateId: string | undefined;

  const specRaw = await fs.readFile(path.join(repoDir, 'healthcheck-spec.json'), 'utf-8').catch(() => '');
  if (specRaw) {
    try {
      const spec = JSON.parse(specRaw) as { template?: string };
      if (spec.template) templateId = spec.template;
    } catch {
      // ignore invalid JSON
    }
  }

  if (!templateId && (await exists('composer.json'))) {
    const composer = await fs.readFile(path.join(repoDir, 'composer.json'), 'utf-8').catch(() => '');
    if (composer.includes('laravel/framework')) templateId = 'laravel-php';
  }
  if (!templateId && (await exists('wp-config-sample.php'))) {
    templateId = 'wordpress-hardened';
  }
  if (!templateId && (await exists('nest-cli.json'))) {
    templateId = 'nestjs-node';
  }
  if (
    !templateId &&
    ((await exists('next.config.mjs')) || (await exists('next.config.ts')) || (await exists('next.config.js')))
  ) {
    templateId = 'nextjs-node';
  }
  if (!templateId && (await exists('angular.json'))) {
    templateId = 'angular-spa';
  }
  if (!templateId && (await exists('package.json'))) {
    const pkg = await fs.readFile(path.join(repoDir, 'package.json'), 'utf-8').catch(() => '');
    if (pkg.includes('@nestjs/core')) templateId = 'nestjs-node';
    else if (pkg.includes('"next"')) templateId = 'nextjs-node';
    else if (pkg.includes('"vue"')) templateId = 'vue-vite';
    else if (pkg.includes('"react-native"') || pkg.includes('"expo"')) templateId = 'react-native';
    else if (pkg.includes('"react"')) templateId = 'react-vite';
  }
  if (!templateId && ((await exists('requirements.txt')) || (await exists('pyproject.toml')))) {
    templateId = 'python-fastapi';
  }
  if (!templateId && (await exists('go.mod'))) {
    templateId = 'go-microservice';
  }
  if (!templateId && ((await exists('pom.xml')) || (await exists('build.gradle')))) {
    templateId = 'java-springboot';
  }

  return { templateId, hasDockerfile, hasCompose, hasCiWorkflow };
}

/**
 * Returns non-sensitive defaults needed by the 2-field developer creation form.
 * Never exposes tokens, credentials, usernames, scopes, or capability details.
 */
export async function getSafeRepoCreationDefaults(): Promise<{
  githubReady: boolean;
  defaultOrg: string | null;
}> {
  const [appSecrets, storedGlobalPat, defaultOrg] = await Promise.all([
    getGithubAppSecrets(),
    getGlobalPat(),
    getDefaultOrg(),
  ]);
  const envToken = process.env.GITHUB_TOKEN?.trim();
  return {
    githubReady: Boolean(appSecrets || storedGlobalPat || envToken),
    defaultOrg: defaultOrg || null,
  };
}

export async function getGithubConfigStatus(): Promise<{
  envTokenConfigured: boolean;
  githubAppConfigured: boolean;
  authMode: GithubAuthMode;
  githubUsername: string | null;
  appSlug?: string;
  installationId?: string;
  orgs?: string[];
  defaultOrg?: string | null;
  scopes?: string[];
  tokenValid?: boolean;
  capabilities?: GithubVerificationReport['capabilities'];
  missingCapabilities?: GithubVerificationReport['missingCapabilities'];
  rateLimit?: GithubVerificationReport['rateLimit'];
  globalPatStored?: boolean;
}> {
  const appSecrets = await getGithubAppSecrets();
  const storedGlobalPat = await getGlobalPat();
  const defaultOrg = await getDefaultOrg();
  const envToken = process.env.GITHUB_TOKEN?.trim();

  if (!appSecrets && !storedGlobalPat && !envToken) {
    return {
      envTokenConfigured: false,
      githubAppConfigured: false,
      authMode: 'none',
      githubUsername: null,
      orgs: defaultOrg ? [defaultOrg] : [],
      defaultOrg,
      scopes: [],
      tokenValid: false,
      capabilities: [],
      missingCapabilities: [],
      globalPatStored: false,
    };
  }

  const report = await verifyGithubCapabilities();
  const mergedOrgs = Array.from(
    new Set([...(report.orgs || []), ...(defaultOrg ? [defaultOrg] : [])])
  );
  return {
    envTokenConfigured: Boolean(envToken || storedGlobalPat || appSecrets),
    githubAppConfigured: Boolean(appSecrets),
    authMode: report.authMode,
    githubUsername: report.username,
    appSlug: report.appSlug,
    installationId: report.installationId,
    orgs: mergedOrgs,
    defaultOrg,
    scopes: report.scopes,
    tokenValid: report.valid,
    capabilities: report.capabilities,
    missingCapabilities: report.missingCapabilities,
    rateLimit: report.rateLimit,
    globalPatStored: Boolean(storedGlobalPat),
  };
}

export async function verifyGithubConnection(input: {
  token?: string;
  org?: string;
}): Promise<GithubVerificationReport> {
  return verifyGithubCapabilities({
    token: input.token,
    org: input.org,
  });
}

export async function saveGithubAppConfiguration(input: {
  appId: string;
  installationId: string;
  privateKeyPem: string;
  webhookSecret?: string;
}): Promise<GithubVerificationReport> {
  return configureAndVerifyGithubApp(input);
}

export async function removeGithubAppConfiguration(): Promise<void> {
  await clearGithubAppConfig();
  clearGithubAppTokenCache();
}

export async function saveGlobalGithubPat(token: string): Promise<GithubVerificationReport> {
  const report = await verifyGithubCapabilities({ token });
  if (!report.valid && report.missingCapabilities.length === 0) {
    throw new Error(report.message);
  }
  await saveGlobalPat(token);
  return report;
}

export async function removeGlobalGithubPat(): Promise<void> {
  await clearGlobalPat();
}

export async function saveDefaultGithubOrg(org: string): Promise<{ defaultOrg: string; verify: GithubVerificationReport | null }> {
  const defaultOrg = await saveDefaultOrg(org);
  const cred = await resolveGithubCredential().catch(() => null);
  const verify = cred ? await verifyGithubCapabilities({ org: defaultOrg }).catch(() => null) : null;
  return { defaultOrg, verify };
}

export async function removeDefaultGithubOrg(): Promise<void> {
  await clearDefaultOrg();
}

export async function createGithubRepository(input: {
  repoName: string;
  description?: string;
  privateRepo?: boolean;
  org?: string;
  token?: string;
}): Promise<{
  fullName: string;
  cloneUrl: string;
  htmlUrl: string;
  defaultBranch: string;
}> {
  const cred = await resolveGithubCredential({ explicitToken: input.token });
  const effectiveToken = cred?.token;
  if (!effectiveToken || !cred) {
    throw new Error(
      'Aucune authentification GitHub active : configurez une GitHub App (recommandé) ou fournissez un PAT (portées repo + workflow).'
    );
  }

  // Enforce pre-creation workflow/contents/admin verification when detectable
  const capReport = await verifyGithubCapabilities({
    token: input.token?.trim() || undefined,
    org: input.org,
  });
  if (capReport.missingCapabilities.length > 0) {
    const missingText = capReport.capabilities
      .filter((c) => c.status === 'missing')
      .map((c) => `${c.label} (${c.detail})`)
      .join(' ; ');
    throw new Error(`Permissions GitHub insuffisantes avant création : ${missingText}`);
  }

  const rawSlug = input.repoName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

  if (!rawSlug || !SAFE_GITHUB_SLUG_REGEX.test(rawSlug)) {
    throw new Error('Nom de dépôt GitHub invalide (lettres, chiffres, tirets et points uniquement).');
  }

  let authLogin: string | null = cred.accountLogin || capReport.username;
  if (!authLogin && cred.authMode !== 'github-app') {
    const whoRes = await githubRequest<{ login?: string }>('/user', { token: effectiveToken }).catch(() => null);
    authLogin = typeof whoRes?.data?.login === 'string' ? whoRes.data.login : null;
  }

  const defaultOrg = await getDefaultOrg();
  const explicitOrg = input.org?.trim().replace(/^@/, '') || '';
  let cleanOrg = explicitOrg || defaultOrg || '';
  if (cleanOrg && !SAFE_GITHUB_SLUG_REGEX.test(cleanOrg)) {
    throw new Error('Nom d’organisation GitHub invalide.');
  }

  const isGithubAppOrg = cred.authMode === 'github-app' && cred.accountType === 'Organization';
  if (cleanOrg && authLogin && cleanOrg.toLowerCase() === authLogin.toLowerCase() && !isGithubAppOrg) {
    cleanOrg = '';
  }

  // GitHub App tokens on an organization must always create under /orgs/{org}/repos (even when org === accountLogin).
  let endpoint = '/user/repos';
  if (isGithubAppOrg && (cleanOrg || authLogin)) {
    endpoint = `/orgs/${encodeURIComponent(cleanOrg || authLogin!)}/repos`;
  } else if (cleanOrg) {
    endpoint = `/orgs/${encodeURIComponent(cleanOrg)}/repos`;
  }

  try {
    const res = await githubRequest<{
      full_name?: string;
      clone_url?: string;
      html_url?: string;
      default_branch?: string;
    }>(endpoint, {
      method: 'POST',
      token: effectiveToken,
      body: {
        name: rawSlug,
        description:
          (input.description || '').trim() ||
          'Plateforme gérée par SecOps & Git Sync — Cellule Technique de Numérisation · Wilaya d’Alger',
        private: input.privateRepo !== false,
        auto_init: false,
      },
    });

    const payload = res.data;
    if (!payload?.full_name || !payload?.clone_url) {
      throw new Error('Réponse GitHub incomplète lors de la création du dépôt.');
    }

    return {
      fullName: payload.full_name,
      cloneUrl: payload.clone_url,
      htmlUrl: payload.html_url || `https://github.com/${payload.full_name}`,
      defaultBranch: payload.default_branch || 'main',
    };
  } catch (err) {
    if (err instanceof GithubApiError) {
      if (err.status === 404 && cleanOrg) {
        throw new Error(
          `Organisation GitHub "${cleanOrg}" introuvable ou inaccessible pour @${authLogin || 'compte'} (laissez Organisation vide pour créer sur le compte principal).`
        );
      }
      if (err.status === 422 && /already exists/i.test(err.rawMessage || '')) {
        throw new Error(`Le dépôt "${rawSlug}" existe déjà sur ce compte/organisation GitHub.`);
      }
      throw new Error(err.message);
    }
    throw err;
  }
}

export async function deleteGithubRepository(
  ownerRepo: string,
  token?: string
): Promise<void> {
  const clean = ownerRepo.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\.git$/i, '');
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(clean)) {
    throw new Error(`Nom de dépôt GitHub invalide : ${ownerRepo}`);
  }
  const cred = await resolveGithubCredential({ explicitToken: token });
  if (!cred?.token) {
    throw new Error(
      'Authentification GitHub (GitHub App Administration: write ou PAT portée delete_repo) requise pour supprimer le dépôt distant.'
    );
  }
  try {
    await githubRequest(`/repos/${clean}`, { method: 'DELETE', token: cred.token });
  } catch (err) {
    if (err instanceof GithubApiError && err.status === 404) {
      return;
    }
    if (err instanceof GithubApiError && err.status === 403) {
      throw new Error(
        `Permission GitHub refusée (HTTP 403) : Administration: write ou portée "delete_repo" requise pour supprimer ${clean}.`
      );
    }
    throw err;
  }
}

export async function addRepo(input: {
  name?: string;
  mode: 'github' | 'github-create' | 'sandbox';
  remoteUrl?: string;
  branch?: string;
  token?: string;
  githubRepoName?: string;
  description?: string;
  privateRepo?: boolean;
  org?: string;
  templateId?: string;
  projectId?: string;
  kind?: 'backend' | 'frontend';
  domain?: string;
  skipInitialPush?: boolean;
  onProgress?: (event: RepoCreationProgressEvent) => void;
}): Promise<RepoStatusDetail> {
  const emit = (event: RepoCreationProgressEvent) => {
    try {
      input.onProgress?.(event);
    } catch {
      // Never let progress listener errors abort repository creation
    }
  };
  await initializeWorkspaces();
  const repos = await readRegistry();
  const targetProjectId = input.projectId?.trim() || 'proj-default';
  const id = `repo-${crypto.randomBytes(4).toString('hex')}`;
  const workDir = path.join(getWorkspacesRoot(), id);
  const start = Date.now();

  if (input.mode === 'github') {
    const rawUrl = (input.remoteUrl || '').trim();
    const ownerRepo = parseGithubOwnerRepo(rawUrl);
    if (!ownerRepo) {
      throw new Error(
        'URL GitHub invalide. Utilisez https://github.com/organisation/depot ou organisation/depot.'
      );
    }

    const existingDuplicate = repos.find(
      (r) => r.githubOwnerRepo && r.githubOwnerRepo.toLowerCase() === ownerRepo.toLowerCase()
    );
    if (existingDuplicate) {
      throw new Error(
        `Le dépôt GitHub "${ownerRepo}" est déjà intégré dans la plateforme (« ${existingDuplicate.name} »).`
      );
    }

    const cleanRemoteUrl = `https://github.com/${ownerRepo}.git`;
    const repoName = (input.name || ownerRepo.split('/')[1] || ownerRepo).trim();
    const token = input.token?.trim() || (await getEffectiveToken(id));

    emit({
      step: 'github_repo',
      status: 'running',
      label: 'Clonage du dépôt depuis GitHub',
      detail: input.branch?.trim() ? `${ownerRepo} (branche ${input.branch.trim()})` : ownerRepo,
    });

    if (input.token?.trim()) {
      await setEncryptedRepoToken(id, input.token.trim());
    }

    const cloneArgs = ['clone'];
    if (input.branch?.trim()) {
      cloneArgs.push('--branch', assertSafeRef(input.branch));
    }
    cloneArgs.push(cleanRemoteUrl, workDir);

    try {
      await runGit(getWorkspacesRoot(), cloneArgs, token);
      await ensureGitIdentity(workDir);
    } catch (err) {
      await deleteEncryptedRepoToken(id).catch(() => {});
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
      const rawMsg = err instanceof Error ? err.message : 'Clonage GitHub échoué';
      if (/Repository not found|Authentication failed|could not read Username/i.test(rawMsg)) {
        throw new Error(
          `Dépôt GitHub "${ownerRepo}" introuvable ou privé sans jeton/App autorisé.`
        );
      }
      throw new Error(rawMsg);
    }

    emit({
      step: 'github_repo',
      status: 'completed',
      label: 'Dépôt cloné depuis GitHub',
      detail: ownerRepo,
    });

    const { stdout: branchOut } = await runGit(workDir, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const detectedBranch = branchOut.trim() || 'main';

    emit({
      step: 'scaffold',
      status: 'running',
      label: 'Analyse du framework et de la configuration de déploiement',
    });
    const detection = await detectImportedRepoTemplateId(workDir);
    const resolvedTemplateId = input.templateId?.trim() || detection.templateId;
    const deployAssets: string[] = [];
    if (detection.hasDockerfile) deployAssets.push('Dockerfile');
    if (detection.hasCompose) deployAssets.push('docker-compose');
    if (detection.hasCiWorkflow) deployAssets.push('CI/CD');
    emit({
      step: 'scaffold',
      status: 'completed',
      label: 'Analyse terminée',
      detail: [
        resolvedTemplateId ? `Stack : ${resolvedTemplateId}` : 'Stack générique',
        deployAssets.length > 0 ? deployAssets.join(', ') : 'Prêt pour configuration Docker / CI',
      ].join(' · '),
    });

    emit({
      step: 'branches',
      status: 'completed',
      label: 'Dépôt intégré à la plateforme',
      detail: `Branche active : ${detectedBranch}`,
    });

    const resolvedKind: 'backend' | 'frontend' =
      input.kind === 'frontend' || input.kind === 'backend'
        ? input.kind
        : resolvedTemplateId
          ? getTemplateKind(resolvedTemplateId)
          : 'backend';

    const created: ManagedRepo = {
      id,
      name: repoName,
      localPath: workDir,
      remoteUrl: cleanRemoteUrl,
      githubOwnerRepo: ownerRepo,
      branch: detectedBranch,
      isSandbox: false,
      templateId: resolvedTemplateId,
      projectId: targetProjectId,
      kind: resolvedKind,
      policy: defaultPolicy(),
      createdAt: new Date().toISOString(),
      lastSyncAt: new Date().toISOString(),
    };

    await writeRegistry([...repos, created]);
    addLog({
      repoId: id,
      repoName,
      direction: 'github-to-server',
      status: 'success',
      summary: `Importé depuis GitHub (${ownerRepo})`,
      details: `Branche : ${detectedBranch}${resolvedTemplateId ? ` · Stack : ${resolvedTemplateId}` : ''}`,
      durationMs: Date.now() - start,
    });

    return getRepoStatus(id);
  }

  if (input.mode === 'github-create') {
    const prodBranch = 'main';
    const stagingBranch = 'develop';
    const token = input.token?.trim() || (await getEffectiveToken(id));
    const desiredSlug = (input.githubRepoName || input.name || id).trim();
    emit({
      step: 'github_repo',
      status: 'running',
      label: 'Création du dépôt privé sur GitHub',
      detail: input.org ? `Organisation : ${input.org}` : 'Organisation / compte par défaut',
    });
    const ghRepo = await createGithubRepository({
      repoName: desiredSlug,
      description: input.description,
      privateRepo: input.privateRepo,
      org: input.org,
      token,
    });
    emit({
      step: 'github_repo',
      status: 'completed',
      label: 'Dépôt GitHub créé',
      detail: ghRepo.fullName,
    });

    if (input.token?.trim()) {
      await setEncryptedRepoToken(id, input.token.trim());
    }

    const selectedTemplate = input.templateId?.trim() ? getTemplateById(input.templateId.trim()) : null;
    const branchSetup: BranchSetupState = {
      defaultBranch: stagingBranch,
      prodBranch,
      stagingBranch,
      hasMain: false,
      hasDevelop: false,
      mainPushed: false,
      developPushed: false,
      defaultBranchSet: false,
      mainProtected: false,
      pendingSteps: ['push_main', 'push_develop', 'set_default_branch', 'protect_main'],
      warnings: [],
      updatedAt: new Date().toISOString(),
    };

    try {
      await fs.mkdir(workDir, { recursive: true });
      await runGit(workDir, ['init', '-b', prodBranch]);
      await ensureGitIdentity(workDir);
      emit({
        step: 'scaffold',
        status: 'running',
        label: selectedTemplate ? `Préparation du modèle ${selectedTemplate.name}` : 'Initialisation des fichiers',
      });
      if (selectedTemplate) {
        const slug =
          desiredSlug
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 32) || id;
        await scaffoldStackFiles({
          repoDir: workDir,
          name: input.name?.trim() || ghRepo.fullName,
          slug,
          domain: input.domain?.trim() || 'localhost',
          template: selectedTemplate,
          environment: 'local',
          hostPort: selectedTemplate.defaultPort,
        });
      } else {
        await fs.writeFile(
          path.join(workDir, 'README.md'),
          `# ${input.name?.trim() || ghRepo.fullName}\n\nDépôt créé automatiquement et géré par **SecOps & Git Sync**.\n`,
          'utf-8'
        );
        await fs.writeFile(
          path.join(workDir, '.gitignore'),
          `node_modules/\nvendor/\n.venv/\n.env\n.env.*\n!.env.example\n`,
          'utf-8'
        );
      }
      emit({
        step: 'scaffold',
        status: 'completed',
        label: selectedTemplate ? `Modèle ${selectedTemplate.name} prêt` : 'Fichiers initiaux créés',
      });
      await runGit(workDir, ['remote', 'add', 'origin', ghRepo.cloneUrl]);

      if (!input.skipInitialPush) {
        emit({
          step: 'branches',
          status: 'running',
          label: 'Création des branches main et develop',
        });
        await runGit(workDir, ['add', '-A']);
        await runGit(workDir, [
          'commit',
          '-m',
          selectedTemplate
            ? `feat(init): scaffolding ${selectedTemplate.name}`
            : 'chore: initialisation dépôt sur GitHub',
        ]);
        branchSetup.hasMain = true;
        // Create develop at the exact same initial commit and make it the active branch
        await runGit(workDir, ['checkout', '-b', stagingBranch]);
        branchSetup.hasDevelop = true;
        emit({
          step: 'branches',
          status: 'completed',
          label: 'Branches main et develop créées',
          detail: 'Alignées sur le commit initial',
        });

        emit({
          step: 'push_and_protect',
          status: 'running',
          label: 'Publication et protection sur GitHub',
        });
        try {
          await runGit(workDir, ['push', '-u', 'origin', prodBranch], token);
          branchSetup.mainPushed = true;
        } catch (err) {
          branchSetup.warnings.push(
            `Push "${prodBranch}" différé : ${sanitizeSecretText(err instanceof Error ? err.message : 'erreur git')}`
          );
        }

        if (branchSetup.mainPushed) {
          try {
            await runGit(workDir, ['push', '-u', 'origin', stagingBranch], token);
            branchSetup.developPushed = true;
          } catch (err) {
            branchSetup.warnings.push(
              `Push "${stagingBranch}" différé : ${sanitizeSecretText(err instanceof Error ? err.message : 'erreur git')}`
            );
          }
        }

        if (branchSetup.developPushed && token) {
          try {
            const defRes = await setGithubDefaultBranch({
              ownerRepo: ghRepo.fullName,
              branch: stagingBranch,
              token,
            });
            branchSetup.defaultBranchSet = defRes.applied;
            if (defRes.warning) branchSetup.warnings.push(defRes.warning);
          } catch (err) {
            branchSetup.warnings.push(
              `Branche par défaut non définie : ${sanitizeSecretText(err instanceof Error ? err.message : 'erreur GitHub')}`
            );
          }
        }

        if (branchSetup.mainPushed && token) {
          try {
            const protRes = await applyRepoBranchProtection({
              ownerRepo: ghRepo.fullName,
              branch: prodBranch,
              requiredChecks: ['qualite-et-tests'],
              token,
            });
            branchSetup.mainProtected = protRes.applied;
            if (protRes.warning) branchSetup.warnings.push(protRes.warning);
          } catch (err) {
            branchSetup.warnings.push(
              `Protection "${prodBranch}" non appliquée : ${sanitizeSecretText(err instanceof Error ? err.message : 'erreur GitHub')}`
            );
          }
        }

        branchSetup.pendingSteps = [];
        if (!branchSetup.mainPushed) branchSetup.pendingSteps.push('push_main');
        if (!branchSetup.developPushed) branchSetup.pendingSteps.push('push_develop');
        if (!branchSetup.defaultBranchSet) branchSetup.pendingSteps.push('set_default_branch');
        if (!branchSetup.mainProtected) branchSetup.pendingSteps.push('protect_main');
        branchSetup.updatedAt = new Date().toISOString();

        emit({
          step: 'push_and_protect',
          status: branchSetup.warnings.length > 0 ? 'warning' : 'completed',
          label:
            branchSetup.warnings.length > 0
              ? 'Publié avec avertissements'
              : 'Publication et protection terminées',
          detail:
            branchSetup.warnings.length > 0
              ? branchSetup.warnings.join(' · ')
              : `Branche par défaut : ${stagingBranch} · ${prodBranch} protégée`,
        });
      }
    } catch (err) {
      // Preserve workspace if the GitHub repo was already created (never delete silently)
      branchSetup.warnings.push(
        `Initialisation interrompue : ${sanitizeSecretText(err instanceof Error ? err.message : 'erreur')}`
      );
      branchSetup.updatedAt = new Date().toISOString();
      const partialRepo: ManagedRepo = {
        id,
        name: (input.name || ghRepo.fullName).trim(),
        localPath: workDir,
        remoteUrl: ghRepo.cloneUrl,
        githubOwnerRepo: ghRepo.fullName,
        branch: branchSetup.hasDevelop ? stagingBranch : prodBranch,
        isSandbox: false,
        templateId: selectedTemplate?.id,
        projectId: targetProjectId,
        kind: selectedTemplate
          ? getTemplateKind(selectedTemplate.id)
          : input.kind === 'frontend'
            ? 'frontend'
            : 'backend',
        branchSetup,
        policy: defaultPolicy(),
        createdAt: new Date().toISOString(),
        lastSyncAt: null,
      };
      await writeRegistry([...repos, partialRepo]);
      throw err;
    }

    const displayName = (input.name || ghRepo.fullName).trim();
    const created: ManagedRepo = {
      id,
      name: displayName,
      localPath: workDir,
      remoteUrl: ghRepo.cloneUrl,
      githubOwnerRepo: ghRepo.fullName,
      branch: stagingBranch,
      isSandbox: false,
      templateId: selectedTemplate?.id,
      projectId: targetProjectId,
      kind: selectedTemplate
        ? getTemplateKind(selectedTemplate.id)
        : input.kind === 'frontend'
          ? 'frontend'
          : 'backend',
      branchSetup,
      policy: defaultPolicy(),
      createdAt: new Date().toISOString(),
      lastSyncAt: new Date().toISOString(),
    };

    await writeRegistry([...repos, created]);
    addLog({
      repoId: id,
      repoName: displayName,
      direction: 'server-to-github',
      status: branchSetup.warnings.length > 0 ? 'info' : 'success',
      summary: `Dépôt GitHub créé (${ghRepo.fullName})`,
      details: `${input.privateRepo !== false ? 'Privé' : 'Public'} · Branches ${prodBranch} + ${stagingBranch} (défaut)${branchSetup.warnings.length > 0 ? ` · ${branchSetup.warnings.length} avertissement(s)` : ''}`,
      durationMs: Date.now() - start,
    });

    return getRepoStatus(id);
  }

  // Sandbox mode
  emit({
    step: 'github_repo',
    status: 'running',
    label: 'Initialisation du dépôt local',
  });
  const slug = (input.name || id).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 32) || id;
  const bareDir = path.join(getRemotesRoot(), `${slug}-${crypto.randomBytes(2).toString('hex')}.git`);
  await fs.mkdir(bareDir, { recursive: true });
  await runGit(bareDir, ['init', '--bare', '-b', 'main']);

  await fs.mkdir(workDir, { recursive: true });
  await runGit(workDir, ['init', '-b', 'main']);
  await ensureGitIdentity(workDir);
  emit({
    step: 'github_repo',
    status: 'completed',
    label: 'Dépôt local initialisé',
    detail: `Mode sandbox (${slug})`,
  });

  const sandboxTemplate = input.templateId?.trim() ? getTemplateById(input.templateId.trim()) : null;
  emit({
    step: 'scaffold',
    status: 'running',
    label: sandboxTemplate ? `Préparation du modèle ${sandboxTemplate.name}` : 'Création des fichiers de base',
  });
  if (sandboxTemplate) {
    await scaffoldStackFiles({
      repoDir: workDir,
      name: input.name?.trim() || `Projet ${slug}`,
      slug,
      domain: input.domain?.trim() || 'localhost',
      template: sandboxTemplate,
      environment: 'local',
      hostPort: sandboxTemplate.defaultPort,
    });
  } else {
    await fs.writeFile(
      path.join(workDir, 'README.md'),
      `# ${input.name || 'Nouveau Projet Serveur'}\n\nInitialisé pour la synchronisation bidirectionnelle.\n`,
      'utf-8'
    );
    await fs.writeFile(path.join(workDir, '.gitignore'), `node_modules/\nvendor/\n.env\n`, 'utf-8');
  }
  emit({
    step: 'scaffold',
    status: 'completed',
    label: sandboxTemplate ? `Modèle ${sandboxTemplate.name} prêt` : 'Fichiers initiaux créés',
  });

  emit({
    step: 'branches',
    status: 'running',
    label: 'Création des branches main et develop',
  });
  await runGit(workDir, ['add', '-A']);
  await runGit(
    workDir,
    ['commit', '-m', sandboxTemplate ? `feat(init): scaffolding ${sandboxTemplate.name}` : 'chore: dépôt initial']
  );
  // Create develop branch at the exact same initial commit as main and set as default
  await runGit(workDir, ['checkout', '-b', 'develop']);
  await runGit(workDir, ['remote', 'add', 'origin', bareDir]);
  await runGit(workDir, ['push', '-u', 'origin', 'main']);
  await runGit(workDir, ['push', '-u', 'origin', 'develop']);
  await runGit(bareDir, ['symbolic-ref', 'HEAD', 'refs/heads/develop']).catch(() => {});
  emit({
    step: 'branches',
    status: 'completed',
    label: 'Branches main et develop créées',
    detail: 'develop définie par défaut',
  });

  const created: ManagedRepo = {
    id,
    name: input.name?.trim() || `Projet ${slug}`,
    localPath: workDir,
    remoteUrl: bareDir,
    githubOwnerRepo: null,
    branch: 'develop',
    isSandbox: true,
    bareRemotePath: bareDir,
    templateId: sandboxTemplate?.id,
    projectId: targetProjectId,
    kind: sandboxTemplate
      ? getTemplateKind(sandboxTemplate.id)
      : input.kind === 'frontend'
        ? 'frontend'
        : 'backend',
    branchSetup: {
      defaultBranch: 'develop',
      prodBranch: 'main',
      stagingBranch: 'develop',
      hasMain: true,
      hasDevelop: true,
      mainPushed: true,
      developPushed: true,
      defaultBranchSet: true,
      mainProtected: false,
      pendingSteps: [],
      warnings: [],
      updatedAt: new Date().toISOString(),
    },
    policy: defaultPolicy(),
    createdAt: new Date().toISOString(),
    lastSyncAt: new Date().toISOString(),
  };

  await writeRegistry([...repos, created]);
  addLog({
    repoId: id,
    repoName: created.name,
    direction: 'bidirectional',
    status: 'info',
    summary: 'Nouveau sandbox serveur créé',
    details: 'Branches main (prod) et develop (staging, défaut) initialisées sur le même commit.',
    durationMs: Date.now() - start,
  });

  return getRepoStatus(id);
}

export async function commitAndPushWorkspace(
  id: string,
  commitMessage: string
): Promise<{ pushed: boolean; commitHash?: string; error?: string }> {
  const repo = await getRepoOrThrow(id);
  await ensureGitIdentity(repo.localPath);
  await runGit(repo.localPath, ['add', '-A']);

  const { stdout: statusOut } = await runGit(repo.localPath, ['status', '--porcelain']);
  if (statusOut.trim()) {
    await runGit(repo.localPath, ['commit', '-m', commitMessage || 'feat: scaffolding initial']);
  }

  const branch = assertSafeRef(repo.branch || 'main');
  const { stdout: hashOut } = await runGit(repo.localPath, ['rev-parse', '--short', 'HEAD']).catch(() => ({
    stdout: '',
  }));

  try {
    const pushToken = await getEffectiveToken(id);
    await runGit(repo.localPath, ['push', '-u', 'origin', branch], pushToken);
    repo.lastSyncAt = new Date().toISOString();
    await updateRepoRecord(repo);
    addLog({
      repoId: repo.id,
      repoName: repo.name,
      direction: 'server-to-github',
      status: 'success',
      summary: repo.githubOwnerRepo
        ? `Code initial poussé sur GitHub (${repo.githubOwnerRepo})`
        : 'Code initial poussé sur origin',
      details: `Branche ${branch} (${hashOut.trim() || 'HEAD'})`,
      commitHash: hashOut.trim() || undefined,
      durationMs: 250,
    });
    return { pushed: true, commitHash: hashOut.trim() || undefined };
  } catch (err) {
    return {
      pushed: false,
      commitHash: hashOut.trim() || undefined,
      error: err instanceof Error ? err.message : 'Push GitHub échoué',
    };
  }
}

export async function linkRepoToGithub(
  id: string,
  input: {
    repoName?: string;
    description?: string;
    privateRepo?: boolean;
    org?: string;
    token?: string;
  }
): Promise<{ status: RepoStatusDetail; htmlUrl: string }> {
  const repo = await getRepoOrThrow(id);
  const start = Date.now();
  const token = input.token?.trim() || (await getEffectiveToken(id));
  const ghRepo = await createGithubRepository({
    repoName: input.repoName?.trim() || repo.name,
    description: input.description,
    privateRepo: input.privateRepo,
    org: input.org,
    token,
  });

  if (input.token?.trim()) {
    await setEncryptedRepoToken(id, input.token.trim());
  }

  await ensureGitIdentity(repo.localPath);
  const branch = assertSafeRef(repo.branch || 'main');

  try {
    await runGit(repo.localPath, ['remote', 'set-url', 'origin', ghRepo.cloneUrl]);
  } catch {
    await runGit(repo.localPath, ['remote', 'add', 'origin', ghRepo.cloneUrl]);
  }

  await runGit(repo.localPath, ['add', '-A']);
  const { stdout: statusOut } = await runGit(repo.localPath, ['status', '--porcelain']);
  if (statusOut.trim()) {
    await runGit(repo.localPath, ['commit', '-m', 'chore: liaison et publication sur GitHub']);
  }

  await runGit(repo.localPath, ['push', '-u', 'origin', branch], token);

  repo.remoteUrl = ghRepo.cloneUrl;
  repo.githubOwnerRepo = ghRepo.fullName;
  repo.isSandbox = false;
  repo.lastSyncAt = new Date().toISOString();
  await updateRepoRecord(repo);

  addLog({
    repoId: repo.id,
    repoName: repo.name,
    direction: 'server-to-github',
    status: 'success',
    summary: `Projet publié sur GitHub (${ghRepo.fullName})`,
    details: `Dépôt distant créé et branche ${branch} synchronisée.`,
    durationMs: Date.now() - start,
  });

  return { status: await getRepoStatus(id), htmlUrl: ghRepo.htmlUrl };
}

export async function removeRepo(id: string): Promise<void> {
  const repo = await getRepoOrThrow(id);
  const repos = await readRegistry();
  const next = repos.filter((r) => r.id !== id);
  await writeRegistry(next);
  await deleteEncryptedRepoToken(id).catch(() => {});

  const resolvedLocal = path.resolve(repo.localPath);
  if (resolvedLocal.startsWith(getWorkspacesRoot() + path.sep)) {
    await fs.rm(resolvedLocal, { recursive: true, force: true });
  }
  if (repo.bareRemotePath) {
    const resolvedBare = path.resolve(repo.bareRemotePath);
    if (resolvedBare.startsWith(getRemotesRoot() + path.sep)) {
      await fs.rm(resolvedBare, { recursive: true, force: true });
    }
  }
}

export async function fetchRepo(id: string): Promise<RepoStatusDetail> {
  const repo = await getRepoOrThrow(id);
  const start = Date.now();
  await runGit(repo.localPath, ['fetch', '--prune', 'origin'], await getEffectiveToken(id));

  addLog({
    repoId: repo.id,
    repoName: repo.name,
    direction: 'fetch',
    status: 'success',
    summary: 'Inspection distante (git fetch) terminée',
    details: 'Références distantes actualisées depuis origin.',
    durationMs: Date.now() - start,
  });

  return getRepoStatus(id);
}

async function createSnapshotTag(repo: ManagedRepo): Promise<string | null> {
  if (!repo.policy.autoSnapshot) return null;
  const tagName = `backup/pre-sync-${Date.now()}`;
  try {
    await runGit(repo.localPath, ['tag', tagName]);
    return tagName;
  } catch {
    return null;
  }
}

async function runSafePostPullAction(repo: ManagedRepo): Promise<string> {
  const action = repo.policy.postPullAction;
  let result = '';
  if (action !== 'none') {
    const pkgPath = path.join(repo.localPath, 'package.json');
    const hasPkg = await fs
      .access(pkgPath)
      .then(() => true)
      .catch(() => false);
    if (hasPkg) {
      if (action === 'npm_install' || action === 'npm_install_and_build') {
        await execFileAsync('npm', ['install', '--no-audit', '--no-fund'], {
          cwd: repo.localPath,
          timeout: 60000,
        });
      }
      if (action === 'npm_build' || action === 'npm_install_and_build') {
        await execFileAsync('npm', ['run', 'build'], {
          cwd: repo.localPath,
          timeout: 60000,
        });
      }
      result += ` · Hook exécuté (${action})`;
    }
  }

  const linked = repo.policy.linkedContainers || [];
  if (linked.length > 0) {
    for (const cid of linked) {
      try {
        await controlContainer(cid, 'restart', true);
      } catch {
        // continue other containers
      }
    }
    result += ` · ${linked.length} conteneur(s) Docker redémarré(s)`;
  }

  return result;
}

export async function pullFromGithub(id: string): Promise<{
  status: RepoStatusDetail;
  message: string;
  hasConflicts: boolean;
}> {
  const repo = await getRepoOrThrow(id);
  const token = await getEffectiveToken(id);
  const start = Date.now();
  const branch = assertSafeRef(repo.branch);

  await createSnapshotTag(repo);
  await runGit(repo.localPath, ['fetch', '--prune', 'origin'], token);

  const pullArgs = ['pull'];
  if (repo.policy.strategy === 'ff-only') pullArgs.push('--ff-only');
  else if (repo.policy.strategy === 'rebase-autostash') pullArgs.push('--rebase', '--autostash');
  else pullArgs.push('--no-rebase');

  pullArgs.push('origin', branch);

  try {
    const { stdout } = await runGit(repo.localPath, pullArgs, token);
    const hookMsg = await runSafePostPullAction(repo);
    repo.lastSyncAt = new Date().toISOString();
    await updateRepoRecord(repo);

    addLog({
      repoId: repo.id,
      repoName: repo.name,
      direction: 'github-to-server',
      status: 'success',
      summary: `Pull GitHub → Serveur réussi (${repo.policy.strategy})${hookMsg}`,
      details: stdout.trim() || 'Déjà à jour.',
      durationMs: Date.now() - start,
    });

    return {
      status: await getRepoStatus(id),
      message: `Synchronisation GitHub → Serveur réussie${hookMsg}`,
      hasConflicts: false,
    };
  } catch (err: unknown) {
    const detail = await getRepoStatus(id);
    const hasConflicts = detail.conflicts.length > 0;
    const msg = err instanceof Error ? err.message : 'Erreur pendant git pull';

    addLog({
      repoId: repo.id,
      repoName: repo.name,
      direction: 'github-to-server',
      status: hasConflicts ? 'conflict' : 'error',
      summary: hasConflicts ? `Conflit détecté sur ${detail.conflicts.length} fichier(s)` : 'Échec du pull GitHub → Serveur',
      details: msg,
      durationMs: Date.now() - start,
    });

    if (hasConflicts) {
      return {
        status: detail,
        message: 'Conflit détecté : choisissez la version Serveur ou GitHub ci-dessous.',
        hasConflicts: true,
      };
    }
    throw new Error(msg);
  }
}

export async function pushToGithub(
  id: string,
  commitMessage?: string
): Promise<{ status: RepoStatusDetail; message: string }> {
  const repo = await getRepoOrThrow(id);
  const token = await getEffectiveToken(id);
  const start = Date.now();
  await ensureGitIdentity(repo.localPath);

  const currentStatus = await getRepoStatus(id);
  const leakScan = await scanRepoForLeakedSecrets(id);
  const criticalLeaks = leakScan.findings.filter((f) => f.severity === 'critical');
  if (criticalLeaks.length > 0) {
    const first = criticalLeaks[0];
    addLog({
      repoId: repo.id,
      repoName: repo.name,
      direction: 'server-to-github',
      status: 'error',
      summary: `Push bloqué : ${criticalLeaks.length} fuite(s) de secret détectée(s)`,
      details: `${first.file} (ligne ${first.line}) — ${first.rule}`,
      durationMs: Date.now() - start,
    });
    throw new Error(
      `Push bloqué par l’anti-fuite : ${first.rule} dans ${first.file}:${first.line}. Retirez le secret ou placez-le dans le coffre .env.`
    );
  }

  let createdCommitHash: string | undefined;

  if (currentStatus.changes.length > 0) {
    await runGit(repo.localPath, ['add', '-A']);
    const msg =
      (commitMessage || '').trim() ||
      `sync(server): mise à jour depuis le serveur (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`;
    await runGit(repo.localPath, ['commit', '-m', msg]);
    const { stdout: hashOut } = await runGit(repo.localPath, ['rev-parse', '--short', 'HEAD']);
    createdCommitHash = hashOut.trim();
  }

  const localBranch = assertSafeRef(currentStatus.currentBranch || repo.branch);
  const targetBranch = repo.policy.useStagingBranch
    ? assertSafeRef(repo.policy.stagingBranchName)
    : localBranch;

  const pushRefSpec = repo.policy.useStagingBranch ? `${localBranch}:${targetBranch}` : localBranch;
  await runGit(repo.localPath, ['push', '-u', 'origin', pushRefSpec], token);

  repo.lastSyncAt = new Date().toISOString();
  await updateRepoRecord(repo);

  addLog({
    repoId: repo.id,
    repoName: repo.name,
    direction: 'server-to-github',
    status: 'success',
    summary: `Push Serveur → GitHub (${targetBranch})`,
    details: createdCommitHash
      ? `Commit ${createdCommitHash} poussé vers origin/${targetBranch}`
      : `Branche poussée vers origin/${targetBranch}`,
    commitHash: createdCommitHash,
    durationMs: Date.now() - start,
  });

  return {
    status: await getRepoStatus(id),
    message: `Modifications poussées vers origin/${targetBranch}`,
  };
}

export async function bidirectionalSync(
  id: string,
  commitMessage?: string
): Promise<{ status: RepoStatusDetail; message: string; hasConflicts: boolean }> {
  const repo = await getRepoOrThrow(id);
  const token = await getEffectiveToken(id);
  const start = Date.now();
  await ensureGitIdentity(repo.localPath);

  await createSnapshotTag(repo);
  const before = await getRepoStatus(id);
  const leakScan = await scanRepoForLeakedSecrets(id);
  const criticalLeaks = leakScan.findings.filter((f) => f.severity === 'critical');
  if (criticalLeaks.length > 0) {
    const first = criticalLeaks[0];
    addLog({
      repoId: repo.id,
      repoName: repo.name,
      direction: 'bidirectional',
      status: 'error',
      summary: `Sync bloquée : ${criticalLeaks.length} fuite(s) de secret détectée(s)`,
      details: `${first.file} (ligne ${first.line}) — ${first.rule}`,
      durationMs: Date.now() - start,
    });
    throw new Error(
      `Synchronisation bloquée par l’anti-fuite : ${first.rule} dans ${first.file}:${first.line}.`
    );
  }

  let createdCommitHash: string | undefined;
  if (before.changes.length > 0) {
    await runGit(repo.localPath, ['add', '-A']);
    const msg =
      (commitMessage || '').trim() ||
      `sync(bidirectional): sauvegarde serveur (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`;
    await runGit(repo.localPath, ['commit', '-m', msg]);
    const { stdout: hashOut } = await runGit(repo.localPath, ['rev-parse', '--short', 'HEAD']);
    createdCommitHash = hashOut.trim();
  }

  const branch = assertSafeRef(before.currentBranch || repo.branch);
  await runGit(repo.localPath, ['fetch', '--prune', 'origin'], token);

  const pullArgs = ['pull'];
  if (repo.policy.strategy === 'ff-only') pullArgs.push('--ff-only');
  else if (repo.policy.strategy === 'rebase-autostash') pullArgs.push('--rebase', '--autostash');
  else pullArgs.push('--no-rebase');
  pullArgs.push('origin', branch);

  try {
    await runGit(repo.localPath, pullArgs, token);
  } catch (err: unknown) {
    const conflictState = await getRepoStatus(id);
    if (conflictState.conflicts.length > 0) {
      addLog({
        repoId: repo.id,
        repoName: repo.name,
        direction: 'bidirectional',
        status: 'conflict',
        summary: `Conflit bidirectionnel sur ${conflictState.conflicts.length} fichier(s)`,
        details: conflictState.conflicts.join(', '),
        commitHash: createdCommitHash,
        durationMs: Date.now() - start,
      });
      return {
        status: conflictState,
        message: 'Conflit détecté durant le sync bidirectionnel. Résolvez chaque fichier puis relancez.',
        hasConflicts: true,
      };
    }
    throw err;
  }

  const targetBranch = repo.policy.useStagingBranch
    ? assertSafeRef(repo.policy.stagingBranchName)
    : branch;
  const pushRefSpec = repo.policy.useStagingBranch ? `${branch}:${targetBranch}` : branch;

  await runGit(repo.localPath, ['push', '-u', 'origin', pushRefSpec], token);
  const hookMsg = await runSafePostPullAction(repo);

  repo.lastSyncAt = new Date().toISOString();
  await updateRepoRecord(repo);

  const after = await getRepoStatus(id);
  addLog({
    repoId: repo.id,
    repoName: repo.name,
    direction: 'bidirectional',
    status: 'success',
    summary: `Sync bidirectionnelle complète (${branch} ↔ origin/${targetBranch})${hookMsg}`,
    details: createdCommitHash
      ? `Commit local ${createdCommitHash} fusionné et synchronisé.`
      : 'Serveur et GitHub parfaitement alignés.',
    commitHash: createdCommitHash || after.commits[0]?.shortHash,
    durationMs: Date.now() - start,
  });

  return {
    status: after,
    message: `Synchronisation bidirectionnelle terminée avec succès${hookMsg}`,
    hasConflicts: false,
  };
}

export async function resolveConflict(
  id: string,
  filePath: string,
  resolution: 'ours' | 'theirs'
): Promise<RepoStatusDetail> {
  const repo = await getRepoOrThrow(id);
  const start = Date.now();
  const absFile = resolveSafeRepoFile(repo.localPath, filePath);
  const relPath = path.relative(repo.localPath, absFile);

  await ensureGitIdentity(repo.localPath);
  await runGit(repo.localPath, ['checkout', `--${resolution}`, '--', relPath]);
  await runGit(repo.localPath, ['add', '--', relPath]);

  const check = await getRepoStatus(id);
  if (check.conflicts.length === 0) {
    // Check if rebase or merge is in progress and continue/commit
    const rebaseMergeDir = path.join(repo.localPath, '.git', 'rebase-merge');
    const rebaseApplyDir = path.join(repo.localPath, '.git', 'rebase-apply');
    const mergeHeadFile = path.join(repo.localPath, '.git', 'MERGE_HEAD');

    const isRebase = await fs
      .access(rebaseMergeDir)
      .then(() => true)
      .catch(() =>
        fs
          .access(rebaseApplyDir)
          .then(() => true)
          .catch(() => false)
      );
    const isMerge = await fs
      .access(mergeHeadFile)
      .then(() => true)
      .catch(() => false);

    if (isRebase) {
      await execFileAsync('git', ['-c', 'core.editor=true', 'rebase', '--continue'], {
        cwd: repo.localPath,
        env: { ...process.env, GIT_EDITOR: 'true', GIT_TERMINAL_PROMPT: '0' },
      });
    } else if (isMerge) {
      await runGit(repo.localPath, ['commit', '--no-edit']);
    }
  }

  addLog({
    repoId: repo.id,
    repoName: repo.name,
    direction: 'conflict-resolve',
    status: 'success',
    summary: `Conflit résolu sur ${relPath} (${resolution === 'ours' ? 'Version Serveur' : 'Version GitHub'})`,
    details: 'Index mis à jour et opération poursuivie.',
    durationMs: Date.now() - start,
  });

  return getRepoStatus(id);
}

export async function rollbackToSnapshot(id: string, tagName: string): Promise<RepoStatusDetail> {
  const repo = await getRepoOrThrow(id);
  const safeTag = assertSafeRef(tagName);
  const start = Date.now();

  await runGit(repo.localPath, ['reset', '--hard', safeTag]);
  addLog({
    repoId: repo.id,
    repoName: repo.name,
    direction: 'rollback',
    status: 'info',
    summary: `Rollback effectué vers ${safeTag}`,
    details: 'L’état du serveur a été restauré au snapshot précédent.',
    durationMs: Date.now() - start,
  });

  return getRepoStatus(id);
}

export async function getRepoDiff(id: string, filePath?: string): Promise<string> {
  const repo = await getRepoOrThrow(id);
  const args = ['diff', 'HEAD'];
  if (filePath) {
    const abs = resolveSafeRepoFile(repo.localPath, filePath);
    args.push('--', path.relative(repo.localPath, abs));
  }
  const { stdout } = await runGit(repo.localPath, args);
  if (stdout.trim()) return stdout;

  // Fallback: diff between local HEAD and origin/<branch>
  const branch = assertSafeRef(repo.branch);
  try {
    const { stdout: remoteDiff } = await runGit(repo.localPath, [
      'diff',
      `HEAD..origin/${branch}`,
    ]);
    return remoteDiff || 'Aucune différence détectée entre le serveur et origin.';
  } catch {
    return 'Aucune différence non commitée détectée.';
  }
}

export async function listRepoFiles(
  id: string
): Promise<Array<{ path: string; size: number; modifiedAt: string }>> {
  const repo = await getRepoOrThrow(id);
  const results: Array<{ path: string; size: number; modifiedAt: string }> = [];

  async function walk(dir: string) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        const stat = await fs.stat(full);
        results.push({
          path: path.relative(repo.localPath, full),
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
        });
      }
    }
  }

  await walk(repo.localPath);
  return results.sort((a, b) => a.path.localeCompare(b.path)).slice(0, 100);
}

export async function readRepoFile(id: string, relPath: string): Promise<string> {
  const repo = await getRepoOrThrow(id);
  const abs = resolveSafeRepoFile(repo.localPath, relPath);
  return fs.readFile(abs, 'utf-8');
}

export async function writeRepoFile(id: string, relPath: string, content: string): Promise<RepoStatusDetail> {
  const repo = await getRepoOrThrow(id);
  const abs = resolveSafeRepoFile(repo.localPath, relPath);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content, 'utf-8');
  return getRepoStatus(id);
}

export async function updateRepoPolicy(
  id: string,
  patch: Partial<SyncPolicy> & { token?: string; clearToken?: boolean; branch?: string }
): Promise<RepoStatusDetail> {
  const repo = await getRepoOrThrow(id);

  if (patch.clearToken) {
    await deleteEncryptedRepoToken(id);
  } else if (patch.token && patch.token.trim()) {
    await setEncryptedRepoToken(id, patch.token.trim());
  }

  if (patch.branch && patch.branch.trim()) {
    const safeBranch = assertSafeRef(patch.branch);
    await runGit(repo.localPath, ['checkout', safeBranch]);
    repo.branch = safeBranch;
  }

  repo.policy = {
    strategy: patch.strategy ?? repo.policy.strategy,
    autoSnapshot: patch.autoSnapshot ?? repo.policy.autoSnapshot,
    autoSyncOnWebhook: patch.autoSyncOnWebhook ?? repo.policy.autoSyncOnWebhook,
    useStagingBranch: patch.useStagingBranch ?? repo.policy.useStagingBranch,
    stagingBranchName: patch.stagingBranchName
      ? assertSafeRef(patch.stagingBranchName)
      : repo.policy.stagingBranchName,
    postPullAction: patch.postPullAction ?? repo.policy.postPullAction,
    protectedPaths: Array.isArray(patch.protectedPaths)
      ? patch.protectedPaths.map((p) => p.trim()).filter(Boolean)
      : repo.policy.protectedPaths,
    driftIntervalMinutes: Number(patch.driftIntervalMinutes ?? repo.policy.driftIntervalMinutes),
    linkedContainers: Array.isArray(patch.linkedContainers)
      ? patch.linkedContainers.map((c) => c.trim()).filter(Boolean)
      : repo.policy.linkedContainers || [],
  };

  // Sync protectedPaths into .gitignore cleanly
  if (Array.isArray(patch.protectedPaths)) {
    const gitignorePath = path.join(repo.localPath, '.gitignore');
    let current = '';
    try {
      current = await fs.readFile(gitignorePath, 'utf-8');
    } catch {
      current = '';
    }
    const existingLines = new Set(current.split('\n').map((l) => l.trim()).filter(Boolean));
    for (const p of repo.policy.protectedPaths) {
      existingLines.add(p);
    }
    await fs.writeFile(gitignorePath, Array.from(existingLines).join('\n') + '\n', 'utf-8');
  }

  await updateRepoRecord(repo);
  return getRepoStatus(id);
}

export async function simulateGithubRemoteCommit(
  id: string,
  fileName: string,
  content: string,
  commitMsg: string
): Promise<RepoStatusDetail> {
  const repo = await getRepoOrThrow(id);
  if (!repo.isSandbox || !repo.bareRemotePath) {
    throw new Error('La simulation distante est réservée aux dépôts sandbox.');
  }
  const start = Date.now();
  const tempClone = path.join(getWorkspacesRoot(), `_tmp-${crypto.randomBytes(4).toString('hex')}`);

  try {
    await runGit(getWorkspacesRoot(), ['clone', repo.bareRemotePath, tempClone]);
    await ensureGitIdentity(tempClone);
    const abs = resolveSafeRepoFile(tempClone, fileName);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, content, 'utf-8');
    await runGit(tempClone, ['add', '-A']);
    await runGit(tempClone, ['commit', '-m', commitMsg || 'feat(github): modification effectuée sur GitHub']);
    await runGit(tempClone, ['push', 'origin', assertSafeRef(repo.branch)]);

    await runGit(repo.localPath, ['fetch', '--prune', 'origin']);

    const { stdout: hashOut } = await runGit(tempClone, ['rev-parse', '--short', 'HEAD']);
    addLog({
      repoId: repo.id,
      repoName: repo.name,
      direction: 'fetch',
      status: 'info',
      summary: `Nouveau commit détecté sur GitHub (${hashOut.trim()})`,
      details: `${fileName} modifié à distance : "${commitMsg}"`,
      commitHash: hashOut.trim(),
      durationMs: Date.now() - start,
    });
  } finally {
    await fs.rm(tempClone, { recursive: true, force: true });
  }

  return getRepoStatus(id);
}

export async function handleGithubWebhook(
  repoFullName: string,
  branchRef: string
): Promise<{ matched: number; synced: string[] }> {
  const repos = await readRegistry();
  const branch = branchRef.replace(/^refs\/heads\//, '');
  const matchedRepos = repos.filter(
    (r) => r.githubOwnerRepo?.toLowerCase() === repoFullName.toLowerCase()
  );

  const synced: string[] = [];
  for (const repo of matchedRepos) {
    addLog({
      repoId: repo.id,
      repoName: repo.name,
      direction: 'webhook',
      status: 'info',
      summary: `Webhook GitHub reçu sur ${branch}`,
      details: repo.policy.autoSyncOnWebhook
        ? 'Synchronisation automatique déclenchée.'
        : 'Fetch lancé (auto-sync désactivé).',
      durationMs: 40,
    });

    if (repo.policy.autoSyncOnWebhook) {
      await pullFromGithub(repo.id);
      synced.push(repo.id);
    } else {
      await fetchRepo(repo.id);
    }
  }

  return { matched: matchedRepos.length, synced };
}

export async function findReposByGithubFullName(repoFullName: string): Promise<ManagedRepo[]> {
  const repos = await readRegistry();
  return repos.filter(
    (r) => r.githubOwnerRepo?.toLowerCase() === repoFullName.trim().toLowerCase()
  );
}

export async function getRepoInternalContext(id: string): Promise<{
  repo: ManagedRepo;
  token?: string;
}> {
  const repo = await getRepoOrThrow(id);
  return {
    repo,
    token: await getEffectiveToken(id),
  };
}

export async function bindManagedRepoGithubRemote(
  id: string,
  ghRepo: { fullName: string; cloneUrl: string; branch: string },
  explicitToken?: string
): Promise<ManagedRepo> {
  const repo = await getRepoOrThrow(id);
  if (explicitToken?.trim()) {
    await setEncryptedRepoToken(id, explicitToken.trim());
  }
  await ensureGitIdentity(repo.localPath);
  try {
    await runGit(repo.localPath, ['remote', 'set-url', 'origin', ghRepo.cloneUrl]);
  } catch {
    await runGit(repo.localPath, ['remote', 'add', 'origin', ghRepo.cloneUrl]);
  }
  repo.remoteUrl = ghRepo.cloneUrl;
  repo.githubOwnerRepo = ghRepo.fullName;
  repo.isSandbox = false;
  repo.branch = assertSafeRef(ghRepo.branch || repo.branch || 'main');
  await updateRepoRecord(repo);
  return repo;
}

export function recordExternalSyncLog(entry: Omit<SyncLogEntry, 'id' | 'timestamp'>): SyncLogEntry {
  return addLog(entry);
}

export async function completeBranchSetup(id: string): Promise<RepoStatusDetail> {
  const repo = await getRepoOrThrow(id);
  const token = await getEffectiveToken(id);
  const prodBranch = 'main';
  const stagingBranch = 'develop';

  const setup: BranchSetupState = repo.branchSetup
    ? { ...repo.branchSetup, warnings: [] }
    : {
        defaultBranch: stagingBranch,
        prodBranch,
        stagingBranch,
        hasMain: false,
        hasDevelop: false,
        mainPushed: false,
        developPushed: false,
        defaultBranchSet: false,
        mainProtected: false,
        pendingSteps: ['push_main', 'push_develop', 'set_default_branch', 'protect_main'],
        warnings: [],
        updatedAt: new Date().toISOString(),
      };

  // Ensure both branches exist locally from the same initial commit if missing
  const { stdout: branchesOut } = await runGit(repo.localPath, ['branch', '--format=%(refname:short)']);
  const localBranches = new Set(
    branchesOut
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
  );
  setup.hasMain = localBranches.has(prodBranch);
  setup.hasDevelop = localBranches.has(stagingBranch);

  if (setup.hasMain && !setup.hasDevelop) {
    await runGit(repo.localPath, ['branch', stagingBranch, prodBranch]);
    setup.hasDevelop = true;
  } else if (setup.hasDevelop && !setup.hasMain) {
    await runGit(repo.localPath, ['branch', prodBranch, stagingBranch]);
    setup.hasMain = true;
  }

  if (setup.hasMain && !setup.mainPushed) {
    try {
      await runGit(repo.localPath, ['push', '-u', 'origin', prodBranch], token);
      setup.mainPushed = true;
    } catch (err) {
      setup.warnings.push(
        `Push "${prodBranch}" échoué : ${sanitizeSecretText(err instanceof Error ? err.message : 'erreur git')}`
      );
    }
  }

  if (setup.hasDevelop && !setup.developPushed) {
    try {
      await runGit(repo.localPath, ['push', '-u', 'origin', stagingBranch], token);
      setup.developPushed = true;
    } catch (err) {
      setup.warnings.push(
        `Push "${stagingBranch}" échoué : ${sanitizeSecretText(err instanceof Error ? err.message : 'erreur git')}`
      );
    }
  }

  if (repo.githubOwnerRepo && token) {
    if (setup.developPushed && !setup.defaultBranchSet) {
      const defRes = await setGithubDefaultBranch({
        ownerRepo: repo.githubOwnerRepo,
        branch: stagingBranch,
        token,
      });
      setup.defaultBranchSet = defRes.applied;
      if (defRes.warning) setup.warnings.push(defRes.warning);
    }

    if (setup.mainPushed && !setup.mainProtected) {
      const protRes = await applyRepoBranchProtection({
        ownerRepo: repo.githubOwnerRepo,
        branch: prodBranch,
        requiredChecks: ['qualite-et-tests'],
        token,
      });
      setup.mainProtected = protRes.applied;
      if (protRes.warning) setup.warnings.push(protRes.warning);
    }
  } else if (repo.isSandbox && repo.bareRemotePath) {
    if (setup.developPushed) {
      await runGit(repo.bareRemotePath, ['symbolic-ref', 'HEAD', `refs/heads/${stagingBranch}`]).catch(
        () => {}
      );
      setup.defaultBranchSet = true;
    }
  }

  setup.pendingSteps = [];
  if (!setup.mainPushed) setup.pendingSteps.push('push_main');
  if (!setup.developPushed) setup.pendingSteps.push('push_develop');
  if (!setup.defaultBranchSet) setup.pendingSteps.push('set_default_branch');
  if (repo.githubOwnerRepo && !setup.mainProtected) setup.pendingSteps.push('protect_main');
  setup.updatedAt = new Date().toISOString();

  repo.branchSetup = setup;
  if (setup.hasDevelop && setup.developPushed) {
    repo.branch = stagingBranch;
  }
  await updateRepoRecord(repo);

  addLog({
    repoId: repo.id,
    repoName: repo.name,
    direction: repo.githubOwnerRepo ? 'server-to-github' : 'bidirectional',
    status: setup.pendingSteps.length === 0 ? 'success' : 'info',
    summary:
      setup.pendingSteps.length === 0
        ? 'Configuration branches main + develop finalisée'
        : `Reprise branches : ${setup.pendingSteps.length} étape(s) restante(s)`,
    details: setup.warnings.join(' | ') || 'main (prod) + develop (staging, défaut) prêts.',
    durationMs: 0,
  });

  return getRepoStatus(id);
}

export async function updateRepoProjectAndKind(
  id: string,
  projectId: string,
  kind: 'backend' | 'frontend'
): Promise<ManagedRepo> {
  const repo = await getRepoOrThrow(id);
  repo.projectId = projectId;
  repo.kind = kind;
  await updateRepoRecord(repo);
  return repo;
}

export function getSyncLogs(): SyncLogEntry[] {
  return syncLogs;
}
