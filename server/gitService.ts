import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { controlContainer } from './dockerService.ts';
import { scanRepoForLeakedSecrets } from './envVaultService.ts';

const execFileAsync = promisify(execFile);

const WORKSPACES_ROOT = path.resolve(process.cwd(), '.git-sync-workspaces');
const REMOTES_ROOT = path.join(WORKSPACES_ROOT, '_remotes');
const REGISTRY_FILE = path.join(WORKSPACES_ROOT, 'registry.json');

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

export interface ManagedRepo {
  id: string;
  name: string;
  localPath: string;
  remoteUrl: string;
  githubOwnerRepo: string | null;
  branch: string;
  isSandbox: boolean;
  bareRemotePath?: string;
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

const sessionTokens = new Map<string, string>();
let syncLogs: SyncLogEntry[] = [];

const SAFE_REF_REGEX = /^[a-zA-Z0-9._/-]+$/;
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const GITHUB_HTTPS_REGEX = /^https:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?\/?$/;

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

function getEffectiveToken(repoId: string): string | undefined {
  return sessionTokens.get(repoId) || process.env.GITHUB_TOKEN || undefined;
}

async function runGit(
  cwd: string,
  args: string[],
  token?: string
): Promise<{ stdout: string; stderr: string }> {
  const finalArgs: string[] = [];
  if (token) {
    const basic = Buffer.from(`x-access-token:${token}`, 'utf-8').toString('base64');
    finalArgs.push('-c', `http.extraheader=AUTHORIZATION: basic ${basic}`);
  }
  finalArgs.push(...args);

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
  };

  return execFileAsync('git', finalArgs, {
    cwd,
    env,
    maxBuffer: 4 * 1024 * 1024,
  });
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
    const raw = await fs.readFile(REGISTRY_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeRegistry(repos: ManagedRepo[]): Promise<void> {
  await fs.mkdir(WORKSPACES_ROOT, { recursive: true });
  await fs.writeFile(REGISTRY_FILE, JSON.stringify(repos, null, 2), 'utf-8');
}

export async function initializeWorkspaces(): Promise<void> {
  await fs.mkdir(WORKSPACES_ROOT, { recursive: true });
  await fs.mkdir(REMOTES_ROOT, { recursive: true });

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
    image: postgres:17-alpine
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
  const bareDir = path.join(REMOTES_ROOT, 'platforme-prod.git');
  const workDir = path.join(WORKSPACES_ROOT, sandboxId);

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
    image: postgres:17-alpine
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

  const githubMeta = repo.githubOwnerRepo
    ? await fetchGithubMetadata(repo.githubOwnerRepo, getEffectiveToken(repo.id))
    : null;

  return {
    repo: {
      id: repo.id,
      name: repo.name,
      remoteUrl: repo.remoteUrl,
      githubOwnerRepo: repo.githubOwnerRepo,
      branch: parsed.branch || repo.branch,
      isSandbox: repo.isSandbox,
      policy: repo.policy,
      createdAt: repo.createdAt,
      lastSyncAt: repo.lastSyncAt,
      hasToken: Boolean(getEffectiveToken(repo.id)),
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

export async function getGithubConfigStatus(): Promise<{
  envTokenConfigured: boolean;
  githubUsername: string | null;
}> {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    return { envTokenConfigured: false, githubUsername: null };
  }
  try {
    const res = await fetch('https://api.github.com/user', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'SecOps-Git-Sync-Wilaya-Alger',
      },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      return { envTokenConfigured: true, githubUsername: null };
    }
    const data = (await res.json()) as { login?: string };
    return {
      envTokenConfigured: true,
      githubUsername: typeof data.login === 'string' ? data.login : null,
    };
  } catch {
    return { envTokenConfigured: true, githubUsername: null };
  }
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
  const effectiveToken = input.token?.trim() || process.env.GITHUB_TOKEN?.trim();
  if (!effectiveToken) {
    throw new Error(
      'Jeton GitHub (PAT) requis pour créer un dépôt sur GitHub. Saisissez un jeton avec la portée repo ou configurez GITHUB_TOKEN sur le serveur.'
    );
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

  const cleanOrg = input.org?.trim();
  if (cleanOrg && !SAFE_GITHUB_SLUG_REGEX.test(cleanOrg)) {
    throw new Error('Nom d’organisation GitHub invalide.');
  }

  const endpoint = cleanOrg
    ? `https://api.github.com/orgs/${encodeURIComponent(cleanOrg)}/repos`
    : 'https://api.github.com/user/repos';

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${effectiveToken}`,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'SecOps-Git-Sync-Wilaya-Alger',
    },
    body: JSON.stringify({
      name: rawSlug,
      description:
        (input.description || '').trim() ||
        'Plateforme gérée par SecOps & Git Sync — Cellule Technique de Numérisation · Wilaya d’Alger',
      private: input.privateRepo !== false,
      auto_init: false,
    }),
    signal: AbortSignal.timeout(10000),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    full_name?: string;
    clone_url?: string;
    html_url?: string;
    default_branch?: string;
    message?: string;
    errors?: Array<{ message?: string }>;
  };

  if (!res.ok) {
    const detail = payload.errors?.[0]?.message || payload.message || `HTTP ${res.status}`;
    if (res.status === 401) {
      throw new Error('Jeton GitHub invalide ou expiré.');
    }
    if (res.status === 403) {
      throw new Error(`Permissions insuffisantes sur le jeton GitHub (portée repo requise) : ${detail}`);
    }
    if (res.status === 422 && /already exists/i.test(detail)) {
      throw new Error(`Le dépôt "${rawSlug}" existe déjà sur ce compte/organisation GitHub.`);
    }
    throw new Error(`Création du dépôt GitHub refusée : ${detail}`);
  }

  if (!payload.full_name || !payload.clone_url) {
    throw new Error('Réponse GitHub incomplète lors de la création du dépôt.');
  }

  return {
    fullName: payload.full_name,
    cloneUrl: payload.clone_url,
    htmlUrl: payload.html_url || `https://github.com/${payload.full_name}`,
    defaultBranch: payload.default_branch || 'main',
  };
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
  skipInitialPush?: boolean;
}): Promise<RepoStatusDetail> {
  await initializeWorkspaces();
  const repos = await readRegistry();
  const id = `repo-${crypto.randomBytes(4).toString('hex')}`;
  const workDir = path.join(WORKSPACES_ROOT, id);
  const start = Date.now();

  if (input.mode === 'github') {
    const rawUrl = (input.remoteUrl || '').trim();
    const match = rawUrl.match(GITHUB_HTTPS_REGEX);
    if (!match) {
      throw new Error('URL GitHub invalide. Utilisez le format https://github.com/utilisateur/depot');
    }
    const ownerRepo = `${match[1]}/${match[2]}`;
    const cleanRemoteUrl = `https://github.com/${ownerRepo}.git`;
    const repoName = (input.name || ownerRepo).trim();
    const token = input.token?.trim() || process.env.GITHUB_TOKEN;

    if (input.token?.trim()) {
      sessionTokens.set(id, input.token.trim());
    }

    const cloneArgs = ['clone'];
    if (input.branch?.trim()) {
      cloneArgs.push('--branch', assertSafeRef(input.branch));
    }
    cloneArgs.push(cleanRemoteUrl, workDir);

    await runGit(WORKSPACES_ROOT, cloneArgs, token);
    await ensureGitIdentity(workDir);

    const { stdout: branchOut } = await runGit(workDir, ['rev-parse', '--abbrev-ref', 'HEAD']);
    const detectedBranch = branchOut.trim() || 'main';

    const created: ManagedRepo = {
      id,
      name: repoName,
      localPath: workDir,
      remoteUrl: cleanRemoteUrl,
      githubOwnerRepo: ownerRepo,
      branch: detectedBranch,
      isSandbox: false,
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
      summary: `Cloné depuis GitHub (${ownerRepo})`,
      details: `Branche active : ${detectedBranch}`,
      durationMs: Date.now() - start,
    });

    return getRepoStatus(id);
  }

  if (input.mode === 'github-create') {
    const targetBranch = input.branch?.trim() ? assertSafeRef(input.branch) : 'main';
    const token = input.token?.trim() || process.env.GITHUB_TOKEN?.trim();
    const desiredSlug = (input.githubRepoName || input.name || id).trim();
    const ghRepo = await createGithubRepository({
      repoName: desiredSlug,
      description: input.description,
      privateRepo: input.privateRepo,
      org: input.org,
      token,
    });

    if (input.token?.trim()) {
      sessionTokens.set(id, input.token.trim());
    }

    await fs.mkdir(workDir, { recursive: true });
    await runGit(workDir, ['init', '-b', targetBranch]);
    await ensureGitIdentity(workDir);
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
    await runGit(workDir, ['remote', 'add', 'origin', ghRepo.cloneUrl]);

    if (!input.skipInitialPush) {
      await runGit(workDir, ['add', '-A']);
      await runGit(workDir, ['commit', '-m', 'chore: initialisation dépôt sur GitHub']);
      await runGit(workDir, ['push', '-u', 'origin', targetBranch], token);
    }

    const displayName = (input.name || ghRepo.fullName).trim();
    const created: ManagedRepo = {
      id,
      name: displayName,
      localPath: workDir,
      remoteUrl: ghRepo.cloneUrl,
      githubOwnerRepo: ghRepo.fullName,
      branch: targetBranch,
      isSandbox: false,
      policy: defaultPolicy(),
      createdAt: new Date().toISOString(),
      lastSyncAt: new Date().toISOString(),
    };

    await writeRegistry([...repos, created]);
    addLog({
      repoId: id,
      repoName: displayName,
      direction: 'server-to-github',
      status: 'success',
      summary: `Dépôt GitHub créé (${ghRepo.fullName})`,
      details: `${input.privateRepo !== false ? 'Privé' : 'Public'} · Branche ${targetBranch}`,
      durationMs: Date.now() - start,
    });

    return getRepoStatus(id);
  }

  // Sandbox mode
  const slug = (input.name || id).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 32) || id;
  const bareDir = path.join(REMOTES_ROOT, `${slug}-${crypto.randomBytes(2).toString('hex')}.git`);
  await fs.mkdir(bareDir, { recursive: true });
  await runGit(bareDir, ['init', '--bare', '-b', 'main']);

  await fs.mkdir(workDir, { recursive: true });
  await runGit(workDir, ['init', '-b', 'main']);
  await ensureGitIdentity(workDir);
  await fs.writeFile(
    path.join(workDir, 'README.md'),
    `# ${input.name || 'Nouveau Projet Serveur'}\n\nInitialisé pour la synchronisation bidirectionnelle.\n`,
    'utf-8'
  );
  await fs.writeFile(path.join(workDir, '.gitignore'), `node_modules/\nvendor/\n.env\n`, 'utf-8');
  await runGit(workDir, ['add', '.']);
  await runGit(workDir, ['commit', '-m', 'chore: dépôt initial']);
  await runGit(workDir, ['remote', 'add', 'origin', bareDir]);
  await runGit(workDir, ['push', '-u', 'origin', 'main']);

  const created: ManagedRepo = {
    id,
    name: input.name?.trim() || `Projet ${slug}`,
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

  await writeRegistry([...repos, created]);
  addLog({
    repoId: id,
    repoName: created.name,
    direction: 'bidirectional',
    status: 'info',
    summary: 'Nouveau sandbox serveur créé',
    details: 'Dépôt local et distant initialisés sur branche main.',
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
    await runGit(repo.localPath, ['push', '-u', 'origin', branch], getEffectiveToken(id));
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
  const token = input.token?.trim() || getEffectiveToken(id);
  const ghRepo = await createGithubRepository({
    repoName: input.repoName?.trim() || repo.name,
    description: input.description,
    privateRepo: input.privateRepo,
    org: input.org,
    token,
  });

  if (input.token?.trim()) {
    sessionTokens.set(id, input.token.trim());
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
  sessionTokens.delete(id);

  const resolvedLocal = path.resolve(repo.localPath);
  if (resolvedLocal.startsWith(WORKSPACES_ROOT + path.sep)) {
    await fs.rm(resolvedLocal, { recursive: true, force: true });
  }
  if (repo.bareRemotePath) {
    const resolvedBare = path.resolve(repo.bareRemotePath);
    if (resolvedBare.startsWith(REMOTES_ROOT + path.sep)) {
      await fs.rm(resolvedBare, { recursive: true, force: true });
    }
  }
}

export async function fetchRepo(id: string): Promise<RepoStatusDetail> {
  const repo = await getRepoOrThrow(id);
  const start = Date.now();
  await runGit(repo.localPath, ['fetch', '--prune', 'origin'], getEffectiveToken(id));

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
  const token = getEffectiveToken(id);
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
  const token = getEffectiveToken(id);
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
  const token = getEffectiveToken(id);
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
    sessionTokens.delete(id);
  } else if (patch.token && patch.token.trim()) {
    sessionTokens.set(id, patch.token.trim());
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
  const tempClone = path.join(WORKSPACES_ROOT, `_tmp-${crypto.randomBytes(4).toString('hex')}`);

  try {
    await runGit(WORKSPACES_ROOT, ['clone', repo.bareRemotePath, tempClone]);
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
    token: getEffectiveToken(id),
  };
}

export function recordExternalSyncLog(entry: Omit<SyncLogEntry, 'id' | 'timestamp'>): SyncLogEntry {
  return addLog(entry);
}

export function getSyncLogs(): SyncLogEntry[] {
  return syncLogs;
}
