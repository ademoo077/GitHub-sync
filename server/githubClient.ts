import crypto from 'node:crypto';
import sodium from 'libsodium-wrappers';
import {
  getGlobalPat,
  getGithubAppSecrets,
  saveGithubAppConfig,
} from './githubAuthStore.ts';

export type GithubAuthMode = 'github-app' | 'fine-grained-pat' | 'classic-pat' | 'none';

export type RequiredCapabilityKey =
  | 'administration'
  | 'contents'
  | 'workflows'
  | 'secrets'
  | 'webhooks';

export interface CapabilityCheckItem {
  capability: RequiredCapabilityKey;
  label: string;
  status: 'granted' | 'missing' | 'unknown';
  detail: string;
}

export interface GithubRateLimitInfo {
  limit: number | null;
  remaining: number | null;
  resetAt: string | null;
}

export interface GithubVerificationReport {
  valid: boolean;
  authMode: GithubAuthMode;
  username: string | null;
  accountLogin: string | null;
  appSlug?: string;
  installationId?: string;
  scopes: string[];
  orgs: string[];
  orgAccessible: boolean | null;
  capabilities: CapabilityCheckItem[];
  missingCapabilities: RequiredCapabilityKey[];
  rateLimit: GithubRateLimitInfo;
  message: string;
}

export interface ResolvedGithubCredential {
  token: string;
  authMode: Exclude<GithubAuthMode, 'none'>;
  accountLogin: string | null;
  accountType?: string | null;
  installationId?: string;
  appSlug?: string;
  permissions?: Record<string, string>;
}

export class GithubApiError extends Error {
  readonly status: number;
  readonly rateLimit: GithubRateLimitInfo;
  readonly rawMessage?: string;

  constructor(
    status: number,
    message: string,
    rateLimit: GithubRateLimitInfo = { limit: null, remaining: null, resetAt: null },
    rawMessage?: string
  ) {
    super(message);
    this.name = 'GithubApiError';
    this.status = status;
    this.rateLimit = rateLimit;
    this.rawMessage = rawMessage;
  }
}

export function sanitizeSecretText(text: string, ...extraSecrets: Array<string | undefined>): string {
  let clean = String(text || '');
  const secrets = new Set<string>();
  for (const cand of [process.env.GITHUB_TOKEN, process.env.GITHUB_APP_PRIVATE_KEY, ...extraSecrets]) {
    const trimmed = cand?.trim();
    if (trimmed && trimmed.length >= 4) {
      secrets.add(trimmed);
      secrets.add(Buffer.from(`x-access-token:${trimmed}`, 'utf-8').toString('base64'));
      secrets.add(Buffer.from(`:${trimmed}`, 'utf-8').toString('base64'));
    }
  }
  for (const s of secrets) {
    const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    clean = clean.replace(new RegExp(escaped, 'g'), '***MASKED***');
  }
  clean = clean.replace(/AUTHORIZATION:\s*basic\s+[A-Za-z0-9+/=]+/gi, 'AUTHORIZATION: basic ***MASKED***');
  clean = clean.replace(/x-access-token:[^\s@"']+/gi, 'x-access-token:***MASKED***');
  clean = clean.replace(/\b(gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{12,})\b/g, '***MASKED***');
  clean = clean.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '***MASKED_PEM***');
  clean = clean.replace(/(https?:\/\/)[^/@\s"']+@/gi, '$1***MASKED***@');
  return clean;
}

function parseRateLimitHeaders(headers: Headers): GithubRateLimitInfo {
  const limitRaw = headers.get('x-ratelimit-limit');
  const remRaw = headers.get('x-ratelimit-remaining');
  const resetRaw = headers.get('x-ratelimit-reset');
  const limit = limitRaw && /^\d+$/.test(limitRaw) ? Number(limitRaw) : null;
  const remaining = remRaw && /^\d+$/.test(remRaw) ? Number(remRaw) : null;
  const resetAt =
    resetRaw && /^\d+$/.test(resetRaw) ? new Date(Number(resetRaw) * 1000).toISOString() : null;
  return { limit, remaining, resetAt };
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

/**
 * Generates an RS256 JWT valid for GitHub App authentication (<= 10 minutes per GitHub docs).
 * Spec: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app
 */
export function createGithubAppJwt(appId: string, privateKeyPem: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: nowSec - 60,
      exp: nowSec + 540,
      iss: appId.trim(),
    })
  );
  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(privateKeyPem));
  return `${signingInput}.${signature}`;
}

export function detectPatAuthMode(token: string, scopes: string[]): Exclude<GithubAuthMode, 'none' | 'github-app'> {
  if (token.startsWith('github_pat_')) return 'fine-grained-pat';
  if (token.startsWith('ghp_') || token.startsWith('gho_') || scopes.length > 0) {
    return 'classic-pat';
  }
  return 'fine-grained-pat';
}

export interface GithubRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  token?: string;
  body?: unknown;
  timeoutMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  retryDelayBaseMs?: number;
}

export interface GithubResponse<T> {
  status: number;
  data: T;
  headers: Headers;
  rateLimit: GithubRateLimitInfo;
}

function formatGithubHttpError(
  status: number,
  detail: string,
  rateLimit: GithubRateLimitInfo,
  contextLabel?: string
): string {
  const prefix = contextLabel ? `${contextLabel} — ` : '';
  if (status === 401) {
    return `${prefix}Authentification GitHub refusée (HTTP 401) : jeton ou clé GitHub App invalide, révoqué ou expiré.`;
  }
  if (status === 403) {
    if (rateLimit.remaining === 0 && rateLimit.resetAt) {
      return `${prefix}Quota API GitHub épuisé (HTTP 403). Réinitialisation prévue à ${rateLimit.resetAt}.`;
    }
    if (/rate limit|secondary rate limit/i.test(detail)) {
      return `${prefix}Limite de débit GitHub atteinte (HTTP 403) : ${detail}`;
    }
    if (/workflow/i.test(detail)) {
      return `${prefix}Droit Workflows manquant (HTTP 403) : l'envoi de .github/workflows/*.yml est refusé sans la permission Workflows: Read and write (ou portée "workflow").`;
    }
    return `${prefix}Permissions GitHub insuffisantes (HTTP 403) : ${detail}`;
  }
  if (status === 404) {
    return `${prefix}Ressource GitHub introuvable ou invisible pour ce jeton (HTTP 404) : ${detail}`;
  }
  if (status === 422) {
    if (/already exists/i.test(detail)) {
      return `${prefix}Ressource GitHub déjà existante (HTTP 422) : ${detail}`;
    }
    return `${prefix}Validation GitHub refusée (HTTP 422) : ${detail}`;
  }
  return `${prefix}Erreur API GitHub (HTTP ${status}) : ${detail}`;
}

export async function githubRequest<T = unknown>(
  endpointOrUrl: string,
  options: GithubRequestOptions = {}
): Promise<GithubResponse<T>> {
  const fetchFn = options.fetchImpl || fetch;
  const method = options.method || 'GET';
  const timeoutMs = options.timeoutMs ?? 10000;
  const maxRetries = options.maxRetries ?? 2;
  const baseDelayMs = options.retryDelayBaseMs ?? 350;
  const url = endpointOrUrl.startsWith('https://')
    ? endpointOrUrl
    : `https://api.github.com${endpointOrUrl.startsWith('/') ? '' : '/'}${endpointOrUrl}`;

  let lastErr: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'SecOps-Git-Sync-Wilaya-Alger',
    };
    if (options.token) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    try {
      const res = await fetchFn(url, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });

      const rateLimit = parseRateLimitHeaders(res.headers);
      const rawText = await res.text().catch(() => '');
      let parsed: unknown = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = rawText;
        }
      }

      if (res.ok) {
        return {
          status: res.status,
          data: parsed as T,
          headers: res.headers,
          rateLimit,
        };
      }

      const bodyObj = (parsed && typeof parsed === 'object' ? parsed : {}) as {
        message?: string;
        errors?: Array<{ message?: string; code?: string; field?: string }>;
      };
      const rawDetail = sanitizeSecretText(
        bodyObj.errors?.[0]?.message || bodyObj.message || `HTTP ${res.status}`,
        options.token
      );

      const retryAfterHeader = res.headers.get('retry-after');
      const isSecondaryRateLimit =
        res.status === 429 ||
        (res.status === 403 && (Boolean(retryAfterHeader) || /secondary rate limit/i.test(rawDetail)));
      const shouldRetry = attempt < maxRetries && (res.status >= 500 || isSecondaryRateLimit);

      if (shouldRetry) {
        const retryAfterSec = retryAfterHeader && /^\d+$/.test(retryAfterHeader) ? Number(retryAfterHeader) : 0;
        const waitMs =
          retryAfterSec > 0
            ? Math.min(4000, retryAfterSec * 1000)
            : Math.min(3000, baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 80));
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }

      throw new GithubApiError(
        res.status,
        formatGithubHttpError(res.status, rawDetail, rateLimit),
        rateLimit,
        rawDetail
      );
    } catch (err) {
      if (err instanceof GithubApiError) {
        throw err;
      }
      lastErr = err;
      if (attempt < maxRetries) {
        const waitMs = Math.min(3000, baseDelayMs * Math.pow(2, attempt));
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
    }
  }

  const cleanMsg = sanitizeSecretText(
    lastErr instanceof Error ? lastErr.message : 'Erreur réseau vers api.github.com',
    options.token
  );
  throw new GithubApiError(0, `Connexion à GitHub impossible après ${maxRetries + 1} tentative(s) : ${cleanMsg}`);
}

interface CachedInstallationToken {
  cacheKey: string;
  token: string;
  expiresAtMs: number;
  permissions: Record<string, string>;
  accountLogin: string | null;
  accountType: string | null;
  appSlug?: string;
}

let cachedInstallationToken: CachedInstallationToken | null = null;

export function clearGithubAppTokenCache(): void {
  cachedInstallationToken = null;
}

export async function getInstallationAccessToken(options?: {
  appId?: string;
  installationId?: string;
  privateKeyPem?: string;
  fetchImpl?: typeof fetch;
  forceRefresh?: boolean;
}): Promise<{
  token: string;
  expiresAt: string;
  permissions: Record<string, string>;
  accountLogin: string | null;
  accountType: string | null;
  appSlug?: string;
}> {
  const stored = !options?.appId ? await getGithubAppSecrets() : null;
  const appId = options?.appId?.trim() || stored?.appId;
  const installationId = options?.installationId?.trim() || stored?.installationId;
  const privateKeyPem = options?.privateKeyPem?.trim() || stored?.privateKeyPem;

  if (!appId || !installationId || !privateKeyPem) {
    throw new Error('Configuration GitHub App incomplète.');
  }

  const cacheKey = `${appId}:${installationId}`;
  if (
    !options?.forceRefresh &&
    !options?.fetchImpl &&
    cachedInstallationToken &&
    cachedInstallationToken.cacheKey === cacheKey &&
    cachedInstallationToken.expiresAtMs - Date.now() > 120_000
  ) {
    return {
      token: cachedInstallationToken.token,
      expiresAt: new Date(cachedInstallationToken.expiresAtMs).toISOString(),
      permissions: cachedInstallationToken.permissions,
      accountLogin: cachedInstallationToken.accountLogin,
      accountType: cachedInstallationToken.accountType,
      appSlug: cachedInstallationToken.appSlug,
    };
  }

  const jwt = createGithubAppJwt(appId, privateKeyPem);
  const fetchImpl = options?.fetchImpl;

  // Read installation metadata (owner login, app_slug, permissions)
  const instRes = await githubRequest<{
    id?: number;
    app_slug?: string;
    account?: { login?: string; type?: string };
    permissions?: Record<string, string>;
  }>(`/app/installations/${encodeURIComponent(installationId)}`, {
    token: jwt,
    fetchImpl,
  }).catch(() => null);

  const tokenRes = await githubRequest<{
    token: string;
    expires_at: string;
    permissions?: Record<string, string>;
  }>(`/app/installations/${encodeURIComponent(installationId)}/access_tokens`, {
    method: 'POST',
    token: jwt,
    fetchImpl,
  });

  if (!tokenRes.data?.token) {
    throw new Error('GitHub App : jeton d’installation absent dans la réponse GitHub.');
  }

  const permissions = tokenRes.data.permissions || instRes?.data?.permissions || {};
  const accountLogin = instRes?.data?.account?.login || stored?.accountLogin || null;
  const accountType = instRes?.data?.account?.type || stored?.accountType || null;
  const appSlug = instRes?.data?.app_slug || stored?.appSlug;
  const expiresAtMs = tokenRes.data.expires_at
    ? new Date(tokenRes.data.expires_at).getTime()
    : Date.now() + 55 * 60_000;

  if (!options?.fetchImpl) {
    cachedInstallationToken = {
      cacheKey,
      token: tokenRes.data.token,
      expiresAtMs,
      permissions,
      accountLogin,
      accountType,
      appSlug,
    };
  }

  return {
    token: tokenRes.data.token,
    expiresAt: tokenRes.data.expires_at || new Date(expiresAtMs).toISOString(),
    permissions,
    accountLogin,
    accountType,
    appSlug,
  };
}

export async function configureAndVerifyGithubApp(input: {
  appId: string;
  installationId: string;
  privateKeyPem: string;
  webhookSecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<GithubVerificationReport> {
  const jwt = createGithubAppJwt(input.appId, input.privateKeyPem);
  const instRes = await githubRequest<{
    app_slug?: string;
    account?: { login?: string; type?: string };
    permissions?: Record<string, string>;
  }>(`/app/installations/${encodeURIComponent(input.installationId.trim())}`, {
    token: jwt,
    fetchImpl: input.fetchImpl,
  });

  const tok = await getInstallationAccessToken({
    appId: input.appId,
    installationId: input.installationId,
    privateKeyPem: input.privateKeyPem,
    fetchImpl: input.fetchImpl,
    forceRefresh: true,
  });

  await saveGithubAppConfig({
    appId: input.appId,
    installationId: input.installationId,
    privateKeyPem: input.privateKeyPem,
    webhookSecret: input.webhookSecret,
    appSlug: instRes.data.app_slug || tok.appSlug,
    accountLogin: instRes.data.account?.login || tok.accountLogin || undefined,
    accountType: instRes.data.account?.type || tok.accountType || undefined,
    permissions: tok.permissions,
  });

  clearGithubAppTokenCache();
  return verifyGithubCapabilities({ fetchImpl: input.fetchImpl });
}

export async function resolveGithubCredential(opts?: {
  explicitToken?: string;
  repoToken?: string;
  fetchImpl?: typeof fetch;
}): Promise<ResolvedGithubCredential | null> {
  if (opts?.explicitToken?.trim()) {
    const t = opts.explicitToken.trim();
    return {
      token: t,
      authMode: detectPatAuthMode(t, []),
      accountLogin: null,
    };
  }

  if (opts?.repoToken?.trim()) {
    const t = opts.repoToken.trim();
    return {
      token: t,
      authMode: detectPatAuthMode(t, []),
      accountLogin: null,
    };
  }

  const appCfg = await getGithubAppSecrets();
  if (appCfg) {
    const inst = await getInstallationAccessToken({ fetchImpl: opts?.fetchImpl });
    return {
      token: inst.token,
      authMode: 'github-app',
      accountLogin: inst.accountLogin,
      accountType: inst.accountType,
      installationId: appCfg.installationId,
      appSlug: inst.appSlug,
      permissions: inst.permissions,
    };
  }

  const storedPat = await getGlobalPat();
  if (storedPat) {
    return {
      token: storedPat,
      authMode: detectPatAuthMode(storedPat, []),
      accountLogin: null,
    };
  }

  const envPat = process.env.GITHUB_TOKEN?.trim();
  if (envPat) {
    return {
      token: envPat,
      authMode: detectPatAuthMode(envPat, []),
      accountLogin: null,
    };
  }

  return null;
}

export function evaluateGithubAppCapabilities(permissions: Record<string, string>): CapabilityCheckItem[] {
  const perm = (k: string) => (permissions[k] || '').toLowerCase();
  const hasWrite = (k: string) => ['write', 'admin'].includes(perm(k));

  return [
    {
      capability: 'administration',
      label: 'Administration',
      status: hasWrite('administration') ? 'granted' : 'missing',
      detail: hasWrite('administration')
        ? `Droit administration=${perm('administration')}`
        : 'Permission App "Administration: Read and write" requise (création dépôt, protection branches).',
    },
    {
      capability: 'contents',
      label: 'Contents',
      status: hasWrite('contents') ? 'granted' : 'missing',
      detail: hasWrite('contents')
        ? `Droit contents=${perm('contents')}`
        : 'Permission App "Contents: Read and write" requise (push du code source).',
    },
    {
      capability: 'workflows',
      label: 'Workflows',
      status: hasWrite('workflows') ? 'granted' : 'missing',
      detail: hasWrite('workflows')
        ? `Droit workflows=${perm('workflows')}`
        : 'Permission App "Workflows: Read and write" requise pour pousser .github/workflows/*.yml.',
    },
    {
      capability: 'secrets',
      label: 'Secrets',
      status: hasWrite('secrets') ? 'granted' : 'missing',
      detail: hasWrite('secrets')
        ? `Droit secrets=${perm('secrets')}`
        : 'Permission App "Secrets: Read and write" requise pour configurer les secrets GitHub Actions.',
    },
    {
      capability: 'webhooks',
      label: 'Webhooks',
      status: hasWrite('repository_hooks') || hasWrite('webhooks') ? 'granted' : 'missing',
      detail:
        hasWrite('repository_hooks') || hasWrite('webhooks')
          ? `Droit repository_hooks=${perm('repository_hooks') || perm('webhooks')}`
          : 'Permission App "Webhooks: Read and write" (repository_hooks) requise.',
    },
  ];
}

export function evaluateClassicPatCapabilities(scopes: string[]): CapabilityCheckItem[] {
  const set = new Set(scopes.map((s) => s.trim().toLowerCase()));
  const hasRepo = set.has('repo') || set.has('public_repo');
  const hasWorkflow = set.has('workflow');
  const hasHook = set.has('repo') || set.has('admin:repo_hook') || set.has('write:repo_hook');

  return [
    {
      capability: 'administration',
      label: 'Administration',
      status: hasRepo ? 'granted' : 'missing',
      detail: hasRepo ? 'Couvert par la portée "repo"' : 'Portée PAT "repo" requise.',
    },
    {
      capability: 'contents',
      label: 'Contents',
      status: hasRepo ? 'granted' : 'missing',
      detail: hasRepo ? 'Couvert par la portée "repo"' : 'Portée PAT "repo" requise.',
    },
    {
      capability: 'workflows',
      label: 'Workflows',
      status: hasWorkflow ? 'granted' : 'missing',
      detail: hasWorkflow
        ? 'Portée "workflow" présente (.github/workflows/* autorisé)'
        : 'Droit manquant : portée "workflow" requise pour pousser .github/workflows/*.yml.',
    },
    {
      capability: 'secrets',
      label: 'Secrets',
      status: hasRepo ? 'granted' : 'missing',
      detail: hasRepo ? 'Couvert par la portée "repo"' : 'Portée PAT "repo" requise.',
    },
    {
      capability: 'webhooks',
      label: 'Webhooks',
      status: hasHook ? 'granted' : 'missing',
      detail: hasHook
        ? 'Couvert par "repo" ou "admin:repo_hook"'
        : 'Portée "repo" ou "admin:repo_hook" requise.',
    },
  ];
}

export function evaluateFineGrainedPatCapabilities(): CapabilityCheckItem[] {
  return [
    {
      capability: 'administration',
      label: 'Administration',
      status: 'unknown',
      detail: 'Fine-grained PAT : vérifier "Administration: Read and write" dans les paramètres du jeton.',
    },
    {
      capability: 'contents',
      label: 'Contents',
      status: 'unknown',
      detail: 'Fine-grained PAT : vérifier "Contents: Read and write".',
    },
    {
      capability: 'workflows',
      label: 'Workflows',
      status: 'unknown',
      detail: 'Fine-grained PAT : vérifier "Workflows: Read and write" pour .github/workflows/*.',
    },
    {
      capability: 'secrets',
      label: 'Secrets',
      status: 'unknown',
      detail: 'Fine-grained PAT : vérifier "Secrets: Read and write" + "Environments: Read and write".',
    },
    {
      capability: 'webhooks',
      label: 'Webhooks',
      status: 'unknown',
      detail: 'Fine-grained PAT : vérifier "Webhooks: Read and write".',
    },
  ];
}

export async function verifyGithubCapabilities(input?: {
  token?: string;
  org?: string;
  fetchImpl?: typeof fetch;
}): Promise<GithubVerificationReport> {
  const emptyReport = (message: string, authMode: GithubAuthMode = 'none'): GithubVerificationReport => ({
    valid: false,
    authMode,
    username: null,
    accountLogin: null,
    scopes: [],
    orgs: [],
    orgAccessible: null,
    capabilities: [],
    missingCapabilities: [],
    rateLimit: { limit: null, remaining: null, resetAt: null },
    message,
  });

  let cred: ResolvedGithubCredential | null = null;
  try {
    cred = await resolveGithubCredential({
      explicitToken: input?.token,
      fetchImpl: input?.fetchImpl,
    });
  } catch (err) {
    return emptyReport(
      err instanceof Error ? sanitizeSecretText(err.message, input?.token) : 'Erreur configuration GitHub App.',
      'github-app'
    );
  }

  if (!cred) {
    return emptyReport(
      'Aucune GitHub App configurée ni jeton PAT fourni (GITHUB_TOKEN absent).'
    );
  }

  const cleanOrg = input?.org?.trim().replace(/^@/, '') || '';

  if (cred.authMode === 'github-app') {
    const capabilities = evaluateGithubAppCapabilities(cred.permissions || {});
    const missingCapabilities = capabilities
      .filter((c) => c.status === 'missing')
      .map((c) => c.capability);

    let orgAccessible: boolean | null = null;
    if (cleanOrg) {
      if (cred.accountLogin && cleanOrg.toLowerCase() === cred.accountLogin.toLowerCase()) {
        orgAccessible = true;
      } else {
        try {
          await githubRequest(`/orgs/${encodeURIComponent(cleanOrg)}`, {
            token: cred.token,
            fetchImpl: input?.fetchImpl,
          });
          orgAccessible = true;
        } catch {
          orgAccessible = false;
        }
      }
    }

    const rateRes = await githubRequest<{ rate?: { limit: number; remaining: number; reset: number } }>(
      '/rate_limit',
      { token: cred.token, fetchImpl: input?.fetchImpl }
    ).catch(() => null);

    const rateLimit: GithubRateLimitInfo = rateRes?.rateLimit || { limit: null, remaining: null, resetAt: null };
    const missingLabels = capabilities.filter((c) => c.status === 'missing').map((c) => c.label);

    return {
      valid: missingCapabilities.length === 0 && orgAccessible !== false,
      authMode: 'github-app',
      username: cred.accountLogin,
      accountLogin: cred.accountLogin,
      appSlug: cred.appSlug,
      installationId: cred.installationId,
      scopes: Object.entries(cred.permissions || {}).map(([k, v]) => `${k}:${v}`),
      orgs: cred.accountLogin ? [cred.accountLogin] : [],
      orgAccessible,
      capabilities,
      missingCapabilities,
      rateLimit,
      message:
        orgAccessible === false
          ? `GitHub App @${cred.appSlug || cred.installationId} installée sur @${cred.accountLogin}, mais l'organisation "${cleanOrg}" n'est pas couverte.`
          : missingLabels.length > 0
          ? `GitHub App connectée (@${cred.accountLogin || 'installation'}), droits manquants : ${missingLabels.join(', ')}.`
          : `GitHub App vérifiée (@${cred.accountLogin || cred.installationId}) · 5/5 permissions validées.`,
    };
  }

  // PAT verification (Classic or Fine-grained)
  try {
    const userRes = await githubRequest<{ login?: string }>('/user', {
      token: cred.token,
      fetchImpl: input?.fetchImpl,
    });
    const username = typeof userRes.data?.login === 'string' ? userRes.data.login : null;
    const scopesHeader = userRes.headers.get('x-oauth-scopes') || '';
    const scopes = scopesHeader
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const authMode = detectPatAuthMode(cred.token, scopes);

    let orgs: string[] = [];
    const orgRes = await githubRequest<Array<{ login?: string }>>('/user/orgs?per_page=30', {
      token: cred.token,
      fetchImpl: input?.fetchImpl,
    }).catch(() => null);
    if (orgRes && Array.isArray(orgRes.data)) {
      orgs = orgRes.data.map((o) => o.login || '').filter(Boolean);
    }

    let orgAccessible: boolean | null = null;
    if (cleanOrg) {
      if (username && cleanOrg.toLowerCase() === username.toLowerCase()) {
        orgAccessible = true;
      } else {
        try {
          await githubRequest(`/orgs/${encodeURIComponent(cleanOrg)}`, {
            token: cred.token,
            fetchImpl: input?.fetchImpl,
          });
          orgAccessible = true;
        } catch {
          orgAccessible = false;
        }
      }
    }

    const capabilities =
      authMode === 'classic-pat'
        ? evaluateClassicPatCapabilities(scopes)
        : evaluateFineGrainedPatCapabilities();
    const missingCapabilities = capabilities
      .filter((c) => c.status === 'missing')
      .map((c) => c.capability);
    const missingLabels = capabilities.filter((c) => c.status === 'missing').map((c) => c.label);

    let message = `Connexion GitHub vérifiée (@${username || 'compte'} · ${authMode === 'classic-pat' ? 'Classic PAT' : 'Fine-grained PAT'})`;
    if (orgAccessible === false) {
      message = `Connecté en tant que @${username || 'github'}, mais l'organisation "${cleanOrg}" est introuvable ou inaccessible.`;
    } else if (missingLabels.length > 0) {
      message += ` — Droit(s) manquant(s) : ${missingLabels.join(', ')} (portée "workflow" obligatoire pour .github/workflows/*).`;
    } else if (scopes.length > 0) {
      message += ` · Portées : ${scopes.join(', ')}.`;
    }

    return {
      valid: missingCapabilities.length === 0 && orgAccessible !== false,
      authMode,
      username,
      accountLogin: username,
      scopes,
      orgs,
      orgAccessible,
      capabilities,
      missingCapabilities,
      rateLimit: userRes.rateLimit,
      message,
    };
  } catch (err) {
    return {
      ...emptyReport(
        err instanceof Error ? sanitizeSecretText(err.message, cred.token) : 'Erreur vérification GitHub',
        cred.authMode
      ),
      rateLimit: err instanceof GithubApiError ? err.rateLimit : { limit: null, remaining: null, resetAt: null },
    };
  }
}

/**
 * Encrypts a secret value using libsodium sealed box against the repository Actions public key.
 * Spec: https://docs.github.com/en/rest/actions/secrets#create-or-update-a-repository-secret
 */
export async function encryptActionsSecretValue(publicKeyBase64: string, secretValue: string): Promise<string> {
  await sodium.ready;
  const binKey = sodium.from_base64(publicKeyBase64, sodium.base64_variants.ORIGINAL);
  const binSec = sodium.from_string(secretValue);
  const encryptedBytes = sodium.crypto_box_seal(binSec, binKey);
  return sodium.to_base64(encryptedBytes, sodium.base64_variants.ORIGINAL);
}

export async function getRepositoryPublicKey(
  ownerRepo: string,
  token: string,
  fetchImpl?: typeof fetch
): Promise<{ key_id: string; key: string }> {
  const res = await githubRequest<{ key_id: string; key: string }>(
    `/repos/${ownerRepo}/actions/secrets/public-key`,
    { token, fetchImpl }
  );
  if (!res.data?.key_id || !res.data?.key) {
    throw new Error(`Clé publique Actions introuvable pour ${ownerRepo}.`);
  }
  return res.data;
}

export async function upsertRepoEnvironment(
  ownerRepo: string,
  envName: string,
  token: string,
  fetchImpl?: typeof fetch
): Promise<void> {
  await githubRequest(`/repos/${ownerRepo}/environments/${encodeURIComponent(envName)}`, {
    method: 'PUT',
    token,
    body: { wait_timer: 0, prevent_self_review: false },
    fetchImpl,
  });
}

export async function upsertRepoActionVariable(
  ownerRepo: string,
  name: string,
  value: string,
  token: string,
  fetchImpl?: typeof fetch
): Promise<void> {
  const cleanName = name.trim().toUpperCase();
  try {
    await githubRequest(`/repos/${ownerRepo}/actions/variables/${encodeURIComponent(cleanName)}`, {
      method: 'PATCH',
      token,
      body: { name: cleanName, value },
      fetchImpl,
    });
  } catch (err) {
    if (err instanceof GithubApiError && err.status === 404) {
      await githubRequest(`/repos/${ownerRepo}/actions/variables`, {
        method: 'POST',
        token,
        body: { name: cleanName, value },
        fetchImpl,
      });
      return;
    }
    throw err;
  }
}

export async function upsertRepoActionSecret(
  ownerRepo: string,
  secretName: string,
  secretValue: string,
  token: string,
  publicKey?: { key_id: string; key: string },
  fetchImpl?: typeof fetch
): Promise<void> {
  const pk = publicKey || (await getRepositoryPublicKey(ownerRepo, token, fetchImpl));
  const encryptedValue = await encryptActionsSecretValue(pk.key, secretValue);
  await githubRequest(
    `/repos/${ownerRepo}/actions/secrets/${encodeURIComponent(secretName.trim().toUpperCase())}`,
    {
      method: 'PUT',
      token,
      body: {
        encrypted_value: encryptedValue,
        key_id: pk.key_id,
      },
      fetchImpl,
    }
  );
}

export async function ensureAndTestRepoWebhook(opts: {
  ownerRepo: string;
  webhookUrl: string;
  webhookSecret: string;
  token: string;
  events?: string[];
  fetchImpl?: typeof fetch;
}): Promise<{
  hookId: number;
  created: boolean;
  pingOk: boolean;
  deliveryStatus: string;
}> {
  const events = opts.events || ['push', 'pull_request'];
  const existingRes = await githubRequest<
    Array<{ id: number; config?: { url?: string }; active?: boolean }>
  >(`/repos/${opts.ownerRepo}/hooks`, { token: opts.token, fetchImpl: opts.fetchImpl });

  const existing = Array.isArray(existingRes.data)
    ? existingRes.data.find((h) => h.config?.url === opts.webhookUrl)
    : undefined;

  let hookId: number;
  let created = false;

  if (existing) {
    hookId = existing.id;
    await githubRequest(`/repos/${opts.ownerRepo}/hooks/${hookId}`, {
      method: 'PATCH',
      token: opts.token,
      body: {
        active: true,
        events,
        config: {
          url: opts.webhookUrl,
          content_type: 'json',
          secret: opts.webhookSecret,
          insecure_ssl: '0',
        },
      },
      fetchImpl: opts.fetchImpl,
    });
  } else {
    const createRes = await githubRequest<{ id: number }>(`/repos/${opts.ownerRepo}/hooks`, {
      method: 'POST',
      token: opts.token,
      body: {
        name: 'web',
        active: true,
        events,
        config: {
          url: opts.webhookUrl,
          content_type: 'json',
          secret: opts.webhookSecret,
          insecure_ssl: '0',
        },
      },
      fetchImpl: opts.fetchImpl,
    });
    hookId = createRes.data.id;
    created = true;
  }

  let pingOk = false;
  let deliveryStatus = 'Ping envoyé';
  try {
    await githubRequest(`/repos/${opts.ownerRepo}/hooks/${hookId}/pings`, {
      method: 'POST',
      token: opts.token,
      fetchImpl: opts.fetchImpl,
    });
    const deliveriesRes = await githubRequest<
      Array<{ status_code?: number; status?: string; redelivery?: boolean }>
    >(`/repos/${opts.ownerRepo}/hooks/${hookId}/deliveries?per_page=1`, {
      token: opts.token,
      fetchImpl: opts.fetchImpl,
    }).catch(() => null);
    const latest = deliveriesRes?.data?.[0];
    if (latest) {
      pingOk = Boolean(latest.status_code && latest.status_code >= 200 && latest.status_code < 400);
      deliveryStatus = `Dernière livraison HTTP ${latest.status_code || '?'} (${latest.status || 'enregistrée'})`;
    } else {
      pingOk = true;
      deliveryStatus = 'Webhook enregistré et ping déclenché (livraison asynchrone GitHub).';
    }
  } catch (err) {
    pingOk = false;
    deliveryStatus = err instanceof Error ? err.message : 'Échec du ping webhook';
  }

  return { hookId, created, pingOk, deliveryStatus };
}

export async function applyRepoBranchProtection(opts: {
  ownerRepo: string;
  branch: string;
  requiredChecks?: string[];
  token: string;
  fetchImpl?: typeof fetch;
}): Promise<{ applied: boolean; warning?: string }> {
  const contexts = opts.requiredChecks && opts.requiredChecks.length > 0
    ? opts.requiredChecks
    : ['qualite-et-tests'];

  try {
    await githubRequest(
      `/repos/${opts.ownerRepo}/branches/${encodeURIComponent(opts.branch)}/protection`,
      {
        method: 'PUT',
        token: opts.token,
        body: {
          required_status_checks: {
            strict: true,
            contexts,
          },
          enforce_admins: true,
          required_pull_request_reviews: {
            dismiss_stale_reviews: true,
            require_code_owner_reviews: true,
            required_approving_review_count: 1,
          },
          restrictions: null,
        },
        fetchImpl: opts.fetchImpl,
      }
    );
    return { applied: true };
  } catch (err) {
    if (err instanceof GithubApiError && (err.status === 403 || err.status === 404 || err.status === 422)) {
      return {
        applied: false,
        warning: `Protection de branche non appliquée sur "${opts.branch}" (HTTP ${err.status} : ${err.rawMessage || 'plan GitHub gratuit sur dépôt privé ou droits administration manquants'}). CODEOWNERS reste versionné dans le dépôt.`,
      };
    }
    throw err;
  }
}

export async function setGithubDefaultBranch(opts: {
  ownerRepo: string;
  branch: string;
  token: string;
  fetchImpl?: typeof fetch;
}): Promise<{ applied: boolean; warning?: string }> {
  try {
    await githubRequest(`/repos/${opts.ownerRepo}`, {
      method: 'PATCH',
      token: opts.token,
      body: { default_branch: opts.branch },
      fetchImpl: opts.fetchImpl,
    });
    return { applied: true };
  } catch (err) {
    if (err instanceof GithubApiError && (err.status === 403 || err.status === 404 || err.status === 422)) {
      return {
        applied: false,
        warning: `Branche par défaut "${opts.branch}" non définie sur GitHub (HTTP ${err.status} : ${err.rawMessage || 'droits insuffisants'}). Vous pouvez relancer l’étape plus tard.`,
      };
    }
    throw err;
  }
}

export async function checkGithubRepoAvailable(
  owner: string,
  repoSlug: string,
  token: string,
  fetchImpl?: typeof fetch
): Promise<{ available: boolean; fullName: string }> {
  const fullName = `${owner}/${repoSlug}`;
  try {
    await githubRequest(`/repos/${fullName}`, { token, fetchImpl });
    return { available: false, fullName };
  } catch (err) {
    if (err instanceof GithubApiError && err.status === 404) {
      return { available: true, fullName };
    }
    throw err;
  }
}
