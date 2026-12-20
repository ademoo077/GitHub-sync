import express from 'express';
import { runPreDeployBackupsForRepo } from '../backupService.ts';
import { removeProjectCompletely } from '../deployPlatformService.ts';
import {
  addRepo,
  bidirectionalSync,
  fetchRepo,
  getGithubConfigStatus,
  getRepoDiff,
  getRepoStatus,
  getSyncLogs,
  linkRepoToGithub,
  listRepoFiles,
  listReposWithStatus,
  pullFromGithub,
  pushToGithub,
  readRepoFile,
  removeDefaultGithubOrg,
  removeGithubAppConfiguration,
  removeGlobalGithubPat,
  resolveConflict,
  rollbackToSnapshot,
  saveDefaultGithubOrg,
  saveGithubAppConfiguration,
  saveGlobalGithubPat,
  simulateGithubRemoteCommit,
  updateRepoPolicy,
  verifyGithubConnection,
  writeRepoFile,
} from '../gitService.ts';
import { sanitizeSecretText } from '../githubClient.ts';
import { requireSecOpsLead, sendSafeError } from './middleware.ts';

export function createGitGithubRouter(): express.Router {
  const router = express.Router();

  router.get('/api/repos', async (_req, res) => {
    try {
      const repos = await listReposWithStatus();
      res.json({ repos });
    } catch (err) {
      sendSafeError(res, err, 'Erreur serveur', 500);
    }
  });

  router.post('/api/repos', async (req, res) => {
    try {
      const repo = await addRepo(req.body || {});
      res.status(201).json({ repo });
    } catch (err) {
      sendSafeError(res, err, 'Impossible d’ajouter le dépôt', 400);
    }
  });

  router.get('/api/repos/github-status', async (_req, res) => {
    try {
      const status = await getGithubConfigStatus();
      res.json(status);
    } catch (err) {
      sendSafeError(res, err, 'Erreur statut GitHub', 500);
    }
  });

  router.post('/api/repos/github-verify', async (req, res) => {
    try {
      const result = await verifyGithubConnection(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(400).json({
        valid: false,
        message: sanitizeSecretText(err instanceof Error ? err.message : 'Erreur vérification GitHub'),
      });
    }
  });

  router.put('/api/repos/github-app', requireSecOpsLead, async (req, res) => {
    try {
      const { appId, installationId, privateKeyPem, webhookSecret } = req.body || {};
      const report = await saveGithubAppConfiguration({
        appId: String(appId || ''),
        installationId: String(installationId || ''),
        privateKeyPem: String(privateKeyPem || ''),
        webhookSecret: typeof webhookSecret === 'string' ? webhookSecret : undefined,
      });
      res.json(report);
    } catch (err) {
      sendSafeError(res, err, 'Configuration GitHub App impossible', 400);
    }
  });

  router.delete('/api/repos/github-app', requireSecOpsLead, async (_req, res) => {
    try {
      await removeGithubAppConfiguration();
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression GitHub App impossible', 400);
    }
  });

  router.put('/api/repos/github-pat', requireSecOpsLead, async (req, res) => {
    try {
      const token = String(req.body?.token || '');
      const report = await saveGlobalGithubPat(token);
      res.json(report);
    } catch (err) {
      sendSafeError(res, err, 'Enregistrement PAT chiffré impossible', 400);
    }
  });

  router.delete('/api/repos/github-pat', requireSecOpsLead, async (_req, res) => {
    try {
      await removeGlobalGithubPat();
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression PAT impossible', 400);
    }
  });

  router.put('/api/repos/github-org', requireSecOpsLead, async (req, res) => {
    try {
      const org = String(req.body?.org || '');
      const result = await saveDefaultGithubOrg(org);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Enregistrement organisation impossible', 400);
    }
  });

  router.delete('/api/repos/github-org', requireSecOpsLead, async (_req, res) => {
    try {
      await removeDefaultGithubOrg();
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression organisation impossible', 400);
    }
  });

  router.post('/api/repos/:id/link-github', async (req, res) => {
    try {
      const result = await linkRepoToGithub(req.params.id, req.body || {});
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Publication GitHub impossible', 400);
    }
  });

  router.delete('/api/repos/:id', async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await removeProjectCompletely(req.params.id, {
        purgeDeployments: body.purgeDeployments !== false,
        stopContainers: body.stopContainers !== false,
        purgeBackupsAndVault: body.purgeBackupsAndVault !== false && body.purgeVault !== false,
        deleteGithubRemote: Boolean(body.deleteGithubRemote),
        githubToken: typeof body.githubToken === 'string' ? body.githubToken : undefined,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      sendSafeError(res, err, 'Erreur de suppression', 400);
    }
  });

  router.get('/api/repos/:id/status', async (req, res) => {
    try {
      const detail = await getRepoStatus(req.params.id);
      res.json(detail);
    } catch (err) {
      sendSafeError(res, err, 'Dépôt introuvable', 404);
    }
  });

  router.get('/api/repos/:id/diff', async (req, res) => {
    try {
      const file = typeof req.query.file === 'string' ? req.query.file : undefined;
      const diff = await getRepoDiff(req.params.id, file);
      res.json({ diff });
    } catch (err) {
      sendSafeError(res, err, 'Erreur diff', 400);
    }
  });

  router.get('/api/repos/:id/files', async (req, res) => {
    try {
      const files = await listRepoFiles(req.params.id);
      res.json({ files });
    } catch (err) {
      sendSafeError(res, err, 'Erreur lecture fichiers', 400);
    }
  });

  router.get('/api/repos/:id/file', async (req, res) => {
    try {
      const filePath = typeof req.query.path === 'string' ? req.query.path : '';
      const content = await readRepoFile(req.params.id, filePath);
      res.json({ path: filePath, content });
    } catch (err) {
      sendSafeError(res, err, 'Fichier introuvable', 400);
    }
  });

  router.post('/api/repos/:id/files', async (req, res) => {
    try {
      const { path: filePath, content } = req.body || {};
      if (typeof filePath !== 'string' || typeof content !== 'string') {
        res.status(400).json({ error: 'Chemin et contenu requis.' });
        return;
      }
      const status = await writeRepoFile(req.params.id, filePath, content);
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur écriture fichier', 400);
    }
  });

  router.post('/api/repos/:id/fetch', async (req, res) => {
    try {
      const status = await fetchRepo(req.params.id);
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur git fetch', 400);
    }
  });

  router.post('/api/repos/:id/pull', async (req, res) => {
    try {
      await runPreDeployBackupsForRepo(req.params.id);
      const result = await pullFromGithub(req.params.id);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Erreur git pull', 400);
    }
  });

  router.post('/api/repos/:id/push', async (req, res) => {
    try {
      const commitMessage = typeof req.body?.commitMessage === 'string' ? req.body.commitMessage : '';
      const result = await pushToGithub(req.params.id, commitMessage);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Erreur git push', 400);
    }
  });

  router.post('/api/repos/:id/sync', async (req, res) => {
    try {
      await runPreDeployBackupsForRepo(req.params.id);
      const commitMessage = typeof req.body?.commitMessage === 'string' ? req.body.commitMessage : '';
      const result = await bidirectionalSync(req.params.id, commitMessage);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Erreur synchronisation', 400);
    }
  });

  router.post('/api/repos/:id/conflicts/resolve', async (req, res) => {
    try {
      const { filePath, resolution } = req.body || {};
      if (typeof filePath !== 'string' || (resolution !== 'ours' && resolution !== 'theirs')) {
        res.status(400).json({ error: 'Paramètres de résolution invalides.' });
        return;
      }
      const status = await resolveConflict(req.params.id, filePath, resolution);
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur résolution conflit', 400);
    }
  });

  router.post('/api/repos/:id/rollback', async (req, res) => {
    try {
      const { tagName } = req.body || {};
      if (typeof tagName !== 'string') {
        res.status(400).json({ error: 'Tag de snapshot requis.' });
        return;
      }
      const status = await rollbackToSnapshot(req.params.id, tagName);
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur rollback', 400);
    }
  });

  router.patch('/api/repos/:id/policy', async (req, res) => {
    try {
      const status = await updateRepoPolicy(req.params.id, req.body || {});
      res.json({ status });
    } catch (err) {
      sendSafeError(res, err, 'Erreur mise à jour stratégie', 400);
    }
  });

  router.post('/api/repos/:id/simulate-github-commit', async (req, res) => {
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
      sendSafeError(res, err, 'Erreur simulation distante', 400);
    }
  });

  router.get('/api/logs', (_req, res) => {
    res.json({ logs: getSyncLogs() });
  });

  return router;
}
