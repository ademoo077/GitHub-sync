import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { OperatorRole } from './authService.ts';
import { detectRepoStackHint } from './cicdPreviewService.ts';
import { getRepoInternalContext, recordExternalSyncLog } from './gitService.ts';
import { githubRequest, sanitizeSecretText } from './githubClient.ts';
import {
  getTemplateById,
  getTemplateKind,
  OFFICIAL_STACK_IDS,
  type StackTemplateId,
} from './templates/stackTemplates.ts';
import {
  copyTemplateSnapshot,
  loadTemplateManifest,
  type StackManifest,
} from './templates/templateEngine.ts';

const execFileAsync = promisify(execFile);

export class ScaffoldRepairForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScaffoldRepairForbiddenError';
  }
}

export interface ScaffoldDiffReport {
  repoId: string;
  repoName: string;
  templateId: string;
  templateName: string;
  source: string;
  manifestVersion: string;
  generationMode: 'official-docker' | 'offline-snapshot';
  needsDockerRefresh: boolean;
  baseBranch: string;
  totalFiles: number;
  presentCount: number;
  missingFiles: string[];
  githubConfigured: boolean;
}

export interface ScaffoldRepairResult {
  ok: boolean;
  repoId: string;
  templateId: string;
  branch: string;
  baseBranch: string;
  addedFiles: string[];
  commitHash: string | null;
  pushed: boolean;
  prUrl: string | null;
  prNumber: number | null;
  message: string;
}

async function runGitLocal(
  cwd: string,
  args: string[],
  token?: string
): Promise<{ stdout: string; stderr: string }> {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const finalArgs = [...args];
  if (token && (args[0] === 'push' || args[0] === 'fetch' || args[0] === 'ls-remote')) {
    const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
    finalArgs.unshift('-c', `http.https://github.com/.extraHeader=AUTHORIZATION: basic ${basic}`);
  }
  try {
    return await execFileAsync('git', finalArgs, {
      cwd,
      env,
      timeout: 60_000,
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    throw new Error(sanitizeSecretText(e.stderr || e.message || 'Erreur git'));
  }
}

function assertSafeBranchName(name: string): string {
  const clean = name.trim();
  if (!clean || !/^[a-zA-Z0-9._\/-]+$/.test(clean) || clean.includes('..')) {
    throw new Error(`Nom de branche invalide : ${clean}`);
  }
  return clean;
}

function resolveConfinedPath(baseDir: string, relPath: string): string {
  const base = path.resolve(baseDir);
  if (!relPath || path.isAbsolute(relPath) || relPath.includes('\0')) {
    throw new Error(`Chemin invalide : ${relPath}`);
  }
  const resolved = path.resolve(base, relPath.replace(/\\/g, '/'));
  if (!resolved.startsWith(base + path.sep)) {
    throw new Error(`Tentative de sortie de répertoire bloquée : ${relPath}`);
  }
  return resolved;
}

async function fileExistsInRepo(repoDir: string, relPath: string): Promise<boolean> {
  try {
    const target = resolveConfinedPath(repoDir, relPath);
    const stat = await fs.lstat(target);
    return stat.isFile() || stat.isSymbolicLink();
  } catch {
    return false;
  }
}

async function resolveTargetTemplateId(
  repoDir: string,
  storedTemplateId?: string,
  explicitTemplateId?: string
): Promise<StackTemplateId> {
  if (explicitTemplateId && explicitTemplateId.trim()) {
    const trimmed = explicitTemplateId.trim();
    if (!OFFICIAL_STACK_IDS.includes(trimmed as StackTemplateId)) {
      throw new Error(`Stack non pris en charge pour la réparation : ${trimmed}`);
    }
    return trimmed as StackTemplateId;
  }
  if (storedTemplateId && OFFICIAL_STACK_IDS.includes(storedTemplateId as StackTemplateId)) {
    return storedTemplateId as StackTemplateId;
  }

  // Fallback: detect from repo contents
  const hint = await detectRepoStackHint(repoDir);
  if (hint?.templateId && OFFICIAL_STACK_IDS.includes(hint.templateId as StackTemplateId)) {
    return hint.templateId as StackTemplateId;
  }

  const hasComposer = await fileExistsInRepo(repoDir, 'composer.json');
  if (hasComposer) return 'laravel-php';
  const hasAngular = await fileExistsInRepo(repoDir, 'angular.json');
  if (hasAngular) return 'angular-spa';
  const hasGoMod = await fileExistsInRepo(repoDir, 'go.mod');
  if (hasGoMod) return 'go-microservice';
  const hasPom = await fileExistsInRepo(repoDir, 'pom.xml');
  if (hasPom) return 'java-springboot';
  const hasPy = await fileExistsInRepo(repoDir, 'pyproject.toml');
  if (hasPy) return 'python-fastapi';

  throw new Error(
    'Impossible de détecter automatiquement le framework de ce dépôt. Sélectionnez un stack manuellement.'
  );
}

async function computeMissingFiles(
  repoDir: string,
  manifest: StackManifest
): Promise<{ missingFiles: string[]; presentCount: number; totalFiles: number }> {
  const candidates = manifest.files.filter((f) => f !== 'manifest.json');
  const missingFiles: string[] = [];
  let presentCount = 0;

  for (const rel of candidates) {
    if (await fileExistsInRepo(repoDir, rel)) {
      presentCount++;
    } else {
      missingFiles.push(rel);
    }
  }
  return { missingFiles: missingFiles.sort(), presentCount, totalFiles: candidates.length };
}

export async function getScaffoldDiff(
  repoId: string,
  explicitTemplateId?: string
): Promise<ScaffoldDiffReport> {
  const { repo, token } = await getRepoInternalContext(repoId);
  const templateId = await resolveTargetTemplateId(
    repo.localPath,
    repo.templateId,
    explicitTemplateId
  );
  const template = getTemplateById(templateId);
  const manifest = await loadTemplateManifest(templateId);
  if (!manifest) {
    throw new Error(`Manifeste introuvable pour le stack ${templateId}.`);
  }

  const { missingFiles, presentCount, totalFiles } = await computeMissingFiles(
    repo.localPath,
    manifest
  );

  // Target branch preference: develop if present locally/remotely, else repo default branch
  let baseBranch = repo.branch || 'main';
  try {
    const { stdout } = await runGitLocal(repo.localPath, ['branch', '-a']);
    if (/(^|\s|\*)develop(\s|$)|remotes\/origin\/develop(\s|$)/m.test(stdout)) {
      baseBranch = 'develop';
    }
  } catch {
    // keep repo.branch
  }

  return {
    repoId: repo.id,
    repoName: repo.name,
    templateId,
    templateName: template.name,
    source: manifest.source,
    manifestVersion: manifest.version,
    generationMode: manifest.generationMode,
    needsDockerRefresh: manifest.needsDockerRefresh,
    baseBranch,
    totalFiles,
    presentCount,
    missingFiles,
    githubConfigured: Boolean(repo.githubOwnerRepo && token),
  };
}

export async function repairScaffoldViaPr(
  repoId: string,
  options: {
    actor: string;
    actorRole?: OperatorRole;
    explicitTemplateId?: string;
    requestedBaseBranch?: string;
  }
): Promise<ScaffoldRepairResult> {
  const { repo, token } = await getRepoInternalContext(repoId);
  const templateId = await resolveTargetTemplateId(
    repo.localPath,
    repo.templateId,
    options.explicitTemplateId
  );
  const template = getTemplateById(templateId);
  const kind = getTemplateKind(templateId);

  // Server-side RBAC check
  if (options.actorRole === 'cellule-lead') {
    throw new ScaffoldRepairForbiddenError(
      'Le rôle Responsable de la Cellule est en lecture seule et ne peut pas modifier les dépôts.'
    );
  }
  if (options.actorRole === 'frontend-dev' && kind === 'backend') {
    throw new ScaffoldRepairForbiddenError(
      'Le rôle Développeur Frontend ne peut pas réparer le scaffolding d’un dépôt backend.'
    );
  }
  if (options.actorRole === 'backend-dev' && kind === 'frontend') {
    throw new ScaffoldRepairForbiddenError(
      'Le rôle Développeur Backend ne peut pas réparer le scaffolding d’un dépôt frontend.'
    );
  }

  const manifest = await loadTemplateManifest(templateId);
  if (!manifest) {
    throw new Error(`Manifeste introuvable pour le stack ${templateId}.`);
  }

  const { missingFiles } = await computeMissingFiles(repo.localPath, manifest);
  const baseBranch = assertSafeBranchName(
    options.requestedBaseBranch || repo.branch || 'main'
  );

  if (missingFiles.length === 0) {
    return {
      ok: true,
      repoId: repo.id,
      templateId,
      branch: baseBranch,
      baseBranch,
      addedFiles: [],
      commitHash: null,
      pushed: false,
      prUrl: null,
      prNumber: null,
      message: `Le dépôt contient déjà tous les fichiers du modèle ${template.name}. Aucune action requise.`,
    };
  }

  // Remember current branch so we leave the working tree on it
  let originalBranch = repo.branch || 'main';
  try {
    const { stdout } = await runGitLocal(repo.localPath, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (stdout.trim() && stdout.trim() !== 'HEAD') {
      originalBranch = stdout.trim();
    }
  } catch {
    // ignore
  }

  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 12);
  const repairBranch = `chore/repair-scaffolding-${stamp}`;

  await runGitLocal(repo.localPath, ['checkout', '-b', repairBranch]);

  let copied: string[] = [];
  let commitHash: string | null = null;
  let pushed = false;
  let prUrl: string | null = null;
  let prNumber: number | null = null;
  let resolvedPrBase = baseBranch;
  let message = '';

  try {
    const copyRes = await copyTemplateSnapshot(templateId, repo.localPath, {
      overwrite: false,
      onlyFiles: missingFiles,
    });
    copied = copyRes.copied;

    if (copied.length === 0) {
      message = 'Aucun fichier manquant à copier.';
    } else {
      await runGitLocal(repo.localPath, ['add', '--', ...copied]);
      await runGitLocal(repo.localPath, [
        'commit',
        '-m',
        `chore(scaffold): add ${copied.length} missing ${template.name} file(s)`,
      ]);
      const { stdout: hashOut } = await runGitLocal(repo.localPath, ['rev-parse', '--short', 'HEAD']);
      commitHash = hashOut.trim() || null;

      if (repo.githubOwnerRepo && token) {
        try {
          await runGitLocal(repo.localPath, ['push', '-u', 'origin', repairBranch], token);
          pushed = true;

          // Check whether develop exists on GitHub; otherwise fall back to repo default branch
          const targetCandidates =
            options.requestedBaseBranch
              ? [baseBranch]
              : ['develop', repo.branch || 'main'].filter((v, i, a) => a.indexOf(v) === i);

          let prTargetFound = false;
          for (const candidate of targetCandidates) {
            try {
              await githubRequest<{ name: string }>(
                `/repos/${repo.githubOwnerRepo}/branches/${encodeURIComponent(candidate)}`,
                { token }
              );
              resolvedPrBase = candidate;
              prTargetFound = true;
              break;
            } catch {
              // try next candidate
            }
          }

          if (prTargetFound) {
            const prBody = [
              `Réparation automatique du scaffolding **${template.name}** (\`${manifest.source}\` · v${manifest.version}).`,
              '',
              `- **Fichiers ajoutés (${copied.length})** : aucun fichier existant n'a été écrasé.`,
              ...copied.slice(0, 40).map((f) => `  - \`${f}\``),
              copied.length > 40 ? `  - … et ${copied.length - 40} autres fichier(s)` : '',
              '',
              `_Demandé par ${options.actor} via SecOps & Git Sync._`,
            ]
              .filter(Boolean)
              .join('\n');

            const pr = await githubRequest<{ html_url: string; number: number }>(
              `/repos/${repo.githubOwnerRepo}/pulls`,
              {
                method: 'POST',
                token,
                body: {
                  title: `chore(scaffold): ajouter ${copied.length} fichier(s) manquant(s) (${template.name})`,
                  head: repairBranch,
                  base: resolvedPrBase,
                  body: prBody,
                },
              }
            );
            prUrl = pr.data.html_url;
            prNumber = pr.data.number;
            message = `Pull Request #${pr.data.number} ouverte vers « ${resolvedPrBase} » avec ${copied.length} fichier(s) ajouté(s).`;
          } else {
            message = `Branche « ${repairBranch} » poussée avec ${copied.length} fichier(s), mais la branche cible (${baseBranch}) est introuvable sur GitHub.`;
          }
        } catch (err) {
          const reason = sanitizeSecretText(err instanceof Error ? err.message : 'Erreur GitHub');
          message = `Branche locale « ${repairBranch} » créée (${copied.length} fichier(s)), mais push/PR GitHub impossible : ${reason}`;
        }
      } else {
        message = `Branche locale « ${repairBranch} » créée avec ${copied.length} fichier(s) manquant(s) (aucun fichier existant écrasé). Connectez GitHub pour ouvrir automatiquement une Pull Request vers « develop ».`;
      }
    }
  } finally {
    // Always restore original branch cleanly so the repo's active branch stays untouched until merge
    await runGitLocal(repo.localPath, ['checkout', originalBranch]).catch(() => {});
  }

  recordExternalSyncLog({
    repoId: repo.id,
    repoName: repo.name,
    direction: pushed ? 'server-to-github' : 'bidirectional',
    status: copied.length > 0 ? 'success' : 'info',
    summary: prNumber
      ? `Réparation scaffolding : PR #${prNumber} vers ${resolvedPrBase}`
      : `Réparation scaffolding : branche ${repairBranch}`,
    details: `${copied.length} fichier(s) ajouté(s), 0 écrasé(s) · par ${options.actor}`,
    durationMs: 0,
  });

  return {
    ok: true,
    repoId: repo.id,
    templateId,
    branch: repairBranch,
    baseBranch: resolvedPrBase,
    addedFiles: copied,
    commitHash,
    pushed,
    prUrl,
    prNumber,
    message,
  };
}
