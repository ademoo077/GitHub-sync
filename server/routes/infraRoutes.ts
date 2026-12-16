import fs from 'node:fs/promises';
import express from 'express';
import {
  addBackupTarget,
  deleteBackupRecord,
  getBackupArchiveDownload,
  getBackupsOverview,
  removeBackupTarget,
  restoreBackup,
  runBackupNow,
  updateBackupTarget,
} from '../backupService.ts';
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
} from '../dockerService.ts';
import {
  addFirewallRule,
  addProxyRoute,
  getInfraOverview,
  removeFirewallRule,
  removeProxyRoute,
  runCertbotRenewCheck,
  testProxyConfiguration,
} from '../infraNetworkService.ts';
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
} from '../nodesAndStorageService.ts';
import {
  addPlatform,
  applySecurityRemediation,
  listPlatforms,
  probePlatform,
  removePlatform,
  runSecurityAudit,
} from '../securityService.ts';
import {
  generateOfficialCsvReport,
  generateOfficialPdfReport,
  getSlaDashboard,
  probeAllPlatformsAndRecord,
  type SlaPeriod,
} from '../slaReportService.ts';
import { requireSecOpsLead, sendSafeError } from './middleware.ts';

export function createInfraRouter(): express.Router {
  const router = express.Router();

  // Docker engine & compose
  router.get('/api/docker/overview', async (_req, res) => {
    try {
      const overview = await getDockerOverview();
      res.json(overview);
    } catch (err) {
      sendSafeError(res, err, 'Erreur inspection Docker', 500);
    }
  });

  router.post('/api/docker/containers/:id/:action', async (req, res) => {
    const action = req.params.action;
    if (action !== 'restart' && action !== 'start' && action !== 'stop') {
      res.status(400).json({ error: 'Action conteneur invalide.' });
      return;
    }
    try {
      const result = await controlContainer(req.params.id, action);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Erreur contrôle conteneur', 400);
    }
  });

  router.get('/api/docker/containers/:id/logs', async (req, res) => {
    try {
      const logs = await getContainerLogs(req.params.id);
      res.json({ logs });
    } catch (err) {
      sendSafeError(res, err, 'Impossible de lire les logs', 400);
    }
  });

  router.get('/api/docker/logs', (_req, res) => {
    res.json({ logs: getDockerActionLogs() });
  });

  router.post('/api/docker/containers', async (req, res) => {
    try {
      const result = await upsertContainer(req.body || {});
      res.status(201).json(result);
    } catch (err) {
      sendSafeError(res, err, 'Création/modification impossible', 400);
    }
  });

  router.delete('/api/docker/containers/:id', async (req, res) => {
    try {
      const repoId = typeof req.query.repoId === 'string' ? req.query.repoId : undefined;
      const result = await removeContainer(req.params.id, repoId);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Suppression conteneur impossible', 400);
    }
  });

  router.get('/api/docker/compose/:repoId', async (req, res) => {
    try {
      const data = await getWorkspaceCompose(req.params.repoId);
      res.json(data);
    } catch (err) {
      sendSafeError(res, err, 'Lecture Compose impossible', 400);
    }
  });

  router.put('/api/docker/compose/:repoId', async (req, res) => {
    try {
      const result = await saveWorkspaceCompose(req.params.repoId, String(req.body?.yaml || ''));
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Enregistrement Compose impossible', 400);
    }
  });

  router.get('/api/docker/images', async (_req, res) => {
    try {
      const images = await listDockerImages();
      res.json({ images });
    } catch (err) {
      sendSafeError(res, err, 'Erreur chargement images', 500);
    }
  });

  router.post('/api/docker/images/build', async (req, res) => {
    try {
      const result = await buildDockerImage(req.body || {});
      res.status(201).json(result);
    } catch (err) {
      sendSafeError(res, err, 'Build image échoué', 400);
    }
  });

  router.delete('/api/docker/images/:id', async (req, res) => {
    try {
      await removeDockerImage(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression image impossible', 400);
    }
  });

  router.get('/api/docker/dockerfile/:repoId', async (req, res) => {
    try {
      const data = await getWorkspaceDockerfile(req.params.repoId);
      res.json(data);
    } catch (err) {
      sendSafeError(res, err, 'Lecture Dockerfile impossible', 400);
    }
  });

  router.get('/api/docker/dockerfile-preset/:stack', (req, res) => {
    res.json({ dockerfile: getDockerfilePreset(req.params.stack) });
  });

  // Platforms & security probes
  router.get('/api/platforms', async (_req, res) => {
    try {
      const platforms = await listPlatforms();
      res.json({ platforms });
    } catch (err) {
      sendSafeError(res, err, 'Erreur chargement plateformes', 500);
    }
  });

  router.post('/api/platforms', async (req, res) => {
    try {
      const platform = await addPlatform(req.body || {});
      res.status(201).json({ platform });
    } catch (err) {
      sendSafeError(res, err, 'Erreur ajout plateforme', 400);
    }
  });

  router.post('/api/platforms/:id/probe', async (req, res) => {
    try {
      const platform = await probePlatform(req.params.id);
      res.json({ platform });
    } catch (err) {
      sendSafeError(res, err, 'Erreur sonde plateforme', 400);
    }
  });

  router.delete('/api/platforms/:id', async (req, res) => {
    try {
      await removePlatform(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Erreur suppression plateforme', 400);
    }
  });

  router.get('/api/security/audit', async (_req, res) => {
    try {
      const audit = await runSecurityAudit();
      res.json(audit);
    } catch (err) {
      sendSafeError(res, err, 'Erreur audit sécurité', 500);
    }
  });

  router.post('/api/security/remediate', async (req, res) => {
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
      sendSafeError(res, err, 'Erreur remédiation', 400);
    }
  });

  // Reverse Proxy, Certbot, Firewall
  router.get('/api/infra/overview', async (_req, res) => {
    try {
      const overview = await getInfraOverview();
      res.json(overview);
    } catch (err) {
      sendSafeError(res, err, 'Erreur inspection réseau/proxy', 500);
    }
  });

  router.post('/api/infra/proxy/routes', async (req, res) => {
    try {
      const route = await addProxyRoute(req.body || {});
      res.status(201).json({ route });
    } catch (err) {
      sendSafeError(res, err, 'Impossible d’ajouter la route proxy', 400);
    }
  });

  router.delete('/api/infra/proxy/routes/:id', async (req, res) => {
    try {
      await removeProxyRoute(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression impossible', 400);
    }
  });

  router.post('/api/infra/proxy/test', async (_req, res) => {
    try {
      const result = await testProxyConfiguration();
      res.json({ result });
    } catch (err) {
      sendSafeError(res, err, 'Test configuration échoué', 500);
    }
  });

  router.post('/api/infra/certbot/renew-check', async (_req, res) => {
    try {
      const certbotStatus = await runCertbotRenewCheck();
      res.json({ certbotStatus });
    } catch (err) {
      sendSafeError(res, err, 'Vérification Certbot échouée', 500);
    }
  });

  router.post('/api/infra/firewall/rules', async (req, res) => {
    try {
      const rules = await addFirewallRule(req.body || {});
      res.status(201).json({ rules });
    } catch (err) {
      sendSafeError(res, err, 'Règle pare-feu invalide', 400);
    }
  });

  router.delete('/api/infra/firewall/rules/:id', async (req, res) => {
    try {
      const rules = await removeFirewallRule(req.params.id);
      res.json({ rules });
    } catch (err) {
      sendSafeError(res, err, 'Suppression règle impossible', 400);
    }
  });

  // Backups
  router.get('/api/backups', async (_req, res) => {
    try {
      const overview = await getBackupsOverview();
      res.json(overview);
    } catch (err) {
      sendSafeError(res, err, 'Erreur chargement sauvegardes', 500);
    }
  });

  router.post('/api/backups/targets', async (req, res) => {
    try {
      const target = await addBackupTarget(req.body || {});
      res.status(201).json({ target });
    } catch (err) {
      sendSafeError(res, err, 'Ajout cible impossible', 400);
    }
  });

  router.patch('/api/backups/targets/:id', async (req, res) => {
    try {
      const target = await updateBackupTarget(req.params.id, req.body || {});
      res.json({ target });
    } catch (err) {
      sendSafeError(res, err, 'Mise à jour impossible', 400);
    }
  });

  router.delete('/api/backups/targets/:id', async (req, res) => {
    try {
      await removeBackupTarget(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression impossible', 400);
    }
  });

  router.post('/api/backups/targets/:id/run', async (req, res) => {
    try {
      const record = await runBackupNow(req.params.id, 'manual');
      res.status(201).json({ record });
    } catch (err) {
      sendSafeError(res, err, 'Sauvegarde échouée', 400);
    }
  });

  router.post('/api/backups/records/:id/restore', async (req, res) => {
    try {
      const result = await restoreBackup(req.params.id);
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Restauration échouée', 400);
    }
  });

  router.get('/api/backups/records/:id/download', async (req, res) => {
    try {
      const { filePath, fileName } = await getBackupArchiveDownload(req.params.id);
      const data = await fs.readFile(filePath);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/"/g, '')}"`);
      res.send(data);
    } catch (err) {
      sendSafeError(res, err, 'Archive introuvable', 404);
    }
  });

  router.delete('/api/backups/records/:id', async (req, res) => {
    try {
      await deleteBackupRecord(req.params.id);
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression archive impossible', 400);
    }
  });

  // SLA exports
  const parsePeriod = (raw: unknown): SlaPeriod =>
    raw === '24h' || raw === '30d' ? raw : '7d';

  router.get('/api/sla/overview', async (req, res) => {
    try {
      const dashboard = await getSlaDashboard(parsePeriod(req.query.period));
      res.json(dashboard);
    } catch (err) {
      sendSafeError(res, err, 'Erreur calcul SLA', 500);
    }
  });

  router.post('/api/sla/probe-all', async (req, res) => {
    try {
      const dashboard = await probeAllPlatformsAndRecord(
        parsePeriod(req.body?.period || req.query.period)
      );
      res.json(dashboard);
    } catch (err) {
      sendSafeError(res, err, 'Campagne de sondes échouée', 500);
    }
  });

  router.get('/api/sla/export.csv', async (req, res) => {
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
      sendSafeError(res, err, 'Export CSV impossible', 500);
    }
  });

  router.get('/api/sla/export.pdf', async (req, res) => {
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
      sendSafeError(res, err, 'Export PDF impossible', 500);
    }
  });

  // Multi-server SSH nodes
  router.get('/api/nodes', async (_req, res) => {
    try {
      const nodes = await listServerNodes();
      res.json({ nodes });
    } catch (err) {
      sendSafeError(res, err, 'Erreur chargement nœuds', 500);
    }
  });

  router.post('/api/nodes', requireSecOpsLead, async (req, res) => {
    try {
      const node = await addServerNode(req.body || {});
      res.status(201).json({ node });
    } catch (err) {
      sendSafeError(res, err, 'Ajout serveur impossible', 400);
    }
  });

  router.post('/api/nodes/:id/test', requireSecOpsLead, async (req, res) => {
    try {
      const nodeId = typeof req.params.id === 'string' ? req.params.id : String(req.params.id || '');
      const node = await testServerNode(nodeId);
      res.json({ node });
    } catch (err) {
      sendSafeError(res, err, 'Test SSH échoué', 400);
    }
  });

  router.post('/api/nodes/:id/regenerate-key', requireSecOpsLead, async (req, res) => {
    try {
      const nodeId = typeof req.params.id === 'string' ? req.params.id : String(req.params.id || '');
      const node = await regenerateServerNodeKey(nodeId);
      res.json({ node });
    } catch (err) {
      sendSafeError(res, err, 'Rotation de clé impossible', 400);
    }
  });

  router.post('/api/nodes/:id/exec-check', requireSecOpsLead, async (req, res) => {
    try {
      const nodeId = typeof req.params.id === 'string' ? req.params.id : String(req.params.id || '');
      const commandKey = String(req.body?.commandKey || '') as NodeDiagnosticCommand;
      if (
        !['system-info', 'docker-ps', 'nginx-test', 'disk-space', 'listening-ports'].includes(
          commandKey
        )
      ) {
        res.status(400).json({ error: 'Commande de diagnostic non autorisée.' });
        return;
      }
      const result = await execNodeDiagnostic(nodeId, commandKey);
      res.json({ result });
    } catch (err) {
      sendSafeError(res, err, 'Diagnostic SSH échoué', 400);
    }
  });

  router.delete('/api/nodes/:id', requireSecOpsLead, async (req, res) => {
    try {
      const nodeId = typeof req.params.id === 'string' ? req.params.id : String(req.params.id || '');
      await removeServerNode(nodeId);
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression impossible', 400);
    }
  });

  // MinIO S3 storage
  router.get('/api/storage/minio', async (_req, res) => {
    try {
      const overview = await getMinioOverview();
      res.json(overview);
    } catch (err) {
      sendSafeError(res, err, 'Erreur chargement MinIO', 500);
    }
  });

  router.put('/api/storage/minio', async (req, res) => {
    try {
      const config = await saveMinioConfig(req.body || {});
      res.json({ config });
    } catch (err) {
      sendSafeError(res, err, 'Configuration MinIO invalide', 400);
    }
  });

  router.post('/api/storage/minio/test', async (_req, res) => {
    try {
      const config = await testMinioConnection();
      res.json({ config });
    } catch (err) {
      sendSafeError(res, err, 'Test MinIO échoué', 400);
    }
  });

  router.post('/api/storage/minio/sync', async (_req, res) => {
    try {
      const result = await syncBackupsToMinio();
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Synchronisation MinIO échouée', 400);
    }
  });

  return router;
}
