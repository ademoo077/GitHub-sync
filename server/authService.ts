import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  atomicWriteJson,
  exclusiveCreateJson,
  safeReadJson,
  withFileLock,
} from './storageEngine.ts';

export type OperatorRole = 'secops-lead' | 'backend-dev' | 'frontend-dev' | 'cellule-lead';

function isValidOperatorRole(role: unknown): role is OperatorRole {
  return (
    role === 'secops-lead' ||
    role === 'backend-dev' ||
    role === 'frontend-dev' ||
    role === 'cellule-lead'
  );
}

export function normalizeOperatorRole(role: unknown): OperatorRole {
  if (role === 'secops-lead') return 'secops-lead';
  if (role === 'frontend-dev') return 'frontend-dev';
  if (role === 'cellule-lead') return 'cellule-lead';
  return 'backend-dev';
}

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getLegacyAuthFile(): string {
  return path.join(getWorkspacesRoot(), 'auth.json');
}

function getUsersFile(): string {
  return path.join(getWorkspacesRoot(), 'users.json');
}

function getSecurityStateFile(): string {
  return path.join(getWorkspacesRoot(), '_security', 'auth-security-state.json');
}

// Ephemeral CSPRNG fallback when SESSION_SECRET env var is not configured
const RUNTIME_SESSION_SECRET = crypto.randomBytes(32);

function getSessionSecret(): Buffer {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return RUNTIME_SESSION_SECRET;
}

interface LegacyStoredCredential {
  username: string;
  salt: string;
  passwordHash: string;
  createdAt: string;
}

interface StoredUserRecord {
  id: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  salt: string;
  passwordHash: string;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface TeamUserView {
  id: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  envManaged?: boolean;
}

export interface SessionPayload {
  sub: string;
  role: OperatorRole;
  displayName: string;
  jti: string;
  iat: number;
  exp: number;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const revokedJtis = new Map<string, number>(); // jti -> expiryMs
const userTokenInvalidBefore = new Map<string, number>();

// Persistent brute-force rate limiter keyed by client IP
const RATE_WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 8;
const failedAttempts = new Map<string, { count: number; resetAt: number }>();

interface PersistedSecurityState {
  revokedJtis: Record<string, number>;
  userTokenInvalidBefore: Record<string, number>;
  failedAttempts: Record<string, { count: number; resetAt: number }>;
  updatedAt: string;
}

let securityStateLoadedRoot: string | null = null;
let securityStateLoadPromise: Promise<void> | null = null;
let securityStatePersistQueue: Promise<void> = Promise.resolve();

function pruneSecurityMaps(now = Date.now()): void {
  for (const [jti, exp] of revokedJtis.entries()) {
    if (exp <= now) revokedJtis.delete(jti);
  }
  const invalidCutoff = now - SESSION_TTL_MS * 2;
  for (const [user, minIat] of userTokenInvalidBefore.entries()) {
    if (minIat < invalidCutoff) userTokenInvalidBefore.delete(user);
  }
  for (const [key, entry] of failedAttempts.entries()) {
    if (entry.resetAt <= now) failedAttempts.delete(key);
  }
}

export async function initAuthSecurityState(forceReload = false): Promise<void> {
  const root = getWorkspacesRoot();
  if (!forceReload && securityStateLoadedRoot === root) return;
  if (!forceReload && securityStateLoadPromise) return securityStateLoadPromise;

  const task = (async () => {
    const state = await safeReadJson<Partial<PersistedSecurityState>>(getSecurityStateFile(), {});
    revokedJtis.clear();
    userTokenInvalidBefore.clear();
    failedAttempts.clear();

    const now = Date.now();
    if (state.revokedJtis && typeof state.revokedJtis === 'object') {
      for (const [jti, exp] of Object.entries(state.revokedJtis)) {
        if (typeof exp === 'number' && exp > now) {
          revokedJtis.set(jti, exp);
        }
      }
    }
    if (state.userTokenInvalidBefore && typeof state.userTokenInvalidBefore === 'object') {
      const cutoff = now - SESSION_TTL_MS * 2;
      for (const [user, minIat] of Object.entries(state.userTokenInvalidBefore)) {
        if (typeof minIat === 'number' && minIat >= cutoff) {
          userTokenInvalidBefore.set(user, minIat);
        }
      }
    }
    if (state.failedAttempts && typeof state.failedAttempts === 'object') {
      for (const [key, entry] of Object.entries(state.failedAttempts)) {
        if (
          entry &&
          typeof entry.count === 'number' &&
          typeof entry.resetAt === 'number' &&
          entry.resetAt > now
        ) {
          failedAttempts.set(key, { count: entry.count, resetAt: entry.resetAt });
        }
      }
    }
    securityStateLoadedRoot = root;
  })().finally(() => {
    securityStateLoadPromise = null;
  });

  securityStateLoadPromise = task;
  return task;
}

function schedulePersistSecurityState(): void {
  const targetFile = getSecurityStateFile();
  const snapshot: PersistedSecurityState = (() => {
    pruneSecurityMaps();
    return {
      revokedJtis: Object.fromEntries(revokedJtis.entries()),
      userTokenInvalidBefore: Object.fromEntries(userTokenInvalidBefore.entries()),
      failedAttempts: Object.fromEntries(failedAttempts.entries()),
      updatedAt: new Date().toISOString(),
    };
  })();

  securityStatePersistQueue = securityStatePersistQueue
    .then(() =>
      atomicWriteJson(targetFile, snapshot, { mode: 0o600, keepBackup: true }).catch(() => {})
    )
    .catch(() => {});
}

export async function flushAuthSecurityState(): Promise<void> {
  await securityStatePersistQueue;
}

function checkRateLimit(clientKey: string): void {
  const now = Date.now();
  const record = failedAttempts.get(clientKey);
  if (!record) return;
  if (now > record.resetAt) {
    failedAttempts.delete(clientKey);
    schedulePersistSecurityState();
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
  schedulePersistSecurityState();
}

function clearFailures(clientKey: string): void {
  if (failedAttempts.delete(clientKey)) {
    schedulePersistSecurityState();
  }
}

function hashPassword(password: string, saltHex: string): Buffer {
  return crypto.scryptSync(password, saltHex, 64, { N: 16384, r: 8, p: 1 });
}

function timingSafeEqualUtf8(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function getEnvCredential(): { username: string; password: string } | null {
  const password = process.env.ADMIN_PASSWORD?.trim();
  if (!password) return null;
  const username = process.env.ADMIN_USERNAME?.trim() || 'admin';
  return { username, password };
}

async function readLegacyCredential(): Promise<LegacyStoredCredential | null> {
  try {
    const raw = await fs.readFile(getLegacyAuthFile(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<LegacyStoredCredential>;
    if (
      typeof parsed.username === 'string' &&
      typeof parsed.salt === 'string' &&
      typeof parsed.passwordHash === 'string'
    ) {
      return parsed as LegacyStoredCredential;
    }
    return null;
  } catch {
    return null;
  }
}

async function readUsers(): Promise<StoredUserRecord[]> {
  try {
    const parsed = await safeReadJson<unknown>(getUsersFile(), null);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (u): u is StoredUserRecord =>
          Boolean(u) &&
          typeof u.id === 'string' &&
          typeof u.username === 'string' &&
          typeof u.salt === 'string' &&
          typeof u.passwordHash === 'string' &&
          isValidOperatorRole(u.role)
      );
    }
  } catch {
    // Fall through to legacy migration
  }
  // Check for legacy single-user auth.json and migrate seamlessly as secops-lead
  const legacy = await readLegacyCredential();
  if (legacy) {
    const migrated: StoredUserRecord = {
      id: 'user-lead-primary',
      username: legacy.username,
      displayName: legacy.username,
      role: 'secops-lead',
      salt: legacy.salt,
      passwordHash: legacy.passwordHash,
      active: true,
      createdAt: legacy.createdAt || new Date().toISOString(),
      lastLoginAt: null,
    };
    await writeUsers([migrated]).catch(() => {});
    return [migrated];
  }
  return [];
}

async function writeUsers(users: StoredUserRecord[]): Promise<void> {
  await atomicWriteJson(getUsersFile(), users, {
    mode: 0o600,
    keepBackup: true,
  });
}

function toUserView(u: StoredUserRecord): TeamUserView {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    active: u.active,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
  };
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
  const users = await readUsers();
  if (users.length > 0) {
    const lead = users.find((u) => u.role === 'secops-lead' && u.active) || users[0];
    return {
      initialized: true,
      envManaged: false,
      usernameHint: lead?.username,
    };
  }
  return {
    initialized: false,
    envManaged: false,
  };
}

export function issueSessionToken(
  username: string,
  role: OperatorRole,
  displayName: string
): string {
  const now = Date.now();
  const payload: SessionPayload = {
    sub: username,
    role,
    displayName: displayName || username,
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
    ) as Partial<SessionPayload>;
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.jti !== 'string' ||
      typeof payload.exp !== 'number' ||
      typeof payload.iat !== 'number' ||
      !isValidOperatorRole(payload.role)
    ) {
      return null;
    }
    if (Date.now() > payload.exp) return null;
    if (revokedJtis.has(payload.jti)) return null;
    const minIat = userTokenInvalidBefore.get(payload.sub.toLowerCase());
    if (minIat && payload.iat < minIat) return null;

    return {
      sub: payload.sub,
      role: payload.role,
      displayName: typeof payload.displayName === 'string' ? payload.displayName : payload.sub,
      jti: payload.jti,
      iat: payload.iat,
      exp: payload.exp,
    };
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string | undefined | null): void {
  const payload = verifySessionToken(token);
  if (payload) {
    revokedJtis.set(payload.jti, payload.exp);
    if (revokedJtis.size > 5000) {
      pruneSecurityMaps();
    }
    schedulePersistSecurityState();
  }
}

function validateUsername(raw: string): string {
  const username = raw.trim();
  if (!/^[a-zA-Z0-9._@-]{3,48}$/.test(username)) {
    throw new Error(
      'Identifiant invalide (3 à 48 caractères : lettres, chiffres, ., _, -, @).'
    );
  }
  return username;
}

function validatePassword(raw: string): string {
  if (typeof raw !== 'string' || raw.length < 8 || raw.length > 128) {
    throw new Error('Le mot de passe doit contenir entre 8 et 128 caractères.');
  }
  return raw;
}

export async function setupInitialOperator(
  rawUsername: string,
  rawPassword: string
): Promise<{ token: string; username: string; role: OperatorRole; displayName: string }> {
  const envCred = getEnvCredential();
  if (envCred) {
    throw new Error('Les identifiants sont déjà configurés via les variables serveur.');
  }

  const existing = await readUsers();
  if (existing.length > 0) {
    throw new Error('Le compte Responsable SecOps est déjà initialisé.');
  }

  const username = validateUsername(rawUsername);
  const password = validatePassword(rawPassword);

  const salt = crypto.randomBytes(16).toString('hex');
  const derived = hashPassword(password, salt).toString('hex');
  const record: StoredUserRecord = {
    id: 'user-lead-primary',
    username,
    displayName: username,
    role: 'secops-lead',
    salt,
    passwordHash: derived,
    active: true,
    createdAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
  };

  // Exclusive create ('wx') prevents TOCTOU race conditions on first-run bootstrap
  await exclusiveCreateJson(getUsersFile(), [record], 0o600);

  return {
    token: issueSessionToken(username, 'secops-lead', username),
    username,
    role: 'secops-lead',
    displayName: username,
  };
}

export async function authenticateOperator(
  rawUsername: string,
  rawPassword: string,
  clientKey: string
): Promise<{ token: string; username: string; role: OperatorRole; displayName: string }> {
  await initAuthSecurityState();
  checkRateLimit(clientKey);

  const username = rawUsername.trim();
  if (!username || !rawPassword) {
    recordFailure(clientKey);
    throw new Error('Identifiant et mot de passe requis.');
  }

  // 1. Check env-managed primary secops-lead account if configured
  const envCred = getEnvCredential();
  if (envCred && timingSafeEqualUtf8(username.toLowerCase(), envCred.username.toLowerCase())) {
    const passOk = timingSafeEqualUtf8(rawPassword, envCred.password);
    if (!passOk) {
      recordFailure(clientKey);
      throw new Error('Identifiant ou mot de passe incorrect.');
    }
    clearFailures(clientKey);
    return {
      token: issueSessionToken(envCred.username, 'secops-lead', `${envCred.username} (Env)`),
      username: envCred.username,
      role: 'secops-lead',
      displayName: `${envCred.username} (Env)`,
    };
  }

  // 2. Check multi-user store (supports both secops-lead and backend-dev accounts)
  const users = await readUsers();
  if (users.length === 0 && !envCred) {
    throw new Error('Aucun opérateur configuré. Effectuez la configuration initiale.');
  }

  const target = users.find((u) => timingSafeEqualUtf8(username.toLowerCase(), u.username.toLowerCase()));
  if (!target) {
    recordFailure(clientKey);
    throw new Error('Identifiant ou mot de passe incorrect.');
  }

  if (!target.active) {
    recordFailure(clientKey);
    throw new Error('Compte suspendu par le Responsable Sécurité & Déploiement.');
  }

  const candidateHash = hashPassword(rawPassword, target.salt);
  const expectedHash = Buffer.from(target.passwordHash, 'hex');
  const passOk =
    candidateHash.length === expectedHash.length &&
    crypto.timingSafeEqual(candidateHash, expectedHash);

  if (!passOk) {
    recordFailure(clientKey);
    throw new Error('Identifiant ou mot de passe incorrect.');
  }

  clearFailures(clientKey);
  await withFileLock(getUsersFile(), async () => {
    const latest = await readUsers();
    const match = latest.find((u) => u.id === target.id);
    if (match) {
      match.lastLoginAt = new Date().toISOString();
      await writeUsers(latest).catch(() => {});
    }
  });

  return {
    token: issueSessionToken(target.username, target.role, target.displayName),
    username: target.username,
    role: target.role,
    displayName: target.displayName,
  };
}

export async function listTeamUsers(): Promise<TeamUserView[]> {
  const users = await readUsers();
  const views = users.map(toUserView);
  const envCred = getEnvCredential();
  if (envCred && !views.some((u) => u.username.toLowerCase() === envCred.username.toLowerCase())) {
    views.unshift({
      id: 'env-secops-lead',
      username: envCred.username,
      displayName: `${envCred.username} (Variables serveur)`,
      role: 'secops-lead',
      active: true,
      createdAt: new Date(0).toISOString(),
      lastLoginAt: null,
      envManaged: true,
    });
  }
  return views;
}

export async function createTeamUser(input: {
  username: string;
  displayName?: string;
  password: string;
  role: OperatorRole;
}): Promise<TeamUserView> {
  const username = validateUsername(input.username || '');
  const password = validatePassword(input.password || '');
  const role: OperatorRole = normalizeOperatorRole(input.role);
  const displayName = (input.displayName || '').trim().slice(0, 64) || username;

  const envCred = getEnvCredential();
  if (envCred && envCred.username.toLowerCase() === username.toLowerCase()) {
    throw new Error('Cet identifiant est réservé au compte principal configuré via variables serveur.');
  }

  return withFileLock(getUsersFile(), async () => {
    const users = await readUsers();
    if (users.some((u) => u.username.toLowerCase() === username.toLowerCase())) {
      throw new Error(`L’identifiant "${username}" existe déjà.`);
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(password, salt).toString('hex');

    const record: StoredUserRecord = {
      id: `usr-${crypto.randomBytes(4).toString('hex')}`,
      username,
      displayName,
      role,
      salt,
      passwordHash,
      active: true,
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
    };

    await writeUsers([...users, record]);
    return toUserView(record);
  });
}

export async function updateTeamUser(
  userId: string,
  patch: {
    displayName?: string;
    role?: OperatorRole;
    active?: boolean;
    password?: string;
  },
  actorUsername: string
): Promise<TeamUserView> {
  if (userId === 'env-secops-lead') {
    throw new Error('Ce compte est géré par les variables serveur (.env).');
  }

  return withFileLock(getUsersFile(), async () => {
    const users = await readUsers();
    const idx = users.findIndex((u) => u.id === userId);
    if (idx === -1) {
      throw new Error('Compte utilisateur introuvable.');
    }

    const target = { ...users[idx] };
    const envCred = getEnvCredential();
    const activeLeadsCount =
      users.filter((u) => u.role === 'secops-lead' && u.active).length + (envCred ? 1 : 0);

    if (patch.role && patch.role !== target.role) {
      if (target.role === 'secops-lead' && target.active && activeLeadsCount <= 1) {
        throw new Error('Impossible de rétrograder le dernier Responsable SecOps actif.');
      }
      if (target.username.toLowerCase() === actorUsername.toLowerCase() && patch.role !== 'secops-lead') {
        throw new Error('Vous ne pouvez pas retirer votre propre rôle Responsable SecOps.');
      }
      target.role = normalizeOperatorRole(patch.role);
    }

    if (typeof patch.active === 'boolean' && patch.active !== target.active) {
      if (!patch.active && target.role === 'secops-lead' && activeLeadsCount <= 1) {
        throw new Error('Impossible de suspendre le dernier Responsable SecOps actif.');
      }
      if (!patch.active && target.username.toLowerCase() === actorUsername.toLowerCase()) {
        throw new Error('Vous ne pouvez pas suspendre votre propre session active.');
      }
      target.active = patch.active;
    }

    if (typeof patch.displayName === 'string' && patch.displayName.trim()) {
      target.displayName = patch.displayName.trim().slice(0, 64);
    }

    if (typeof patch.password === 'string' && patch.password.length > 0) {
      const validPass = validatePassword(patch.password);
      const salt = crypto.randomBytes(16).toString('hex');
      target.salt = salt;
      target.passwordHash = hashPassword(validPass, salt).toString('hex');
    }

    users[idx] = target;
    await writeUsers(users);

    // Invalidate existing tokens if suspended, password changed, or role changed (persisted to disk)
    if (
      typeof patch.active === 'boolean' ||
      typeof patch.role === 'string' ||
      (typeof patch.password === 'string' && patch.password.length > 0)
    ) {
      userTokenInvalidBefore.set(target.username.toLowerCase(), Date.now() + 1);
      schedulePersistSecurityState();
    }

    return toUserView(target);
  });
}

export async function deleteTeamUser(userId: string, actorUsername: string): Promise<void> {
  if (userId === 'env-secops-lead') {
    throw new Error('Impossible de supprimer le compte géré par les variables serveur.');
  }

  await withFileLock(getUsersFile(), async () => {
    const users = await readUsers();
    const target = users.find((u) => u.id === userId);
    if (!target) {
      throw new Error('Compte utilisateur introuvable.');
    }

    if (target.username.toLowerCase() === actorUsername.toLowerCase()) {
      throw new Error('Vous ne pouvez pas supprimer votre propre compte.');
    }

    const envCred = getEnvCredential();
    const activeLeadsCount =
      users.filter((u) => u.role === 'secops-lead' && u.active).length + (envCred ? 1 : 0);

    if (target.role === 'secops-lead' && target.active && activeLeadsCount <= 1) {
      throw new Error('Impossible de supprimer le dernier Responsable SecOps actif.');
    }

    await writeUsers(users.filter((u) => u.id !== userId));
    userTokenInvalidBefore.set(target.username.toLowerCase(), Date.now() + 1);
    schedulePersistSecurityState();
  });
}
