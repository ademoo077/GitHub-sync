import express from 'express';
import {
  authenticateOperator,
  createTeamUser,
  deleteTeamUser,
  getAuthStatus,
  listTeamUsers,
  normalizeOperatorRole,
  revokeSessionToken,
  setupInitialOperator,
  updateTeamUser,
  verifySessionToken,
} from '../authService.ts';
import { broadcastRealtimeEvent } from '../realtimeHub.ts';
import {
  type AuthRequest,
  clearSessionCookie,
  extractBearer,
  requireAuth,
  requireSecOpsLead,
  sendSafeError,
  setSessionCookie,
} from './middleware.ts';

export function createAuthRouter(): express.Router {
  const router = express.Router();

  router.get('/api/auth/session', async (req, res) => {
    try {
      const status = await getAuthStatus();
      const payload = verifySessionToken(extractBearer(req));
      if (!payload) clearSessionCookie(req, res);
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
      sendSafeError(res, err, 'Erreur session', 500);
    }
  });

  router.post('/api/auth/setup', async (req, res) => {
    try {
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'Identifiant et mot de passe requis.' });
        return;
      }
      const session = await setupInitialOperator(username, password);
      setSessionCookie(req, res, session.token);
      res.status(201).json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Configuration impossible';
      const statusCode = msg.includes('déjà') ? 409 : 400;
      sendSafeError(res, err, msg, statusCode);
    }
  });

  router.post('/api/auth/login', async (req, res) => {
    try {
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || typeof password !== 'string') {
        res.status(400).json({ error: 'Identifiant et mot de passe requis.' });
        return;
      }
      const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
      const session = await authenticateOperator(username, password, clientKey);
      setSessionCookie(req, res, session.token);
      res.json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connexion refusée';
      const statusCode = msg.includes('Trop de tentatives') ? 429 : 401;
      sendSafeError(res, err, msg, statusCode);
    }
  });

  router.post('/api/auth/logout', (req, res) => {
    revokeSessionToken(extractBearer(req));
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/api/auth/users', requireAuth, requireSecOpsLead, async (_req, res) => {
    try {
      const users = await listTeamUsers();
      res.json({ users });
    } catch (err) {
      sendSafeError(res, err, 'Erreur chargement équipe', 500);
    }
  });

  router.post('/api/auth/users', requireAuth, requireSecOpsLead, async (req, res) => {
    try {
      const { username, displayName, password, role } = req.body || {};
      const user = await createTeamUser({
        username: String(username || ''),
        displayName: typeof displayName === 'string' ? displayName : undefined,
        password: String(password || ''),
        role: normalizeOperatorRole(role),
      });
      const actor = (req as AuthRequest).authUser || '';
      broadcastRealtimeEvent(
        { type: 'team:updated', actor, action: 'create', summary: `Compte @${user.username} créé` },
        { allowedRoles: ['secops-lead'] }
      );
      res.status(201).json({ user });
    } catch (err) {
      sendSafeError(res, err, 'Création compte impossible', 400);
    }
  });

  router.patch('/api/auth/users/:id', requireAuth, requireSecOpsLead, async (req, res) => {
    try {
      const actor = (req as AuthRequest).authUser || '';
      const userId = typeof req.params.id === 'string' ? req.params.id : String(req.params.id || '');
      const { displayName, role, active, password } = req.body || {};
      const user = await updateTeamUser(
        userId,
        {
          displayName: typeof displayName === 'string' ? displayName : undefined,
          role:
            role === 'secops-lead' ||
            role === 'backend-dev' ||
            role === 'frontend-dev' ||
            role === 'cellule-lead'
              ? role
              : undefined,
          active: typeof active === 'boolean' ? active : undefined,
          password: typeof password === 'string' ? password : undefined,
        },
        actor
      );
      broadcastRealtimeEvent(
        { type: 'team:updated', actor, action: 'update', summary: `Compte @${user.username} mis à jour` },
        { allowedRoles: ['secops-lead'] }
      );
      res.json({ user });
    } catch (err) {
      sendSafeError(res, err, 'Mise à jour impossible', 400);
    }
  });

  router.delete('/api/auth/users/:id', requireAuth, requireSecOpsLead, async (req, res) => {
    try {
      const actor = (req as AuthRequest).authUser || '';
      const userId = typeof req.params.id === 'string' ? req.params.id : String(req.params.id || '');
      await deleteTeamUser(userId, actor);
      broadcastRealtimeEvent(
        { type: 'team:updated', actor, action: 'delete', summary: 'Compte opérateur supprimé' },
        { allowedRoles: ['secops-lead'] }
      );
      res.json({ ok: true });
    } catch (err) {
      sendSafeError(res, err, 'Suppression impossible', 400);
    }
  });

  return router;
}
