import express from 'express';
import {
  createFeedback,
  deleteFeedback,
  FeedbackError,
  listFeedbacks,
  updateFeedback,
} from '../feedbackService.ts';
import { normalizeActorRole } from '../secopsWorkflowService.ts';
import { broadcastRealtimeEvent } from '../realtimeHub.ts';
import { type AuthRequest, requireSecOpsLead, sendSafeError } from './middleware.ts';

function handleFeedbackRouteError(res: express.Response, err: unknown, fallback: string): void {
  if (err instanceof FeedbackError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  sendSafeError(res, err, fallback, 400);
}

export function createFeedbackRouter(): express.Router {
  const router = express.Router();

  router.get('/api/feedbacks', async (_req, res) => {
    try {
      const feedbacks = await listFeedbacks();
      res.json({ feedbacks });
    } catch (err) {
      handleFeedbackRouteError(res, err, 'Erreur lors du chargement des feedbacks');
    }
  });

  router.post('/api/feedbacks', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const feedback = await createFeedback(
        {
          title: typeof body.title === 'string' ? body.title : undefined,
          message: typeof body.message === 'string' ? body.message : undefined,
          category: typeof body.category === 'string' ? body.category : undefined,
          priority: typeof body.priority === 'string' ? body.priority : undefined,
          rating: body.rating === null || body.rating === undefined ? null : Number(body.rating),
          contextTab: typeof body.contextTab === 'string' ? body.contextTab : null,
        },
        {
          username: authReq.authUser || 'operator',
          displayName: authReq.authDisplayName || authReq.authUser || 'Opérateur',
          role: normalizeActorRole(authReq.authRole),
        }
      );
      broadcastRealtimeEvent({
        type: 'feedback:updated',
        actor: authReq.authUser || 'operator',
        actorDisplayName: authReq.authDisplayName || authReq.authUser,
        entity: 'feedback',
        action: 'create',
        summary: `Nouveau feedback : ${feedback.title}`,
      });
      res.status(201).json({ feedback });
    } catch (err) {
      handleFeedbackRouteError(res, err, 'Impossible d’enregistrer le feedback');
    }
  });

  router.patch('/api/feedbacks/:id', requireSecOpsLead, async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const feedback = await updateFeedback(
        id,
        {
          status: typeof body.status === 'string' ? body.status : undefined,
          adminNote:
            body.adminNote === null || typeof body.adminNote === 'string'
              ? body.adminNote
              : undefined,
        },
        {
          username: authReq.authUser || 'secops-lead',
          displayName: authReq.authDisplayName || authReq.authUser || 'Responsable SecOps',
          role: normalizeActorRole(authReq.authRole),
        }
      );
      broadcastRealtimeEvent({
        type: 'feedback:updated',
        actor: authReq.authUser || 'secops-lead',
        actorDisplayName: authReq.authDisplayName || authReq.authUser,
        entity: 'feedback',
        action: 'update',
        summary: `Feedback mis à jour (${feedback.status})`,
      });
      res.json({ feedback });
    } catch (err) {
      handleFeedbackRouteError(res, err, 'Impossible de mettre à jour le feedback');
    }
  });

  router.delete('/api/feedbacks/:id', async (req, res) => {
    try {
      const authReq = req as AuthRequest;
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      await deleteFeedback(id, {
        username: authReq.authUser || 'operator',
        displayName: authReq.authDisplayName || authReq.authUser || 'Opérateur',
        role: normalizeActorRole(authReq.authRole),
      });
      broadcastRealtimeEvent({
        type: 'feedback:updated',
        actor: authReq.authUser || 'operator',
        actorDisplayName: authReq.authDisplayName || authReq.authUser,
        entity: 'feedback',
        action: 'delete',
        summary: 'Feedback supprimé',
      });
      res.json({ ok: true });
    } catch (err) {
      handleFeedbackRouteError(res, err, 'Impossible de supprimer le feedback');
    }
  });

  return router;
}
