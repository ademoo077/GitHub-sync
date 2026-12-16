import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import fsSync from 'node:fs';
import https from 'node:https';
import { createServer as createViteServer } from 'vite';
import {
  addRepo,
  bidirectionalSync,
  fetchRepo,
  findReposByGithubFullName,
  getGithubConfigStatus,
  getRepoDiff,
  getRepoStatus,
  getSyncLogs,
  handleGithubWebhook,
  initializeWorkspaces,
  linkRepoToGithub,
  listRepoFiles,
  listReposWithStatus,
  pullFromGithub,
  pushToGithub,
  readRepoFile,
  recordExternalSyncLog,
  removeRepo,
  resolveConflict,
  rollbackToSnapshot,
  simulateGithubRemoteCommit,
  updateRepoPolicy,
  writeRepoFile,
} from './server/gitService.ts';
import {
  buildDockerImage,
  controlContainer,
  getContainerLogs,
  getDockerActionLogs,
  getDockerfilePreset,
  getDockerOverview,
  getWorkspaceCompose,
  getWorkspaceDockerfile,
  listDockerImages,
  removeContainer,
  removeDockerImage,
  saveWorkspaceCompose,
  upsertContainer,
} from './server/dockerService.ts';
import {
  addPlatform,
  applySecurityRemediation,
  listPlatforms,
  probePlatform,
  removePlatform,
  runSecurityAudit,
} from './server/securityService.ts';
import {
  authenticateOperator,
  createTeamUser,
  deleteTeamUser,
  getAuthStatus,
  listTeamUsers,
  type OperatorRole,
  revokeSessionToken,
  setupInitialOperator,
  updateTeamUser,
  verifySessionToken,
} from './server/authService.ts';
import {
  addFirewallRule,
  addProxyRoute,
  getInfraOverview,
  removeFirewallRule,
  removeProxyRoute,
  runCertbotRenewCheck,
  testProxyConfiguration,
} from './server/infraNetworkService.ts';
import {
  addBackupTarget,
  deleteBackupRecord,
  getBackupArchiveDownload,
  getBackupsOverview,
  removeBackupTarget,
  restoreBackup,
  runBackupNow,
  runPreDeployBackupsForRepo,
  startBackupScheduler,
  updateBackupTarget,
} from './server/backupService.ts';
import {
  generateOfficialCsvReport,
  generateOfficialPdfReport,
  getSlaDashboard,
  probeAllPlatformsAndRecord,
  startSlaProber,
  type SlaPeriod,
} from './server/slaReportService.ts';
import {
  applyRuntimeHardening,
  deployPlatform,
  inspectRuntimeHardening,
  listDeployments,
  listDeployTemplates,
  removeDeployment,
  rollbackBlueGreenDeploy,
  suggestNextAppPort,
  triggerBlueGreenDeploy,
} from './server/deployPlatformService.ts';
import {
  deleteVaultEntry,
  listVaultEntries,
  materializeRuntimeEnvFile,
  revealVaultEntry,
  scanRepoForLeakedSecrets,
  setVaultEntry,
  type VaultEnvironment,
} from './server/envVaultService.ts';
import {
  addServerNode,
  execNodeDiagnostic,
  getMinioOverview,
  listServerNodes,
  type NodeDiagnosticCommand,
  regenerateServerNodeKey,
  removeServerNode,
  saveMinioConfig,
  syncBackupsToMinio,
  testMinioConnection,
  testServerNode,
} from './server/nodesAndStorageService.ts';
import {
  deployPreviewEnvironment,
  destroyPreviewEnvironment,
  destroyPreviewsForClosedPr,
  dispatchGithubWorkflow,
  generateWorkflowForRepo,
  getRepoWorkflowState,
  listGithubWorkflowRuns,
  listPreviewEnvironments,
  probePreviewEnvironment,
} from './server/cicdPreviewService.ts';
import {
  deleteWorkspaceSeed,
  executeDbConsoleQuery,
  getWorkspaceDbOverview,
  type MigrationAction,
  type MigrationFramework,
  runMigrationAction,
  runSeedFile,
  saveWorkspaceSeed,
} from './server/dbStudioService.ts';
import {
  executeApiTest,
  execInContainer,
  getContainerMetrics,
  inspectOpenApiSpec,
  scaffoldOpenApiSpec,
  startContainerLogStream,
} from './server/observabilityService.ts';
import { generatePlatformDocumentationPdf } from './server/platformDocPdfService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

async function startServer() {
  await initializeWorkspaces();
  startBackupScheduler();
  startSlaProber();

  const app = express();

  // Capture raw body for GitHub Webhook HMAC-SHA256 verification
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  const SESSION_COOKIE_NAME = 'github_sync_session';
  const SESSION_COOKIE_MAX_AGE = 12 * 60 * 60;

  const readSessionCookie = (req: express.Request): string | undefined => {
    const raw = req.headers.cookie;
    if (!raw) return undefined;
    for (const part of raw.split(';')) {
      const [name, ...rest] = part.trim().split('=');
      if (name === SESSION_COOKIE_NAME) {
        const value = rest.join('=');
        try {
          return decodeURIComponent(value);
        } catch {
          return value;
        }
      }
    }
    return undefined;
  };

  const setSessionCookie = (res: express.Response, token: string): void => {
    // HttpOnly + SameSite=Lax: survives page refresh, not readable by JS.
    // No Secure flag so the same cookie works on both local HTTP and local HTTPS.
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Max-Age=${SESSION_COOKIE_MAX_AGE}; Path=/; HttpOnly; SameSite=Lax`
    );
  };

  const clearSessionCookie = (res: express.Response): void => {
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax`
    );
  };

  const extractBearer = (req: express.Request): string | undefined => {
    const authHeader = req.header('authorization') || '';
    if (authHeader.startsWith('Bearer ')) return authHeader.slice(7).trim();
    return readSessionCookie(req);
  };

  type AuthRequest = express.Request & {
    authUser?: string;
    authRole?: OperatorRole;
    authDisplayName?: string;
  };

  const requireAuth: express.RequestHandler = (req, res, next) => {
    const token = extractBearer(req);
    const payload = verifySessionToken(token);
    if (!payload) {
      clearSessionCookie(res);
      res.status(401).json({ error: 'Authentification requise pour accéder à la console.' });
      return;
    }
    const authReq = req as AuthRequest;
    authReq.authUser = payload.sub;
    authReq.authRole = payload.role;
    authReq.authDisplayName = payload.displayName;
    next();
  };

  const requireSecOpsLead: express.RequestHandler = (req, res, next) => {
    const authReq = req as AuthRequest;
    if (authReq.authRole !== 'secops-lead') {
      res.status(403).json({
        error: 'Action réservée au Responsable Sécurité & Déploiement.',
      });
      return;
    }
    next();
  };

  app.get('/api/auth/session', async (req, res) => {
    try {
      const status = await getAuthStatus();
      const payload = verifySessionToken(extractBearer(req));
      if (!payload) clearSessionCookie(res);
      res.json({
        authenticated: Boolean(payload),
        initialized: status.initialized,
        envManaged: status.envManaged,
        username: payload ? payload.sub : undefined,
        role: payload ? payload.role : undefined,
        displayName: payload ? payload.displayName : undefined,
        usernameHint: status.usernameHint,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur session' });
    }
  });

  app.post('/api/auth/setup', async (req, res) => {
    try {
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'Identifiant et mot de passe requis.' });
        return;
      }
      const session = await setupInitialOperator(username, password);
      setSessionCookie(res, session.token);
      res.status(201).json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Configuration impossible';
      const statusCode = msg.includes('déjà') ? 409 : 400;
      res.status(statusCode).json({ error: msg });
    }
  });

  app.post('/api/auth/login', async (req, res) => {
    try {
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'Identifiant et mot de passe requis.' });
        return;
      }
      const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
      const session = await authenticateOperator(username, password, clientKey);
      setSessionCookie(res, session.token);
      res.json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connexion refusée';
      const statusCode = msg.includes('Trop de tentatives') ? 429 : 401;
      res.status(statusCode).json({ error: msg });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    revokeSessionToken(extractBearer(req));
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // Team & Role Management (Responsable SecOps only)
  app.get('/api/auth/users', requireAuth, requireSecOpsLead, async (_req, res) => {
    try {
      const users = await listTeamUsers();
      res.json({ users });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur chargement équipe' });
    }
  });

  app.post('/api/auth/users', requireAuth, requireSecOpsLead, async (req, res) => {
    try {
      const { username, displayName, password, role } = req.body || {};
      const user = await createTeamUser({
        username: String(username || ''),
        displayName: typeof displayName === 'string' ? displayName : undefined,
        password: String(password || ''),
        role: role === 'secops-lead' ? 'secops-lead' : 'backend-dev',
      });
      res.status(201).json({ user });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Création compte impossible' });
    }
  });

  app.patch('/api/auth/users/:id', requireAuth, requireSecOpsLead, async (req, res) => {
    try {
      const actor = (req as AuthRequest).authUser || '';
      const { displayName, role, active, password } = req.body || {};
      const user = await updateTeamUser(
        req.params.id,
        {
          displayName: typeof displayName === 'string' ? displayName : undefined,
          role: role === 'secops-lead' || role === 'backend-dev' ? role : undefined,
          active: typeof active === 'boolean' ? active : undefined,
          password: typeof password === 'string' ? password : undefined,
        },
        actor
      );
      res.json({ user });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Mise à jour impossible' });
    }
  });

  app.delete('/api/auth/users/:id', requireAuth, requireSecOpsLead, async (req, res) => {
    try {
      const actor = (req as AuthRequest).authUser || '';
      await deleteTeamUser(req.params.id, actor);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression impossible' });
    }
  });

  app.use(
    [
      '/api/repos',
      '/api/logs',
      '/api/docker',
      '/api/platforms',
      '/api/security',
      '/api/infra',
      '/api/backups',
      '/api/sla',
      '/api/deploy',
      '/api/vault',
      '/api/nodes',
      '/api/storage',
      '/api/db-studio',
      '/api/observability',
      '/api/docs',
      '/api/cicd',
    ],
    requireAuth
  );

  // SecOps-only governance domains (blocked for backend-dev)
  app.use(['/api/platforms', '/api/security', '/api/infra', '/api/sla', '/api/storage'], requireSecOpsLead);

  app.get('/api/repos', async (_req, res) => {
    try {
      const repos = await listReposWithStatus();
      res.json({ repos });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur serveur' });
    }
  });

  app.post('/api/repos', async (req, res) => {
    try {
      const repo = await addRepo(req.body || {});
      res.status(201).json({ repo });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Impossible d’ajouter le dépôt' });
    }
  });

  app.get('/api/repos/github-status', async (_req, res) => {
    try {
      const status = await getGithubConfigStatus();
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur statut GitHub' });
    }
  });

  app.post('/api/repos/:id/link-github', async (req, res) => {
    try {
      const result = await linkRepoToGithub(req.params.id, req.body || {});
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Publication GitHub impossible' });
    }
  });

  app.delete('/api/repos/:id', async (req, res) => {
    try {
      await removeRepo(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur de suppression' });
    }
  });

  app.get('/api/repos/:id/status', async (req, res) => {
    try {
      const detail = await getRepoStatus(req.params.id);
      res.json(detail);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Dépôt introuvable' });
    }
  });

  app.get('/api/repos/:id/diff', async (req, res) => {
    try {
      const file = typeof req.query.file === 'string' ? req.query.file : undefined;
      const diff = await getRepoDiff(req.params.id, file);
      res.json({ diff });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur diff' });
    }
  });

  app.get('/api/repos/:id/files', async (req, res) => {
    try {
      const files = await listRepoFiles(req.params.id);
      res.json({ files });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur lecture fichiers' });
    }
  });

  app.get('/api/repos/:id/file', async (req, res) => {
    try {
      const filePath = typeof req.query.path === 'string' ? req.query.path : '';
      const content = await readRepoFile(req.params.id, filePath);
      res.json({ path: filePath, content });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Fichier introuvable' });
    }
  });

  app.post('/api/repos/:id/files', async (req, res) => {
    try {
      const { path: filePath, content } = req.body || {};
      if (typeof filePath !== 'string' || typeof content !== 'string') {
        res.status(400).json({ error: 'Chemin et contenu requis.' });
        return;
      }
      const status = await writeRepoFile(req.params.id, filePath, content);
      res.json({ status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur écriture fichier' });
    }
  });

  app.post('/api/repos/:id/fetch', async (req, res) => {
    try {
      const status = await fetchRepo(req.params.id);
      res.json({ status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur git fetch' });
    }
  });

  app.post('/api/repos/:id/pull', async (req, res) => {
    try {
      await runPreDeployBackupsForRepo(req.params.id);
      const result = await pullFromGithub(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur git pull' });
    }
  });

  app.post('/api/repos/:id/push', async (req, res) => {
    try {
      const commitMessage = typeof req.body?.commitMessage === 'string' ? req.body.commitMessage : '';
      const result = await pushToGithub(req.params.id, commitMessage);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur git push' });
    }
  });

  app.post('/api/repos/:id/sync', async (req, res) => {
    try {
      await runPreDeployBackupsForRepo(req.params.id);
      const commitMessage = typeof req.body?.commitMessage === 'string' ? req.body.commitMessage : '';
      const result = await bidirectionalSync(req.params.id, commitMessage);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur synchronisation' });
    }
  });

  app.post('/api/repos/:id/conflicts/resolve', async (req, res) => {
    try {
      const { filePath, resolution } = req.body || {};
      if (typeof filePath !== 'string' || (resolution !== 'ours' && resolution !== 'theirs')) {
        res.status(400).json({ error: 'Paramètres de résolution invalides.' });
        return;
      }
      const status = await resolveConflict(req.params.id, filePath, resolution);
      res.json({ status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur résolution conflit' });
    }
  });

  app.post('/api/repos/:id/rollback', async (req, res) => {
    try {
      const { tagName } = req.body || {};
      if (typeof tagName !== 'string') {
        res.status(400).json({ error: 'Tag de snapshot requis.' });
        return;
      }
      const status = await rollbackToSnapshot(req.params.id, tagName);
      res.json({ status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur rollback' });
    }
  });

  app.patch('/api/repos/:id/policy', async (req, res) => {
    try {
      const status = await updateRepoPolicy(req.params.id, req.body || {});
      res.json({ status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur mise à jour stratégie' });
    }
  });

  app.post('/api/repos/:id/simulate-github-commit', async (req, res) => {
    try {
      const { fileName, content, commitMessage } = req.body || {};
      const status = await simulateGithubRemoteCommit(
        req.params.id,
        typeof fileName === 'string' ? fileName : 'README.md',
        typeof content === 'string' ? content : '',
        typeof commitMessage === 'string' ? commitMessage : 'feat(github): mise à jour distante'
      );
      res.json({ status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur simulation distante' });
    }
  });

  app.get('/api/logs', (_req, res) => {
    res.json({ logs: getSyncLogs() });
  });

  app.get('/api/docker/overview', async (_req, res) => {
    try {
      const overview = await getDockerOverview();
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur inspection Docker' });
    }
  });

  app.post('/api/docker/containers/:id/:action', async (req, res) => {
    const action = req.params.action;
    if (action !== 'restart' && action !== 'start' && action !== 'stop') {
      res.status(400).json({ error: 'Action conteneur invalide.' });
      return;
    }
    try {
      const result = await controlContainer(req.params.id, action);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur contrôle conteneur' });
    }
  });

  app.get('/api/docker/containers/:id/logs', async (req, res) => {
    try {
      const logs = await getContainerLogs(req.params.id);
      res.json({ logs });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Impossible de lire les logs' });
    }
  });

  app.get('/api/docker/logs', (_req, res) => {
    res.json({ logs: getDockerActionLogs() });
  });

  // Docker Studio: Container Create/Edit/Remove, Compose YAML, Images & Multi-Arch Buildx
  app.post('/api/docker/containers', async (req, res) => {
    try {
      const result = await upsertContainer(req.body || {});
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Création/modification impossible' });
    }
  });

  app.delete('/api/docker/containers/:id', async (req, res) => {
    try {
      const repoId = typeof req.query.repoId === 'string' ? req.query.repoId : undefined;
      const result = await removeContainer(req.params.id, repoId);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression conteneur impossible' });
    }
  });

  app.get('/api/docker/compose/:repoId', async (req, res) => {
    try {
      const data = await getWorkspaceCompose(req.params.repoId);
      res.json(data);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lecture Compose impossible' });
    }
  });

  app.put('/api/docker/compose/:repoId', async (req, res) => {
    try {
      const result = await saveWorkspaceCompose(req.params.repoId, String(req.body?.yaml || ''));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Enregistrement Compose impossible' });
    }
  });

  app.get('/api/docker/images', async (_req, res) => {
    try {
      const images = await listDockerImages();
      res.json({ images });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur chargement images' });
    }
  });

  app.post('/api/docker/images/build', async (req, res) => {
    try {
      const result = await buildDockerImage(req.body || {});
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Build image échoué' });
    }
  });

  app.delete('/api/docker/images/:id', async (req, res) => {
    try {
      await removeDockerImage(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression image impossible' });
    }
  });

  app.get('/api/docker/dockerfile/:repoId', async (req, res) => {
    try {
      const data = await getWorkspaceDockerfile(req.params.repoId);
      res.json(data);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lecture Dockerfile impossible' });
    }
  });

  app.get('/api/docker/dockerfile-preset/:stack', (req, res) => {
    res.json({ dockerfile: getDockerfilePreset(req.params.stack) });
  });

  // Database Migrations (Prisma, TypeORM, Alembic, Artisan, Flyway), Seeds & SQL/Redis Console
  app.get('/api/db-studio/:repoId', async (req, res) => {
    try {
      const fw = typeof req.query.framework === 'string' ? (req.query.framework as MigrationFramework) : undefined;
      const overview = await getWorkspaceDbOverview(req.params.repoId, fw);
      res.json(overview);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur inspection DB' });
    }
  });

  app.post('/api/db-studio/:repoId/migrations', async (req, res) => {
    try {
      const fw = String(req.body?.framework || 'prisma') as MigrationFramework;
      const action = String(req.body?.action || 'status') as MigrationAction;
      if (!['prisma', 'typeorm', 'alembic', 'artisan', 'flyway'].includes(fw)) {
        res.status(400).json({ error: 'Framework de migration invalide.' });
        return;
      }
      if (!['status', 'migrate', 'rollback', 'seed', 'init'].includes(action)) {
        res.status(400).json({ error: 'Action de migration invalide.' });
        return;
      }
      const result = await runMigrationAction({ repoId: req.params.repoId, framework: fw, action });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Exécution migration échouée' });
    }
  });

  app.put('/api/db-studio/:repoId/seeds', async (req, res) => {
    try {
      const { fileName, content } = req.body || {};
      const seeds = await saveWorkspaceSeed(
        req.params.repoId,
        String(fileName || ''),
        String(content || '')
      );
      res.json({ seedFiles: seeds });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Sauvegarde seed échouée' });
    }
  });

  app.delete('/api/db-studio/:repoId/seeds/:fileName', async (req, res) => {
    try {
      const seeds = await deleteWorkspaceSeed(req.params.repoId, req.params.fileName);
      res.json({ seedFiles: seeds });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression seed échouée' });
    }
  });

  app.post('/api/db-studio/:repoId/seeds/:fileName/run', async (req, res) => {
    try {
      const result = await runSeedFile({
        repoId: req.params.repoId,
        fileName: req.params.fileName,
        engine: req.body?.engine,
        host: req.body?.host,
        port: req.body?.port,
        database: req.body?.database,
        username: req.body?.username,
        password: req.body?.password,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Exécution seed échouée' });
    }
  });

  app.post('/api/db-studio/console', async (req, res) => {
    try {
      const engine = req.body?.engine;
      if (engine !== 'postgres' && engine !== 'mysql' && engine !== 'redis') {
        res.status(400).json({ error: 'Moteur SQL/Redis invalide.' });
        return;
      }
      const result = await executeDbConsoleQuery({
        engine,
        host: req.body?.host,
        port: req.body?.port,
        database: req.body?.database,
        username: req.body?.username,
        password: req.body?.password,
        query: String(req.body?.query || ''),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur console DB' });
    }
  });

  // Backend Observability: Container Metrics, Exec Terminal, Live SSE Logs, OpenAPI & API Tester
  app.get('/api/observability/metrics', async (_req, res) => {
    try {
      const metrics = await getContainerMetrics();
      res.json(metrics);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur métriques' });
    }
  });

  app.post('/api/observability/containers/:id/exec', async (req, res) => {
    try {
      const result = await execInContainer(req.params.id, String(req.body?.command || ''));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur terminal conteneur' });
    }
  });

  app.get('/api/observability/containers/:id/logs/stream', async (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let stopStream: (() => void) | null = null;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      stopStream?.();
      res.end();
    };

    req.on('close', cleanup);

    try {
      stopStream = await startContainerLogStream(req.params.id, (line) => {
        if (!closed) {
          res.write(`data: ${JSON.stringify({ line })}\n\n`);
        }
      });
    } catch (err) {
      res.write(
        `data: ${JSON.stringify({
          line: `[Erreur flux logs] ${err instanceof Error ? err.message : 'indisponible'}`,
        })}\n\n`
      );
      cleanup();
    }
  });

  app.get('/api/observability/openapi/:repoId', async (req, res) => {
    try {
      const spec = await inspectOpenApiSpec(req.params.repoId);
      res.json(spec);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur lecture OpenAPI' });
    }
  });

  app.post('/api/observability/openapi/:repoId/scaffold', async (req, res) => {
    try {
      const spec = await scaffoldOpenApiSpec(req.params.repoId);
      res.json(spec);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Génération OpenAPI échouée' });
    }
  });

  app.post('/api/observability/api-test', async (req, res) => {
    try {
      const result = await executeApiTest({
        url: String(req.body?.url || ''),
        method: req.body?.method,
        headers: req.body?.headers,
        body: req.body?.body,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Requête API échouée' });
    }
  });

  app.get('/api/docs/platform.pdf', async (_req, res) => {
    try {
      const pdfBuf = await generatePlatformDocumentationPdf();
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="Documentation-Complete-SecOps-GitSync.pdf"'
      );
      res.send(pdfBuf);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Génération de la documentation PDF impossible',
      });
    }
  });

  app.get('/api/platforms', async (_req, res) => {
    try {
      const platforms = await listPlatforms();
      res.json({ platforms });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur chargement plateformes' });
    }
  });

  app.post('/api/platforms', async (req, res) => {
    try {
      const platform = await addPlatform(req.body || {});
      res.status(201).json({ platform });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur ajout plateforme' });
    }
  });

  app.post('/api/platforms/:id/probe', async (req, res) => {
    try {
      const platform = await probePlatform(req.params.id);
      res.json({ platform });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur sonde plateforme' });
    }
  });

  app.delete('/api/platforms/:id', async (req, res) => {
    try {
      await removePlatform(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur suppression plateforme' });
    }
  });

  app.get('/api/security/audit', async (_req, res) => {
    try {
      const audit = await runSecurityAudit();
      res.json(audit);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur audit sécurité' });
    }
  });

  app.post('/api/security/remediate', async (req, res) => {
    try {
      const { targetId, action } = req.body || {};
      if (
        typeof targetId !== 'string' ||
        (action !== 'harden-gitignore' &&
          action !== 'add-security-policy' &&
          action !== 'isolate-compose-db')
      ) {
        res.status(400).json({ error: 'Paramètres de remédiation invalides.' });
        return;
      }
      const result = await applySecurityRemediation(targetId, action);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur remédiation' });
    }
  });

  // Reverse Proxy (Nginx/Traefik), Let's Encrypt Certbot & Firewall (UFW)
  app.get('/api/infra/overview', async (_req, res) => {
    try {
      const overview = await getInfraOverview();
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur inspection réseau/proxy' });
    }
  });

  app.post('/api/infra/proxy/routes', async (req, res) => {
    try {
      const route = await addProxyRoute(req.body || {});
      res.status(201).json({ route });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Impossible d’ajouter la route proxy' });
    }
  });

  app.delete('/api/infra/proxy/routes/:id', async (req, res) => {
    try {
      await removeProxyRoute(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression impossible' });
    }
  });

  app.post('/api/infra/proxy/test', async (_req, res) => {
    try {
      const result = await testProxyConfiguration();
      res.json({ result });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Test configuration échoué' });
    }
  });

  app.post('/api/infra/certbot/renew-check', async (_req, res) => {
    try {
      const certbotStatus = await runCertbotRenewCheck();
      res.json({ certbotStatus });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Vérification Certbot échouée' });
    }
  });

  app.post('/api/infra/firewall/rules', async (req, res) => {
    try {
      const rules = await addFirewallRule(req.body || {});
      res.status(201).json({ rules });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Règle pare-feu invalide' });
    }
  });

  app.delete('/api/infra/firewall/rules/:id', async (req, res) => {
    try {
      const rules = await removeFirewallRule(req.params.id);
      res.json({ rules });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression règle impossible' });
    }
  });

  // Database & Docker Volume Backups
  app.get('/api/backups', async (_req, res) => {
    try {
      const overview = await getBackupsOverview();
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur chargement sauvegardes' });
    }
  });

  app.post('/api/backups/targets', async (req, res) => {
    try {
      const target = await addBackupTarget(req.body || {});
      res.status(201).json({ target });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ajout cible impossible' });
    }
  });

  app.patch('/api/backups/targets/:id', async (req, res) => {
    try {
      const target = await updateBackupTarget(req.params.id, req.body || {});
      res.json({ target });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Mise à jour impossible' });
    }
  });

  app.delete('/api/backups/targets/:id', async (req, res) => {
    try {
      await removeBackupTarget(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression impossible' });
    }
  });

  app.post('/api/backups/targets/:id/run', async (req, res) => {
    try {
      const record = await runBackupNow(req.params.id, 'manual');
      res.status(201).json({ record });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Sauvegarde échouée' });
    }
  });

  app.post('/api/backups/records/:id/restore', async (req, res) => {
    try {
      const result = await restoreBackup(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restauration échouée' });
    }
  });

  app.get('/api/backups/records/:id/download', async (req, res) => {
    try {
      const { filePath, fileName } = await getBackupArchiveDownload(req.params.id);
      const data = await fs.readFile(filePath);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '')}"`);
      res.send(data);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Archive introuvable' });
    }
  });

  app.delete('/api/backups/records/:id', async (req, res) => {
    try {
      await deleteBackupRecord(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression archive impossible' });
    }
  });

  // SLA Dashboard & Official Wilaya d'Alger Exports (PDF / CSV)
  const parsePeriod = (raw: unknown): SlaPeriod =>
    raw === '24h' || raw === '30d' ? raw : '7d';

  app.get('/api/sla/overview', async (req, res) => {
    try {
      const dashboard = await getSlaDashboard(parsePeriod(req.query.period));
      res.json(dashboard);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur calcul SLA' });
    }
  });

  app.post('/api/sla/probe-all', async (req, res) => {
    try {
      const dashboard = await probeAllPlatformsAndRecord(parsePeriod(req.body?.period || req.query.period));
      res.json(dashboard);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Campagne de sondes échouée' });
    }
  });

  app.get('/api/sla/export.csv', async (req, res) => {
    try {
      const period = req.query.period === '30d' ? '30d' : '7d';
      const csv = await generateOfficialCsvReport(period);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Rapport-SecOps-SLA-Wilaya-Alger-${period}.csv"`
      );
      res.send(csv);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Export CSV impossible' });
    }
  });

  app.get('/api/sla/export.pdf', async (req, res) => {
    try {
      const period = req.query.period === '30d' ? '30d' : '7d';
      const pdfBuf = await generateOfficialPdfReport(period);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Rapport-Officiel-SecOps-Wilaya-Alger-${period}.pdf"`
      );
      res.send(pdfBuf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Export PDF impossible' });
    }
  });

  // Multi-Platform PaaS Deployments, Blue/Green & Runtime Hardening
  app.get('/api/deploy/templates', (_req, res) => {
    res.json({ templates: listDeployTemplates() });
  });

  app.get('/api/deploy/next-port', async (req, res) => {
    try {
      const nodeId = typeof req.query.nodeId === 'string' ? req.query.nodeId : undefined;
      const preferredPort = Number(req.query.preferredPort || 3000) || 3000;
      const info = await suggestNextAppPort(nodeId, preferredPort);
      res.json(info);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur calcul port libre' });
    }
  });

  app.get('/api/deploy/deployments', async (_req, res) => {
    try {
      const deployments = await listDeployments();
      res.json({ deployments });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur chargement déploiements' });
    }
  });

  app.post('/api/deploy/provision', async (req, res) => {
    try {
      const deployment = await deployPlatform(req.body || {});
      res.status(201).json({ deployment });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Déploiement impossible' });
    }
  });

  app.post('/api/deploy/deployments/:id/blue-green', async (req, res) => {
    try {
      const result = await triggerBlueGreenDeploy(req.params.id, {
        simulateHealthFailure: Boolean(req.body?.simulateHealthFailure),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Bascule Blue/Green échouée' });
    }
  });

  app.post('/api/deploy/deployments/:id/rollback', async (req, res) => {
    try {
      const deployment = await rollbackBlueGreenDeploy(req.params.id);
      res.json({ deployment });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rollback impossible' });
    }
  });

  app.delete('/api/deploy/deployments/:id', async (req, res) => {
    try {
      await removeDeployment(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression impossible' });
    }
  });

  app.get('/api/deploy/hardening', async (_req, res) => {
    try {
      const items = await inspectRuntimeHardening();
      res.json({ items });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur audit conteneurs' });
    }
  });

  app.post('/api/deploy/hardening/:repoId/apply', async (req, res) => {
    try {
      const result = await applyRuntimeHardening(req.params.repoId);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Durcissement impossible' });
    }
  });

  // Encrypted .env Vault & Pre-push Secret Leak Scanner
  const parseVaultEnv = (raw: string): VaultEnvironment =>
    raw === 'staging' ? 'staging' : 'production';

  app.get('/api/vault/:repoId/:env', async (req, res) => {
    try {
      const entries = await listVaultEntries(req.params.repoId, parseVaultEnv(req.params.env));
      res.json({ entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Erreur lecture coffre' });
    }
  });

  app.put('/api/vault/:repoId/:env', async (req, res) => {
    try {
      const { key, value } = req.body || {};
      if (typeof key !== 'string' || typeof value !== 'string') {
        res.status(400).json({ error: 'Clé et valeur requises.' });
        return;
      }
      const entries = await setVaultEntry(
        req.params.repoId,
        parseVaultEnv(req.params.env),
        key,
        value
      );
      res.json({ entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Enregistrement refusé' });
    }
  });

  app.delete('/api/vault/:repoId/:env/:key', async (req, res) => {
    try {
      const entries = await deleteVaultEntry(
        req.params.repoId,
        parseVaultEnv(req.params.env),
        req.params.key
      );
      res.json({ entries });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression impossible' });
    }
  });

  app.post('/api/vault/:repoId/:env/:key/reveal', async (req, res) => {
    try {
      const revealed = await revealVaultEntry(
        req.params.repoId,
        parseVaultEnv(req.params.env),
        req.params.key
      );
      res.json(revealed);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Variable introuvable' });
    }
  });

  app.post('/api/vault/:repoId/:env/materialize', async (req, res) => {
    try {
      const result = await materializeRuntimeEnvFile(
        req.params.repoId,
        parseVaultEnv(req.params.env)
      );
      res.json({
        ok: true,
        count: result.count,
        message: `${result.count} variable(s) injectée(s) pour le démarrage conteneur.`,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Génération .env échouée' });
    }
  });

  app.post('/api/vault/:repoId/scan-leaks', async (req, res) => {
    try {
      const scan = await scanRepoForLeakedSecrets(req.params.repoId);
      res.json(scan);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Scan impossible' });
    }
  });

  // Multi-Server Linux Nodes (Read allowed for deploy targets; mutations restricted to SecOps Lead)
  app.get('/api/nodes', async (_req, res) => {
    try {
      const nodes = await listServerNodes();
      res.json({ nodes });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur chargement nœuds' });
    }
  });

  app.post('/api/nodes', requireSecOpsLead, async (req, res) => {
    try {
      const node = await addServerNode(req.body || {});
      res.status(201).json({ node });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Ajout serveur impossible' });
    }
  });

  app.post('/api/nodes/:id/test', requireSecOpsLead, async (req, res) => {
    try {
      const node = await testServerNode(req.params.id);
      res.json({ node });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Test SSH échoué' });
    }
  });

  app.post('/api/nodes/:id/regenerate-key', requireSecOpsLead, async (req, res) => {
    try {
      const node = await regenerateServerNodeKey(req.params.id);
      res.json({ node });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rotation de clé impossible' });
    }
  });

  app.post('/api/nodes/:id/exec-check', requireSecOpsLead, async (req, res) => {
    try {
      const commandKey = String(req.body?.commandKey || '') as NodeDiagnosticCommand;
      if (
        !['system-info', 'docker-ps', 'nginx-test', 'disk-space', 'listening-ports'].includes(
          commandKey
        )
      ) {
        res.status(400).json({ error: 'Commande de diagnostic non autorisée.' });
        return;
      }
      const result = await execNodeDiagnostic(req.params.id, commandKey);
      res.json({ result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Diagnostic SSH échoué' });
    }
  });

  app.delete('/api/nodes/:id', requireSecOpsLead, async (req, res) => {
    try {
      await removeServerNode(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression impossible' });
    }
  });

  // CI/CD Pipelines (.github/workflows/ci-cd.yml), GitHub Actions Runs & PR Previews
  app.get('/api/cicd/previews', async (req, res) => {
    try {
      const repoId = typeof req.query.repoId === 'string' ? req.query.repoId : undefined;
      const previews = await listPreviewEnvironments(repoId);
      res.json({ previews });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur chargement previews' });
    }
  });

  app.post('/api/cicd/previews', async (req, res) => {
    try {
      const preview = await deployPreviewEnvironment({
        repoId: String(req.body?.repoId || ''),
        prNumber: Number(req.body?.prNumber || 0),
        branch: typeof req.body?.branch === 'string' ? req.body.branch : undefined,
        commitSha: typeof req.body?.commitSha === 'string' ? req.body.commitSha : undefined,
        nodeId: typeof req.body?.nodeId === 'string' ? req.body.nodeId : undefined,
        domainBase: typeof req.body?.domainBase === 'string' ? req.body.domainBase : undefined,
        proxyEngine:
          req.body?.proxyEngine === 'traefik' || req.body?.proxyEngine === 'nginx'
            ? req.body.proxyEngine
            : undefined,
      });
      res.status(201).json({ preview });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Déploiement preview échoué' });
    }
  });

  app.post('/api/cicd/previews/:id/probe', async (req, res) => {
    try {
      const preview = await probePreviewEnvironment(req.params.id);
      res.json({ preview });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Sonde preview impossible' });
    }
  });

  app.delete('/api/cicd/previews/:id', async (req, res) => {
    try {
      const result = await destroyPreviewEnvironment(req.params.id);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Suppression preview impossible' });
    }
  });

  app.get('/api/cicd/:repoId/workflow', async (req, res) => {
    try {
      const state = await getRepoWorkflowState(req.params.repoId);
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lecture workflow impossible' });
    }
  });

  app.post('/api/cicd/:repoId/workflow/generate', async (req, res) => {
    try {
      const result = await generateWorkflowForRepo({
        repoId: req.params.repoId,
        templateId: typeof req.body?.templateId === 'string' ? req.body.templateId : undefined,
        domain: typeof req.body?.domain === 'string' ? req.body.domain : undefined,
        port: req.body?.port ? Number(req.body.port) : undefined,
        healthPath: typeof req.body?.healthPath === 'string' ? req.body.healthPath : undefined,
        branch: typeof req.body?.branch === 'string' ? req.body.branch : undefined,
        commitAndPush: Boolean(req.body?.commitAndPush),
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Génération workflow échouée' });
    }
  });

  app.get('/api/cicd/:repoId/actions/runs', async (req, res) => {
    try {
      const data = await listGithubWorkflowRuns(req.params.repoId);
      res.json(data);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Lecture GitHub Actions impossible' });
    }
  });

  app.post('/api/cicd/:repoId/actions/dispatch', async (req, res) => {
    try {
      const workflowFile =
        typeof req.body?.workflowFile === 'string' ? req.body.workflowFile : 'ci-cd.yml';
      const ref = typeof req.body?.ref === 'string' ? req.body.ref : undefined;
      const result = await dispatchGithubWorkflow(req.params.repoId, workflowFile, ref);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Déclenchement workflow échoué' });
    }
  });

  app.get('/api/storage/minio', async (_req, res) => {
    try {
      const overview = await getMinioOverview();
      res.json(overview);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur chargement MinIO' });
    }
  });

  app.put('/api/storage/minio', async (req, res) => {
    try {
      const config = await saveMinioConfig(req.body || {});
      res.json({ config });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Configuration MinIO invalide' });
    }
  });

  app.post('/api/storage/minio/test', async (_req, res) => {
    try {
      const config = await testMinioConnection();
      res.json({ config });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Test MinIO échoué' });
    }
  });

  app.post('/api/storage/minio/sync', async (_req, res) => {
    try {
      const result = await syncBackupsToMinio();
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Synchronisation MinIO échouée' });
    }
  });

  app.post('/api/webhook/github', async (req, res) => {
    const secret = process.env.GITHUB_WEBHOOK_SECRET;
    if (secret) {
      const sig = req.header('x-hub-signature-256') || '';
      const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody || Buffer.from('');
      const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
      const sigBuf = Buffer.from(sig);
      const expBuf = Buffer.from(expected);
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        res.status(401).json({ error: 'Signature webhook invalide.' });
        return;
      }
    }

    const githubEvent = (req.header('x-github-event') || 'push').toLowerCase();
    const repoFullName = String(req.body?.repository?.full_name || '');
    if (!repoFullName) {
      res.status(400).json({ error: 'Payload GitHub repository.full_name manquant.' });
      return;
    }

    const webhookStartedAt = Date.now();
    try {
      if (githubEvent === 'pull_request') {
        const action = String(req.body?.action || '');
        const prNumber = Number(req.body?.number || req.body?.pull_request?.number || 0);
        const headRef = String(req.body?.pull_request?.head?.ref || '');
        const headSha = String(req.body?.pull_request?.head?.sha || '');

        if (!Number.isInteger(prNumber) || prNumber < 1) {
          res.status(400).json({ error: 'Numéro Pull Request invalide dans payload GitHub.' });
          return;
        }

        const matchedRepos = await findReposByGithubFullName(repoFullName);
        if (matchedRepos.length === 0) {
          res.json({ ok: true, event: 'pull_request', action, matched: 0, message: `Aucun dépôt suivi pour ${repoFullName}` });
          return;
        }

        if (action === 'closed') {
          let removedTotal = 0;
          for (const repo of matchedRepos) {
            const removed = await destroyPreviewsForClosedPr(repo.id, prNumber);
            removedTotal += removed;
            await recordExternalSyncLog({
              repoId: repo.id,
              repoName: repo.name,
              direction: 'webhook',
              status: 'success',
              summary: `Webhook PR #${prNumber} fermée — nettoyage preview`,
              details: `${removed} environnement(s) de preview détruit(s) pour PR #${prNumber}.`,
              durationMs: Date.now() - webhookStartedAt,
            });
          }
          res.json({ ok: true, event: 'pull_request', action, prNumber, removedPreviews: removedTotal });
          return;
        }

        if (['opened', 'synchronize', 'reopened'].includes(action)) {
          const deployed = [];
          for (const repo of matchedRepos) {
            const t0 = Date.now();
            const preview = await deployPreviewEnvironment({
              repoId: repo.id,
              prNumber,
              branch: headRef || undefined,
              commitSha: headSha || undefined,
            });
            deployed.push({ id: preview.id, previewUrl: preview.previewUrl, status: preview.status });
            await recordExternalSyncLog({
              repoId: repo.id,
              repoName: repo.name,
              direction: 'webhook',
              status: preview.status === 'failed' ? 'error' : 'success',
              summary: `Webhook PR #${prNumber} (${action}) → ${preview.previewDomain}`,
              details: `Branche ${preview.branch} déployée en mode ${preview.executionMode} (${preview.status}).`,
              commitHash: headSha.slice(0, 7) || undefined,
              durationMs: Date.now() - t0,
            });
          }
          res.json({ ok: true, event: 'pull_request', action, prNumber, previews: deployed });
          return;
        }

        res.json({ ok: true, event: 'pull_request', action, prNumber, message: 'Action PR ignorée.' });
        return;
      }

      const branchRef = String(req.body?.ref || 'refs/heads/main');
      const result = await handleGithubWebhook(repoFullName, branchRef);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur webhook' });
    }
  });

  app.use('/api/{*splat}', (_req, res) => {
    res.status(404).json({ error: 'Route API introuvable.' });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`Git Sync Manager listening on http://${HOST}:${PORT}`);
  });

  // Optional local HTTPS (self-signed / LAN CA). Enabled when cert files are present.
  const httpsPort = Number(process.env.HTTPS_PORT) || 8443;
  const tlsKey = process.env.TLS_KEY_PATH || '';
  const tlsCert = process.env.TLS_CERT_PATH || '';
  const tlsCa = process.env.TLS_CA_PATH || '';
  if (tlsKey && tlsCert && fsSync.existsSync(tlsKey) && fsSync.existsSync(tlsCert)) {
    const tlsOptions: https.ServerOptions = {
      key: fsSync.readFileSync(tlsKey),
      cert: fsSync.readFileSync(tlsCert),
    };
    if (tlsCa && fsSync.existsSync(tlsCa)) {
      // Send the local CA in the chain too; helps clients that do not build the path from a bare leaf.
      tlsOptions.ca = fsSync.readFileSync(tlsCa);
    }
    https
      .createServer(tlsOptions, app)
      .listen(httpsPort, HOST, () => {
        console.log(`Git Sync Manager listening on https://${HOST}:${httpsPort}`);
      });
  } else {
    console.log('HTTPS disabled: TLS_KEY_PATH / TLS_CERT_PATH not configured or files missing');
  }
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
