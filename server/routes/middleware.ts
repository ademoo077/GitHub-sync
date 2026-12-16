import type express from 'express';
import type { OperatorRole } from '../authService.ts';
import { verifySessionToken } from '../authService.ts';
import { GithubApiError, sanitizeSecretText } from '../githubClient.ts';
import { SecopsForbiddenError, SecopsValidationError } from '../secopsWorkflowService.ts';

export type AuthRequest = express.Request & {
  authUser?: string;
  authRole?: OperatorRole;
  authDisplayName?: string;
};

export function extractBearer(req: express.Request): string | undefined {
  const authHeader = req.header('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return undefined;
  return authHeader.slice(7).trim();
}

export const requireAuth: express.RequestHandler = (req, res, next) => {
  const token = extractBearer(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Authentification requise pour accéder à la console.' });
    return;
  }
  const authReq = req as AuthRequest;
  authReq.authUser = payload.sub;
  authReq.authRole = payload.role;
  authReq.authDisplayName = payload.displayName;
  next();
};

export const requireSecOpsLead: express.RequestHandler = (req, res, next) => {
  const authReq = req as AuthRequest;
  if (authReq.authRole !== 'secops-lead') {
    res.status(403).json({
      error: 'Action réservée au Responsable Sécurité & Déploiement.',
    });
    return;
  }
  next();
};

export function sendSafeError(
  res: express.Response,
  err: unknown,
  fallbackMessage: string,
  defaultStatus = 400
): void {
  const raw = err instanceof Error ? err.message : fallbackMessage;
  const safeMsg = sanitizeSecretText(raw || fallbackMessage);
  if (err instanceof SecopsForbiddenError) {
    res.status(403).json({ error: safeMsg });
    return;
  }
  if (err instanceof SecopsValidationError) {
    res.status(400).json({ error: safeMsg });
    return;
  }
  if (err instanceof GithubApiError) {
    const code = err.status >= 400 && err.status < 600 ? err.status : defaultStatus;
    res.status(code).json({ error: safeMsg });
    return;
  }
  res.status(defaultStatus).json({ error: safeMsg });
}
