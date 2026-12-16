import express from 'express';
import {
  deleteWorkspaceSeed,
  executeDbConsoleQuery,
  getWorkspaceDbOverview,
  type MigrationAction,
  type MigrationFramework,
  runMigrationAction,
  runSeedFile,
  saveWorkspaceSeed,
} from '../dbStudioService.ts';
import {
  executeApiTest,
  execInContainer,
  getContainerMetrics,
  inspectOpenApiSpec,
  scaffoldOpenApiSpec,
  startContainerLogStream,
} from '../observabilityService.ts';
import { generatePlatformDocumentationPdf } from '../platformDocPdfService.ts';
import { sendSafeError } from './middleware.ts';

export function createObservabilityRouter(): express.Router {
  const router = express.Router();

  router.get('/api/db-studio/:repoId', async (req, res) => {
    try {
      const fw =
        typeof req.query.framework === 'string'
          ? (req.query.framework as MigrationFramework)
          : undefined;
      const overview = await getWorkspaceDbOverview(req.params.repoId, fw);
      res.json(overview);
    } catch (err) {
      sendSafeError(res, err, 'Erreur inspection DB', 400);
    }
  });

  router.post('/api/db-studio/:repoId/migrations', async (req, res) => {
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
      sendSafeError(res, err, 'Exécution migration échouée', 400);
    }
  });

  router.put('/api/db-studio/:repoId/seeds', async (req, res) => {
    try {
      const { fileName, content } = req.body || {};
      const seeds = await saveWorkspaceSeed(
        req.params.repoId,
        String(fileName || ''),
        String(content || '')
      );
      res.json({ seedFiles: seeds });
    } catch (err) {
      sendSafeError(res, err, 'Sauvegarde seed échouée', 400);
    }
  });

  router.delete('/api/db-studio/:repoId/seeds/:fileName', async (req, res) => {
    try {
      const seeds = await deleteWorkspaceSeed(req.params.repoId, req.params.fileName);
      res.json({ seedFiles: seeds });
    } catch (err) {
      sendSafeError(res, err, 'Suppression seed échouée', 400);
    }
  });

  router.post('/api/db-studio/:repoId/seeds/:fileName/run', async (req, res) => {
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
      sendSafeError(res, err, 'Exécution seed échouée', 400);
    }
  });

  router.post('/api/db-studio/console', async (req, res) => {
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
      sendSafeError(res, err, 'Erreur console DB', 400);
    }
  });

  router.get('/api/observability/metrics', async (_req, res) => {
    try {
      const metrics = await getContainerMetrics();
      res.json(metrics);
    } catch (err) {
      sendSafeError(res, err, 'Erreur métriques', 500);
    }
  });

  router.post('/api/observability/containers/:id/exec', async (req, res) => {
    try {
      const result = await execInContainer(req.params.id, String(req.body?.command || ''));
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Erreur terminal conteneur', 400);
    }
  });

  router.get('/api/observability/containers/:id/logs/stream', async (req, res) => {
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

  router.get('/api/observability/openapi/:repoId', async (req, res) => {
    try {
      const spec = await inspectOpenApiSpec(req.params.repoId);
      res.json(spec);
    } catch (err) {
      sendSafeError(res, err, 'Erreur lecture OpenAPI', 400);
    }
  });

  router.post('/api/observability/openapi/:repoId/scaffold', async (req, res) => {
    try {
      const spec = await scaffoldOpenApiSpec(req.params.repoId);
      res.json(spec);
    } catch (err) {
      sendSafeError(res, err, 'Génération OpenAPI échouée', 400);
    }
  });

  router.post('/api/observability/api-test', async (req, res) => {
    try {
      const result = await executeApiTest({
        url: String(req.body?.url || ''),
        method: req.body?.method,
        headers: req.body?.headers,
        body: req.body?.body,
      });
      res.json(result);
    } catch (err) {
      sendSafeError(res, err, 'Requête API échouée', 400);
    }
  });

  router.get('/api/docs/platform.pdf', async (_req, res) => {
    try {
      const pdfBuf = await generatePlatformDocumentationPdf();
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="Documentation-Complete-SecOps-GitSync.pdf"'
      );
      res.send(pdfBuf);
    } catch (err) {
      sendSafeError(res, err, 'Génération de la documentation PDF impossible', 500);
    }
  });

  return router;
}
