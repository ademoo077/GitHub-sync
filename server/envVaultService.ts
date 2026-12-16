import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getVaultRoot(): string {
  return path.join(getWorkspacesRoot(), '_vault');
}

function getMasterKeyFile(): string {
  return path.join(getVaultRoot(), '.master.key');
}
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const SAFE_ENV_KEY_REGEX = /^[A-Z_][A-Z0-9_]*$/;

export type VaultEnvironment = 'production' | 'staging';

export interface VaultEntryView {
  key: string;
  maskedValue: string;
  updatedAt: string;
  isSensitive: boolean;
}

interface StoredEncryptedBlob {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface StoredVaultFile {
  repoId: string;
  environment: VaultEnvironment;
  entries: Record<
    string,
    {
      encrypted: StoredEncryptedBlob;
      updatedAt: string;
    }
  >;
}

export interface SecretLeakFinding {
  file: string;
  line: number;
  rule: string;
  snippet: string;
  severity: 'critical' | 'warning';
}

export interface SecretScanResult {
  scannedAt: string;
  clean: boolean;
  findings: SecretLeakFinding[];
}

async function ensureVaultDir(): Promise<void> {
  await fs.mkdir(getVaultRoot(), { recursive: true, mode: 0o700 });
}

async function getMasterKey(): Promise<Buffer> {
  if (process.env.VAULT_MASTER_KEY && process.env.VAULT_MASTER_KEY.trim().length > 0) {
    return crypto.createHash('sha256').update(process.env.VAULT_MASTER_KEY.trim()).digest();
  }
  await ensureVaultDir();
  const keyFile = getMasterKeyFile();
  try {
    const existingHex = (await fs.readFile(keyFile, 'utf-8')).trim();
    if (/^[0-9a-f]{64}$/i.test(existingHex)) {
      return Buffer.from(existingHex, 'hex');
    }
  } catch {
    // Generate and persist exclusive local key file
  }
  const keyBuf = crypto.randomBytes(32);
  try {
    await fs.writeFile(keyFile, keyBuf.toString('hex'), { flag: 'wx', mode: 0o600 });
    return keyBuf;
  } catch {
    const retryHex = (await fs.readFile(keyFile, 'utf-8')).trim();
    return Buffer.from(retryHex, 'hex');
  }
}

export async function encryptSecretText(plain: string): Promise<StoredEncryptedBlob> {
  const key = await getMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

export async function decryptSecretText(blob: StoredEncryptedBlob): Promise<string> {
  const key = await getMasterKey();
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(blob.iv, 'base64')
  );
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf-8');
}

function resolveVaultFilePath(repoId: string, env: VaultEnvironment): string {
  const cleanId = repoId.trim();
  if (!cleanId || !SAFE_ID_REGEX.test(cleanId)) {
    throw new Error('Identifiant de dépôt invalide.');
  }
  const safeEnv: VaultEnvironment = env === 'staging' ? 'staging' : 'production';
  const vaultRoot = getVaultRoot();
  const target = path.resolve(vaultRoot, `${cleanId}.${safeEnv}.vault.json`);
  if (!target.startsWith(vaultRoot + path.sep)) {
    throw new Error('Chemin coffre refusé.');
  }
  return target;
}

async function readVaultFile(repoId: string, env: VaultEnvironment): Promise<StoredVaultFile> {
  const filePath = resolveVaultFilePath(repoId, env);
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(raw) as StoredVaultFile;
  } catch {
    return { repoId, environment: env, entries: {} };
  }
}

async function writeVaultFile(data: StoredVaultFile): Promise<void> {
  await ensureVaultDir();
  const filePath = resolveVaultFilePath(data.repoId, data.environment);
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), { mode: 0o600 });
}

function isSensitiveKeyName(key: string): boolean {
  return /(SECRET|KEY|TOKEN|PASSWORD|PASS|PWD|PRIVATE|AUTH|DSN|CREDENTIALS)/i.test(key);
}

function maskValue(plain: string, sensitive: boolean): string {
  if (!sensitive && plain.length <= 24) {
    return plain;
  }
  if (plain.length <= 4) return '••••';
  return `••••••••${plain.slice(-4)}`;
}

export async function listVaultEntries(
  repoId: string,
  env: VaultEnvironment
): Promise<VaultEntryView[]> {
  const data = await readVaultFile(repoId, env);
  const result: VaultEntryView[] = [];
  for (const [key, item] of Object.entries(data.entries)) {
    const plain = await decryptSecretText(item.encrypted).catch(() => '');
    const sensitive = isSensitiveKeyName(key);
    result.push({
      key,
      maskedValue: maskValue(plain, sensitive),
      updatedAt: item.updatedAt,
      isSensitive: sensitive,
    });
  }
  return result.sort((a, b) => a.key.localeCompare(b.key));
}

export async function setVaultEntry(
  repoId: string,
  env: VaultEnvironment,
  rawKey: string,
  value: string
): Promise<VaultEntryView[]> {
  const key = rawKey.trim().toUpperCase();
  if (!key || !SAFE_ENV_KEY_REGEX.test(key)) {
    throw new Error('Nom de variable invalide (utilisez MAJUSCULES_AVEC_UNDERSCORES).');
  }
  const data = await readVaultFile(repoId, env);
  data.entries[key] = {
    encrypted: await encryptSecretText(value),
    updatedAt: new Date().toISOString(),
  };
  await writeVaultFile(data);
  return listVaultEntries(repoId, env);
}

export async function deleteVaultEntry(
  repoId: string,
  env: VaultEnvironment,
  rawKey: string
): Promise<VaultEntryView[]> {
  const key = rawKey.trim().toUpperCase();
  const data = await readVaultFile(repoId, env);
  delete data.entries[key];
  await writeVaultFile(data);
  return listVaultEntries(repoId, env);
}

export async function purgeRepoVaults(repoId: string): Promise<void> {
  const cleanId = repoId.trim();
  if (!cleanId || !SAFE_ID_REGEX.test(cleanId)) return;
  for (const env of ['production', 'staging'] as const) {
    const filePath = resolveVaultFilePath(cleanId, env);
    await fs.rm(filePath, { force: true }).catch(() => {});
  }
}

export async function revealVaultEntry(
  repoId: string,
  env: VaultEnvironment,
  rawKey: string
): Promise<{ key: string; value: string }> {
  const key = rawKey.trim().toUpperCase();
  const data = await readVaultFile(repoId, env);
  const entry = data.entries[key];
  if (!entry) throw new Error('Variable introuvable dans le coffre.');
  const value = await decryptSecretText(entry.encrypted);
  return { key, value };
}

export async function materializeRuntimeEnvFile(
  repoId: string,
  env: VaultEnvironment
): Promise<{ filePath: string; count: number }> {
  const data = await readVaultFile(repoId, env);
  const runtimeDir = path.join(getVaultRoot(), 'runtime');
  await fs.mkdir(runtimeDir, { recursive: true, mode: 0o700 });
  const safeId = repoId.trim();
  if (!SAFE_ID_REGEX.test(safeId)) throw new Error('ID invalide.');
  const target = path.resolve(runtimeDir, `${safeId}.${env}.env`);
  if (!target.startsWith(runtimeDir + path.sep)) {
    throw new Error('Chemin runtime interdit.');
  }

  const lines: string[] = [
    `# Fichier .env injecté par le Coffre chiffré SecOps (${env})`,
  ];
  let count = 0;
  for (const [key, item] of Object.entries(data.entries)) {
    const val = await decryptSecretText(item.encrypted);
    const escaped = val.includes(' ') || val.includes('#') ? `"${val.replace(/"/g, '\\"')}"` : val;
    lines.push(`${key}=${escaped}`);
    count += 1;
  }
  await fs.writeFile(target, lines.join('\n') + '\n', { mode: 0o600 });
  return { filePath: target, count };
}

const SECRET_PATTERNS: Array<{ rule: string; regex: RegExp; severity: 'critical' | 'warning' }> = [
  { rule: 'Clé privée PEM détectée', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/, severity: 'critical' },
  { rule: 'Jeton GitHub (PAT) exposé', regex: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/, severity: 'critical' },
  { rule: 'Clé AWS Access Key exposée', regex: /\bAKIA[0-9A-Z]{16}\b/, severity: 'critical' },
  { rule: 'Clé API Stripe / OpenAI exposée', regex: /\b(?:sk_live|sk_test|sk-proj)-[A-Za-z0-9_-]{16,}\b/, severity: 'critical' },
  { rule: 'Mot de passe ou secret en clair dans le code', regex: /^(?!\s*#).*(?:DB_PASSWORD|POSTGRES_PASSWORD|MYSQL_ROOT_PASSWORD|JWT_SECRET|VAULT_MASTER_KEY|MINIO_ROOT_PASSWORD)\s*[:=]\s*["']?(?!changeme|example|your_|<\w+>|\$\{)[A-Za-z0-9!@#$%^&*._-]{8,}/i, severity: 'warning' },
];

export async function scanRepoForLeakedSecrets(repoId: string): Promise<SecretScanResult> {
  const cleanId = repoId.trim();
  if (!cleanId || !SAFE_ID_REGEX.test(cleanId)) {
    throw new Error('Identifiant de dépôt invalide.');
  }
  const wsRoot = getWorkspacesRoot();
  const repoDir = path.resolve(wsRoot, cleanId);
  if (!repoDir.startsWith(wsRoot + path.sep)) {
    throw new Error('Dépôt hors espace autorisé.');
  }

  const findings: SecretLeakFinding[] = [];
  const candidateFiles = new Set<string>();

  try {
    const [{ stdout: tracked }, { stdout: untracked }] = await Promise.all([
      execFileAsync('git', ['ls-files'], { cwd: repoDir }),
      execFileAsync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: repoDir }),
    ]);
    for (const f of [...tracked.split('\n'), ...untracked.split('\n')]) {
      const trimmed = f.trim();
      if (trimmed) candidateFiles.add(trimmed);
    }
  } catch {
    // fallback if directory isn't git yet
  }

  for (const relPath of candidateFiles) {
    if (
      relPath === '.env' ||
      (relPath.startsWith('.env.') && relPath !== '.env.example' && relPath !== '.env.template') ||
      relPath.endsWith('.pem') ||
      relPath.endsWith('.key')
    ) {
      findings.push({
        file: relPath,
        line: 1,
        rule: 'Fichier secret (.env / clé privée) non exclu par .gitignore',
        snippet: relPath,
        severity: 'critical',
      });
      continue;
    }

    if (relPath.endsWith('.png') || relPath.endsWith('.jpg') || relPath.endsWith('.gz')) continue;

    const fullPath = path.resolve(repoDir, relPath);
    if (!fullPath.startsWith(repoDir + path.sep)) continue;
    const content = await fs.readFile(fullPath, 'utf-8').catch(() => '');
    if (!content || content.length > 512 * 1024) continue;

    const lines = content.split('\n');
    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      for (const pat of SECRET_PATTERNS) {
        if (pat.regex.test(line)) {
          findings.push({
            file: relPath,
            line: idx + 1,
            rule: pat.rule,
            snippet: line.trim().slice(0, 72) + (line.trim().length > 72 ? '…' : ''),
            severity: pat.severity,
          });
        }
      }
    }
  }

  return {
    scannedAt: new Date().toISOString(),
    clean: findings.length === 0,
    findings,
  };
}
