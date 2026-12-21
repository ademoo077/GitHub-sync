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

export const requireBackendOrSecOps: express.RequestHandler = (req, res, next) => {
  const authReq = req as AuthRequest;
  if (authReq.authRole !== 'secops-lead' && authReq.authRole !== 'backend-dev') {
    res.status(403).json({
      error: 'Action réservée au Développeur Backend ou au Responsable SecOps.',
    });
    return;
  }
  next();
};

/**
 * Enforces least-privilege boundaries for the frontend-dev role across shared API namespaces:
 * allows read-only access to repositories/files/deployments/OpenAPI and safe API testing,
 * while rejecting backend mutations, secret access, and infrastructure changes with HTTP 403.
 */
export const enforceFrontendDevBoundary: express.RequestHandler = (req, res, next) => {
  const authReq = req as AuthRequest;
  if (authReq.authRole !== 'frontend-dev') {
    next();
    return;
  }

  const fullPath = ((req.baseUrl || '') + (req.path || '')).replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  // Read-only access to deployments list so frontend-dev discovers live API URLs & ports
  if (fullPath === '/api/deploy/deployments' && method === 'GET') {
    next();
    return;
  }

  // Components: frontend-dev may read non-secret metadata only; all mutations & credential reveals are blocked
  if (fullPath.startsWith('/api/components') && method !== 'GET') {
    res.status(403).json({
      error: 'Accès aux identifiants et actions sur les composants réservé au Backend / SecOps.',
    });
    return;
  }

  // Block all other deploy/pipeline/docker/vault/db-studio/backups/nodes/secops/cicd endpoints
  if (
    fullPath.startsWith('/api/deploy') ||
    fullPath.startsWith('/api/docker') ||
    fullPath.startsWith('/api/vault') ||
    fullPath.startsWith('/api/db-studio') ||
    fullPath.startsWith('/api/backups') ||
    fullPath.startsWith('/api/nodes') ||
    fullPath.startsWith('/api/secops') ||
    fullPath.startsWith('/api/cicd')
  ) {
    res.status(403).json({
      error:
        'Accès restreint pour le rôle Développeur Frontend : utilisez le Frontend Hub pour consulter et tester les API.',
    });
    return;
  }

  // Repos: allow read-only browsing and kind-scoped actions checked inside route handlers
  // (POST /api/repos, PATCH /api/repos/:id/project, POST /api/repos/:id/scaffold-repair, DELETE /api/repos/:id).
  // Keep GitHub credential routes and all other repo mutations strictly blocked for frontend-dev.
  if (fullPath.startsWith('/api/repos')) {
    const isGithubCredRoute =
      fullPath.startsWith('/api/repos/github-status') ||
      fullPath.startsWith('/api/repos/github-verify') ||
      fullPath.startsWith('/api/repos/github-app') ||
      fullPath.startsWith('/api/repos/github-pat') ||
      fullPath.startsWith('/api/repos/github-org');
    if (isGithubCredRoute) {
      res.status(403).json({
        error: 'Le rôle Développeur Frontend n’a pas accès à la configuration GitHub.',
      });
      return;
    }
    const isKindScopedMutation =
      (method === 'POST' && (fullPath === '/api/repos' || fullPath === '/api/repos/create-stream')) ||
      (method === 'PATCH' && /^\/api\/repos\/[^/]+\/project$/.test(fullPath)) ||
      (method === 'POST' && /^\/api\/repos\/[^/]+\/scaffold-repair$/.test(fullPath)) ||
      (method === 'DELETE' && /^\/api\/repos\/[^/]+$/.test(fullPath));
    if (method !== 'GET' && !isKindScopedMutation) {
      res.status(403).json({
        error: 'Le rôle Développeur Frontend dispose d’un accès lecture seule sur les dépôts.',
      });
      return;
    }
    next();
    return;
  }

  // Observability: allow OpenAPI inspection and SSRF-safe API tester only
  if (fullPath.startsWith('/api/observability')) {
    const allowOpenApiRead = method === 'GET' && /^\/api\/observability\/openapi\/[^/]+$/.test(fullPath);
    const allowApiTest = method === 'POST' && fullPath === '/api/observability/api-test';
    if (!allowOpenApiRead && !allowApiTest) {
      res.status(403).json({
        error: 'Terminal conteneur, flux système et métriques hôte réservés au Backend / SecOps.',
      });
      return;
    }
    next();
    return;
  }

  next();
};

/**
 * Enforces strict read-only least-privilege boundaries for the cellule-lead role:
 * allows read-only visibility into projects, repositories, deployments, activity logs,
 * non-secret component metadata, frontend-hub overview, and documentation, plus submitting
 * and managing their own feedback/ideas. Blocks all infrastructure/secret reads and all
 * other mutations with HTTP 403.
 */
export const enforceCelluleLeadBoundary: express.RequestHandler = (req, res, next) => {
  const authReq = req as AuthRequest;
  if (authReq.authRole !== 'cellule-lead') {
    next();
    return;
  }

  const fullPath = ((req.baseUrl || '') + (req.path || '')).replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();

  // Feedbacks & Ideas: read all, create own, delete own (ownership enforced in feedbackService)
  if (fullPath.startsWith('/api/feedbacks')) {
    const allowRead = method === 'GET';
    const allowCreate = method === 'POST' && fullPath === '/api/feedbacks';
    const allowDeleteOwn = method === 'DELETE' && /^\/api\/feedbacks\/[^/]+$/.test(fullPath);
    if (allowRead || allowCreate || allowDeleteOwn) {
      next();
      return;
    }
    res.status(403).json({
      error:
        'Mode lecture seule : le Responsable de la Cellule peut soumettre et supprimer ses propres idées uniquement.',
    });
    return;
  }

  // Strictly block sensitive infrastructure, secrets, database, container, and CI/CD endpoints
  if (
    fullPath.startsWith('/api/vault') ||
    fullPath.startsWith('/api/db-studio') ||
    fullPath.startsWith('/api/backups') ||
    fullPath.startsWith('/api/nodes') ||
    fullPath.startsWith('/api/observability') ||
    fullPath.startsWith('/api/docker') ||
    fullPath.startsWith('/api/secops') ||
    fullPath.startsWith('/api/cicd')
  ) {
    res.status(403).json({
      error:
        'Accès restreint : le profil Responsable de la Cellule est en mode pilotage et lecture seule.',
    });
    return;
  }

  // Deployments: allow read-only overview of deployed services and stack templates
  if (fullPath.startsWith('/api/deploy')) {
    const allowDeployRead =
      method === 'GET' &&
      (fullPath === '/api/deploy/deployments' || fullPath === '/api/deploy/templates');
    if (allowDeployRead) {
      next();
      return;
    }
    res.status(403).json({
      error: 'Mode lecture seule : les actions de déploiement sont réservées au SecOps.',
    });
    return;
  }

  // Repositories: block GitHub credentials & org catalog fetches; allow read-only metadata/files
  if (fullPath.startsWith('/api/repos')) {
    const isRestrictedRepoRoute =
      fullPath.startsWith('/api/repos/github-status') ||
      fullPath.startsWith('/api/repos/github-verify') ||
      fullPath.startsWith('/api/repos/github-app') ||
      fullPath.startsWith('/api/repos/github-pat') ||
      fullPath.startsWith('/api/repos/github-org') ||
      fullPath.startsWith('/api/repos/org-catalog');
    if (isRestrictedRepoRoute) {
      res.status(403).json({
        error: 'Accès à la configuration GitHub et au catalogue restreint en lecture seule.',
      });
      return;
    }
    if (method !== 'GET') {
      res.status(403).json({
        error: 'Mode lecture seule : création et modification de dépôts désactivées.',
      });
      return;
    }
    next();
    return;
  }

  // Components: non-secret metadata GET only; explicitly block credential/secret endpoints
  if (fullPath.startsWith('/api/components')) {
    const lowerPath = fullPath.toLowerCase();
    if (
      method !== 'GET' ||
      lowerPath.includes('credential') ||
      lowerPath.includes('reveal') ||
      lowerPath.includes('secret')
    ) {
      res.status(403).json({
        error: 'Mode lecture seule : les identifiants et actions sur les composants sont protégés.',
      });
      return;
    }
    next();
    return;
  }

  // Default deny for any remaining non-GET mutations across projects, frontend-hub, etc.
  if (method !== 'GET') {
    res.status(403).json({
      error: 'Mode lecture seule : action non autorisée pour le Responsable de la Cellule.',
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
