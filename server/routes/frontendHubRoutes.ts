import express from 'express';
import { normalizeOperatorRole } from '../authService.ts';
import { broadcastRealtimeEvent } from '../realtimeHub.ts';
import {
  createFrontendSyncNote,
  deleteFrontendSyncNote,
  deleteManualEndpoint,
  exportFrontendHubArtifact,
  getFrontendHubOverview,
  publishContractSnapshot,
  updateEndpointBackendMeta,
  updateEndpointIntegrationStatus,
  updateFrontendSyncNote,
  upsertManualEndpoint,
} from '../frontendHubService.ts';
import { type AuthRequest, requireBackendOrSecOps, sendSafeError } from './middleware.ts';

export function createFrontendHubRouter(): express.Router {
  const router = express.Router();

  // Read full synced overview (endpoints, models, env hints, drift, notes) — accessible to all 3 roles
  router.get('/api/frontend-hub/:repoId', async (req, res) => {
    try {
      const overview = await getFrontendHubOverview(req.params.repoId);
      res.json(overview);
    } catch (err) {
      sendSafeError(res, err, 'Impossible d’analyser le contrat API du projet', 400);
    }
  });

  // Download generated artifacts (OpenAPI, TypeScript client, Postman, .env.local) — all 3 roles
  router.get('/api/frontend-hub/:repoId/export', async (req, res) => {
    try {
      const format = String(req.query.format || 'typescript').toLowerCase();
      if (format !== 'openapi' && format !== 'typescript' && format !== 'postman' && format !== 'env') {
        res.status(400).json({ error: 'Format d’export invalide (openapi, typescript, postman, env).' });
        return;
      }
      const artifact = await exportFrontendHubArtifact(req.params.repoId, format);
      res.setHeader('Content-Type', artifact.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${artifact.filename}"`);
      res.send(artifact.content);
    } catch (err) {
      sendSafeError(res, err, 'Export impossible', 400);
    }
  });

  // Backend/SecOps: add or update manual documented endpoint
  router.post('/api/frontend-hub/:repoId/endpoints', requireBackendOrSecOps, async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const overview = await upsertManualEndpoint(
        String(req.params.repoId),
        {
          method: typeof body.method === 'string' ? body.method : 'GET',
          path: typeof body.path === 'string' ? body.path : '',
          summary: typeof body.summary === 'string' ? body.summary : undefined,
          tag: typeof body.tag === 'string' ? body.tag : undefined,
          authRequired: Boolean(body.authRequired),
          authType: body.authType,
          requestExample: typeof body.requestExample === 'string' ? body.requestExample : undefined,
          responseExample: typeof body.responseExample === 'string' ? body.responseExample : undefined,
          queryParams: Array.isArray(body.queryParams) ? body.queryParams : undefined,
          backendStatus: typeof body.backendStatus === 'string' ? body.backendStatus : undefined,
        },
        authReq.authUser || 'backend-dev'
      );
      broadcastRealtimeEvent({
        type: 'frontend-hub:updated',
        repoId: String(req.params.repoId),
        actor: authReq.authUser || 'backend-dev',
        actorDisplayName: authReq.authDisplayName || authReq.authUser,
        entity: 'endpoint',
        action: 'upsert',
        summary: `Endpoint ${typeof body.method === 'string' ? body.method : 'GET'} ${typeof body.path === 'string' ? body.path : ''} mis à jour`,
      });
      res.status(201).json(overview);
    } catch (err) {
      sendSafeError(res, err, 'Impossible d’enregistrer l’endpoint', 400);
    }
  });

  // Backend/SecOps: enrich metadata or backend status of any endpoint
  router.put(
    '/api/frontend-hub/:repoId/endpoints/:endpointId',
    requireBackendOrSecOps,
    async (req, res) => {
      try {
        const authReq = req as AuthRequest;
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const overview = await updateEndpointBackendMeta(
          String(req.params.repoId),
          String(req.params.endpointId),
          {
            backendStatus: typeof body.backendStatus === 'string' ? body.backendStatus : undefined,
            summary: typeof body.summary === 'string' ? body.summary : undefined,
            tag: typeof body.tag === 'string' ? body.tag : undefined,
            authRequired: typeof body.authRequired === 'boolean' ? body.authRequired : undefined,
            authType: body.authType,
            requestExample: typeof body.requestExample === 'string' ? body.requestExample : undefined,
            responseExample:
              typeof body.responseExample === 'string' ? body.responseExample : undefined,
            queryParams: Array.isArray(body.queryParams) ? body.queryParams : undefined,
          },
          authReq.authUser || 'backend-dev'
        );
        broadcastRealtimeEvent({
          type: 'frontend-hub:updated',
          repoId: String(req.params.repoId),
          actor: authReq.authUser || 'backend-dev',
          actorDisplayName: authReq.authDisplayName || authReq.authUser,
          entity: 'endpoint',
          action: 'update-meta',
          summary: 'Contrat API enrichi',
        });
        res.json(overview);
      } catch (err) {
        sendSafeError(res, err, 'Mise à jour de l’endpoint impossible', 400);
      }
    }
  );

  // Backend/SecOps: delete manual endpoint
  router.delete(
    '/api/frontend-hub/:repoId/endpoints/:endpointId',
    requireBackendOrSecOps,
    async (req, res) => {
      try {
        const overview = await deleteManualEndpoint(
          String(req.params.repoId),
          String(req.params.endpointId)
        );
        const authReq = req as AuthRequest;
        broadcastRealtimeEvent({
          type: 'frontend-hub:updated',
          repoId: String(req.params.repoId),
          actor: authReq.authUser || 'backend-dev',
          actorDisplayName: authReq.authDisplayName || authReq.authUser,
          entity: 'endpoint',
          action: 'delete',
          summary: 'Endpoint manuel supprimé',
        });
        res.json(overview);
      } catch (err) {
        sendSafeError(res, err, 'Suppression de l’endpoint impossible', 400);
      }
    }
  );

  // Frontend (and Backend/SecOps): update UI integration progress on an endpoint
  router.patch('/api/frontend-hub/:repoId/endpoints/:endpointId/integration', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const overview = await updateEndpointIntegrationStatus(
        req.params.repoId,
        req.params.endpointId,
        {
          frontendStatus: String(body.frontendStatus || 'todo'),
          frontendScreen: typeof body.frontendScreen === 'string' ? body.frontendScreen : undefined,
          frontendNote: typeof body.frontendNote === 'string' ? body.frontendNote : undefined,
        },
        authReq.authUser || 'frontend-dev'
      );
      broadcastRealtimeEvent({
        type: 'frontend-hub:updated',
        repoId: String(req.params.repoId),
        actor: authReq.authUser || 'frontend-dev',
        actorDisplayName: authReq.authDisplayName || authReq.authUser,
        entity: 'integration',
        action: 'status',
        summary: `Statut UI passé à "${String(body.frontendStatus || 'todo')}"`,
      });
      res.json(overview);
    } catch (err) {
      sendSafeError(res, err, 'Mise à jour du suivi d’intégration impossible', 400);
    }
  });

  // Backend/SecOps: publish a versioned API contract snapshot for drift tracking
  router.post('/api/frontend-hub/:repoId/snapshots', requireBackendOrSecOps, async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const overview = await publishContractSnapshot(
        String(req.params.repoId),
        {
          version: String(body.version || ''),
          note: typeof body.note === 'string' ? body.note : undefined,
        },
        authReq.authUser || 'backend-dev'
      );
      broadcastRealtimeEvent({
        type: 'frontend-hub:updated',
        repoId: String(req.params.repoId),
        actor: authReq.authUser || 'backend-dev',
        actorDisplayName: authReq.authDisplayName || authReq.authUser,
        entity: 'snapshot',
        action: 'publish',
        summary: `Version de contrat ${String(body.version || '')} publiée`,
      });
      res.status(201).json(overview);
    } catch (err) {
      sendSafeError(res, err, 'Publication du contrat impossible', 400);
    }
  });

  // Collaboration notes / API requests between Frontend Dev & Backend Dev
  router.post('/api/frontend-hub/:repoId/notes', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const note = await createFrontendSyncNote(
        req.params.repoId,
        {
          type: typeof body.type === 'string' ? body.type : undefined,
          priority: typeof body.priority === 'string' ? body.priority : undefined,
          title: typeof body.title === 'string' ? body.title : '',
          message: typeof body.message === 'string' ? body.message : '',
          endpointRef: typeof body.endpointRef === 'string' ? body.endpointRef : null,
        },
        {
          username: authReq.authUser || 'operator',
          displayName: authReq.authDisplayName || authReq.authUser || 'Opérateur',
          role: normalizeOperatorRole(authReq.authRole),
        }
      );
      broadcastRealtimeEvent({
        type: 'frontend-hub:updated',
        repoId: String(req.params.repoId),
        actor: authReq.authUser || 'operator',
        actorDisplayName: authReq.authDisplayName || authReq.authUser,
        entity: 'note',
        action: 'create',
        summary: `Nouvelle demande : ${note.title}`,
      });
      res.status(201).json({ note });
    } catch (err) {
      sendSafeError(res, err, 'Impossible d’ajouter la demande', 400);
    }
  });

  router.patch('/api/frontend-hub/:repoId/notes/:noteId', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const note = await updateFrontendSyncNote(
        req.params.repoId,
        req.params.noteId,
        {
          status: typeof body.status === 'string' ? body.status : undefined,
          resolutionNote:
            body.resolutionNote === null || typeof body.resolutionNote === 'string'
              ? body.resolutionNote
              : undefined,
        },
        {
          username: authReq.authUser || 'operator',
          role: normalizeOperatorRole(authReq.authRole),
        }
      );
      broadcastRealtimeEvent({
        type: 'frontend-hub:updated',
        repoId: String(req.params.repoId),
        actor: authReq.authUser || 'operator',
        actorDisplayName: authReq.authDisplayName || authReq.authUser,
        entity: 'note',
        action: 'update',
        summary: `Demande mise à jour (${note.status})`,
      });
      res.json({ note });
    } catch (err) {
      sendSafeError(res, err, 'Mise à jour de la demande impossible', 400);
    }
  });

  router.delete('/api/frontend-hub/:repoId/notes/:noteId', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      await deleteFrontendSyncNote(req.params.repoId, req.params.noteId, {
        username: authReq.authUser || 'operator',
        role: normalizeOperatorRole(authReq.authRole),
      });
      broadcastRealtimeEvent({
        type: 'frontend-hub:updated',
        repoId: String(req.params.repoId),
        actor: authReq.authUser || 'operator',
        actorDisplayName: authReq.authDisplayName || authReq.authUser,
        entity: 'note',
        action: 'delete',
        summary: 'Demande de synchronisation supprimée',
      });
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression de la demande impossible', 400);
    }
  });

  return router;
}
