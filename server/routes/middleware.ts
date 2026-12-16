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

const SESSION_COOKIE_NAME = 'github_sync_session';
const SESSION_COOKIE_MAX_AGE = 12 * 60 * 60;

function isHttpsRequest(req: express.Request): boolean {
  const fwdProto = String(req.header('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
  return req.secure || fwdProto === 'https';
}

export function readSessionCookie(req: express.Request): string | undefined {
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
}

export function setSessionCookie(req: express.Request, res: express.Response, token: string): void {
  const https = isHttpsRequest(req);
  const sameSite = https ? 'SameSite=None; Secure' : 'SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Max-Age=${SESSION_COOKIE_MAX_AGE}; Path=/; HttpOnly; ${sameSite}`
  );
}

export function clearSessionCookie(req: express.Request, res: express.Response): void {
  const https = isHttpsRequest(req);
  const sameSite = https ? 'SameSite=None; Secure' : 'SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Max-Age=0; Path=/; HttpOnly; ${sameSite}`
  );
}

export function extractBearer(req: express.Request): string | undefined {
  const authHeader = req.header('authorization') || '';
  if (authHeader.startsWith('Bearer ')) return authHeader.slice(7).trim();
  return readSessionCookie(req);
}

export const requireAuth: express.RequestHandler = (req, res, next) => {
  const token = extractBearer(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    clearSessionCookie(req, res);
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
