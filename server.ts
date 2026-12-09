import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  addRepo,
  bidirectionalSync,
  fetchRepo,
  getRepoDiff,
  getRepoStatus,
  getSyncLogs,
  handleGithubWebhook,
  initializeWorkspaces,
  listRepoFiles,
  listReposWithStatus,
  pullFromGithub,
  pushToGithub,
  readRepoFile,
  removeRepo,
  resolveConflict,
  rollbackToSnapshot,
  simulateGithubRemoteCommit,
  updateRepoPolicy,
  writeRepoFile,
} from './server/gitService.ts';
import {
  controlContainer,
  getContainerLogs,
  getDockerActionLogs,
  getDockerOverview,
} from './server/dockerService.ts';
import {
  addPlatform,
  applySecurityRemediation,
  listPlatforms,
  probePlatform,
  removePlatform,
  runSecurityAudit,
} from './server/securityService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

async function startServer() {
  await initializeWorkspaces();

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

    const repoFullName = String(req.body?.repository?.full_name || '');
    const branchRef = String(req.body?.ref || 'refs/heads/main');
    if (!repoFullName) {
      res.status(400).json({ error: 'Payload GitHub repository.full_name manquant.' });
      return;
    }

    try {
      const result = await handleGithubWebhook(repoFullName, branchRef);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Erreur webhook' });
    }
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
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
