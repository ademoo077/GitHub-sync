import crypto from 'node:crypto';
import fsSync from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { initAuthSecurityState, normalizeOperatorRole } from './server/authService.ts';
import { startBackupScheduler } from './server/backupService.ts';
import { broadcastRealtimeEvent, handleRealtimeStream } from './server/realtimeHub.ts';
import {
  deployPreviewEnvironment,
  destroyPreviewsForClosedPr,
} from './server/cicdPreviewService.ts';
import {
  findReposByGithubFullName,
  handleGithubWebhook,
  initializeWorkspaces,
  recordExternalSyncLog,
} from './server/gitService.ts';
import { createAuthRouter } from './server/routes/authRoutes.ts';
import { createDeployRouter } from './server/routes/deployRoutes.ts';
import { createFeedbackRouter } from './server/routes/feedbackRoutes.ts';
import { createFrontendHubRouter } from './server/routes/frontendHubRoutes.ts';
import { createGitGithubRouter } from './server/routes/gitGithubRoutes.ts';
import { createInfraRouter } from './server/routes/infraRoutes.ts';
import {
  type AuthRequest,
  enforceCelluleLeadBoundary,
  enforceFrontendDevBoundary,
  requireAuth,
  requireSecOpsLead,
} from './server/routes/middleware.ts';
import { migrateReposToProjectsIfNeeded } from './server/projectService.ts';
import { createComponentRouter } from './server/routes/componentRoutes.ts';
import { createObservabilityRouter } from './server/routes/observabilityRoutes.ts';
import { createProjectRouter } from './server/routes/projectRoutes.ts';
import { startSlaProber } from './server/slaReportService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

export interface CreateAppOptions {
  attachFrontend?: boolean;
  startSchedulers?: boolean;
}

export async function createApp(options: CreateAppOptions = {}): Promise<express.Express> {
  const attachFrontend = options.attachFrontend !== false;
  const startSchedulers = options.startSchedulers !== false;

  await initializeWorkspaces();
  await migrateReposToProjectsIfNeeded();
  await initAuthSecurityState();
  if (startSchedulers) {
    startBackupScheduler();
    startSlaProber();
  }

  const app = express();
  app.set('trust proxy', 1);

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

  // Public GitHub Webhook (HMAC-SHA256 verified when GITHUB_WEBHOOK_SECRET is configured)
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
          res.json({
            ok: true,
            event: 'pull_request',
            action,
            matched: 0,
            message: `Aucun dépôt suivi pour ${repoFullName}`,
          });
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
      broadcastRealtimeEvent({
        type: 'repos:updated',
        actor: 'github-webhook',
        action: 'push',
        summary: `Push GitHub détecté sur ${repoFullName}`,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur webhook' });
    }
  });

  // Authentication & team management routes
  app.use(createAuthRouter());

  // Authenticated Server-Sent Events (SSE) stream for live multi-user sync & team presence
  app.get('/api/events', requireAuth, (req, res) => {
    const authReq = req as AuthRequest;
    handleRealtimeStream(req, res, {
      username: authReq.authUser || 'operator',
      displayName: authReq.authDisplayName || authReq.authUser || 'Opérateur',
      role: normalizeOperatorRole(authReq.authRole),
    });
  });

  // Protect all operational API namespaces
  app.use(
    [
      '/api/projects',
      '/api/components',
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
      '/api/secops',
      '/api/feedbacks',
      '/api/frontend-hub',
    ],
    requireAuth
  );

  // SecOps-only governance domains (blocked for backend-dev and frontend-dev)
  app.use(
    ['/api/platforms', '/api/security', '/api/infra', '/api/sla', '/api/storage'],
    requireSecOpsLead
  );

  // Least-privilege boundary for frontend-dev across shared operational namespaces
  app.use(
    [
      '/api/repos',
      '/api/components',
      '/api/deploy',
      '/api/docker',
      '/api/vault',
      '/api/db-studio',
      '/api/backups',
      '/api/nodes',
      '/api/secops',
      '/api/cicd',
      '/api/observability',
    ],
    enforceFrontendDevBoundary
  );

  // Strict read-only pilotage boundary for cellule-lead (allows submitting/deleting own feedback only)
  app.use(
    [
      '/api/projects',
      '/api/repos',
      '/api/components',
      '/api/deploy',
      '/api/docker',
      '/api/vault',
      '/api/db-studio',
      '/api/backups',
      '/api/nodes',
      '/api/secops',
      '/api/cicd',
      '/api/observability',
      '/api/frontend-hub',
      '/api/feedbacks',
    ],
    enforceCelluleLeadBoundary
  );

  // Modular API routers
  app.use(createProjectRouter());
  app.use(createComponentRouter());
  app.use(createGitGithubRouter());
  app.use(createDeployRouter());
  app.use(createInfraRouter());
  app.use(createObservabilityRouter());
  app.use(createFeedbackRouter());
  app.use(createFrontendHubRouter());

  app.use('/api/{*splat}', (req, res) => {
    res.status(404).json({ error: `Route API introuvable (${req.method} ${req.path}).` });
  });

  if (attachFrontend) {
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
  }

  return app;
}

async function startServer() {
  const app = await createApp({ attachFrontend: true, startSchedulers: true });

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

if (process.env.SECOPS_NO_LISTEN !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
