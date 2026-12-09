import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const WORKSPACES_ROOT = path.resolve(process.cwd(), '.git-sync-workspaces');
const AUTH_FILE = path.join(WORKSPACES_ROOT, 'auth.json');

// Ephemeral CSPRNG fallback when SESSION_SECRET env var is not configured
const RUNTIME_SESSION_SECRET = crypto.randomBytes(32);

function getSessionSecret(): Buffer {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return RUNTIME_SESSION_SECRET;
}

interface StoredCredential {
  username: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

interface SessionPayload {
  sub: string;
  jti: string;
  iat: number;
  exp: number;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const revokedJtis = new Set<string>();

// In-memory brute-force rate limiter keyed by client IP
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 8;
const failedAttempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(clientKey: string): void {
  const now = Date.now();
  const record = failedAttempts.get(clientKey);
  if (!record) return;
  if (now > record.resetAt) {
    failedAttempts.delete(clientKey);
    return;
  }
  if (record.count >= MAX_FAILED_ATTEMPTS) {
    const minutesLeft = Math.max(1, Math.ceil((record.resetAt - now) / 60000));
    throw new Error(
      `Trop de tentatives échouées. Réessayez dans ${minutesLeft} minute${minutesLeft > 1 ? 's' : ''}.`
    );
  }
}

function recordFailure(clientKey: string): void {
  const now = Date.now();
  const existing = failedAttempts.get(clientKey);
  if (!existing || now > existing.resetAt) {
    failedAttempts.set(clientKey, { count: 1, resetAt: now + RATE_WINDOW_MS });
  } else {
    existing.count += 1;
  }
}

function clearFailures(clientKey: string): void {
  failedAttempts.delete(clientKey);
}

function hashPassword(password: string, saltHex: string): Buffer {
  return crypto.scryptSync(password, saltHex, 64, { N: 16384, r: 8, p: 1 });
}

function timingSafeEqualUtf8(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

async function readStoredCredential(): Promise<StoredCredential | null> {
  try {
    const raw = await fs.readFile(AUTH_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StoredCredential>;
    if (
      typeof parsed.username === 'string' &&
      typeof parsed.salt === 'string' &&
      typeof parsed.passwordHash === 'string'
    ) {
      return parsed as StoredCredential;
    }
    return null;
  } catch {
    return null;
  }
}

function getEnvCredential(): { username: string; password: string } | null {
  const password = process.env.ADMIN_PASSWORD?.trim();
  if (!password) return null;
  const username = process.env.ADMIN_USERNAME?.trim() || 'admin';
  return { username, password };
}

export async function getAuthStatus(): Promise<{
  initialized: boolean;
  envManaged: boolean;
  usernameHint?: string;
}> {
  const envCred = getEnvCredential();
  if (envCred) {
    return {
      initialized: true,
      envManaged: true,
      usernameHint: envCred.username,
    };
  }
  const stored = await readStoredCredential();
  if (stored) {
    return {
      initialized: true,
      envManaged: false,
      usernameHint: stored.username,
    };
  }
  return {
    initialized: false,
    envManaged: false,
  };
}

export function issueSessionToken(username: string): string {
  const now = Date.now();
  const payload: SessionPayload = {
    sub: username,
    jti: crypto.randomUUID(),
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');

  const sigBufA = Buffer.from(providedSig, 'utf-8');
  const sigBufB = Buffer.from(expectedSig, 'utf-8');
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf-8')
    ) as SessionPayload;
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.jti !== 'string' ||
      typeof payload.exp !== 'number'
    ) {
      return null;
    }
    if (Date.now() > payload.exp) return null;
    if (revokedJtis.has(payload.jti)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string | undefined | null): void {
  const payload = verifySessionToken(token);
  if (payload) {
    revokedJtis.add(payload.jti);
    if (revokedJtis.size > 5000) {
      revokedJtis.clear();
    }
  }
}

export async function setupInitialOperator(
  rawUsername: string,
  rawPassword: string
): Promise<{ token: string; username: string }> {
  const envCred = getEnvCredential();
  if (envCred) {
    throw new Error('Les identifiants sont déjà configurés via les variables serveur.');
  }

  const existing = await readStoredCredential();
  if (existing) {
    throw new Error('Le compte opérateur est déjà initialisé.');
  }

  const username = rawUsername.trim();
  if (!/^[a-zA-Z0-9._@-]{3,48}$/.test(username)) {
    throw new Error(
      'Identifiant invalide (3 à 48 caractères : lettres, chiffres, ., _, -, @).'
    );
  }
  if (rawPassword.length < 8 || rawPassword.length > 128) {
    throw new Error('Le mot de passe doit contenir entre 8 et 128 caractères.');
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const derived = hashPassword(rawPassword, salt).toString('hex');
  const record: StoredCredential = {
    username,
    salt,
    passwordHash: derived,
    createdAt: new Date().toISOString(),
  };

  await fs.mkdir(WORKSPACES_ROOT, { recursive: true });
  // Exclusive create ('wx') prevents TOCTOU race conditions on first-run bootstrap
  await fs.writeFile(AUTH_FILE, JSON.stringify(record, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
    flag: 'wx',
  });

  return {
    token: issueSessionToken(username),
    username,
  };
}

export async function authenticateOperator(
  rawUsername: string,
  rawPassword: string,
  clientKey: string
): Promise<{ token: string; username: string }> {
  checkRateLimit(clientKey);

  const username = rawUsername.trim();
  if (!username || !rawPassword) {
    recordFailure(clientKey);
    throw new Error('Identifiant et mot de passe requis.');
  }

  const envCred = getEnvCredential();
  if (envCred) {
    const userOk = timingSafeEqualUtf8(username, envCred.username);
    const passOk = timingSafeEqualUtf8(rawPassword, envCred.password);
    if (!userOk || !passOk) {
      recordFailure(clientKey);
      throw new Error('Identifiant ou mot de passe incorrect.');
    }
    clearFailures(clientKey);
    return {
      token: issueSessionToken(envCred.username),
      username: envCred.username,
    };
  }

  const stored = await readStoredCredential();
  if (!stored) {
    throw new Error('Aucun opérateur configuré. Effectuez la configuration initiale.');
  }

  const userOk = timingSafeEqualUtf8(username, stored.username);
  const candidateHash = hashPassword(rawPassword, stored.salt);
  const expectedHash = Buffer.from(stored.passwordHash, 'hex');
  const passOk =
    candidateHash.length === expectedHash.length &&
    crypto.timingSafeEqual(candidateHash, expectedHash);

  if (!userOk || !passOk) {
    recordFailure(clientKey);
    throw new Error('Identifiant ou mot de passe incorrect.');
  }

  clearFailures(clientKey);
  return {
    token: issueSessionToken(stored.username),
    username: stored.username,
  };
}
