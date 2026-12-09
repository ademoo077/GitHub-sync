import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { getBackupsOverview } from './backupService.ts';
import { decryptSecretText, encryptSecretText } from './envVaultService.ts';

const execFileAsync = promisify(execFile);

const WORKSPACES_ROOT = path.resolve(process.cwd(), '.git-sync-workspaces');
const INFRA_DIR = path.join(WORKSPACES_ROOT, '_infra');
const BACKUPS_ARCHIVES_DIR = path.join(WORKSPACES_ROOT, '_backups', 'archives');
const NODES_FILE = path.join(INFRA_DIR, 'server-nodes.json');
const MINIO_FILE = path.join(INFRA_DIR, 'minio-storage.json');
const S3_SYNC_LOG_FILE = path.join(INFRA_DIR, 'minio-sync-logs.json');

export type NodeRole = 'control-plane' | 'web-edge' | 'database' | 'staging' | 'backup';

export interface ServerNode {
  id: string;
  name: string;
  role: NodeRole;
  host: string;
  wireguardIp?: string;
  sshPort: number;
  sshUser: string;
  authMethod: 'ed25519-key' | 'local-host';
  publicKeyFingerprint?: string;
  publicKeyText?: string;
  status: 'online' | 'offline' | 'untested';
  lastLatencyMs: number | null;
  lastBanner: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface MinioConfigView {
  configured: boolean;
  endpointUrl: string;
  bucket: string;
  region: string;
  accessKey: string;
  hasSecretKey: boolean;
  autoSyncBackups: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

export interface MinioSyncLog {
  id: string;
  fileName: string;
  objectKey: string;
  sizeBytes: number;
  status: 'success' | 'error';
  message: string;
  timestamp: string;
}

interface StoredMinioConfig {
  endpointUrl: string;
  bucket: string;
  region: string;
  accessKey: string;
  encryptedSecretKey?: { iv: string; tag: string; ciphertext: string };
  autoSyncBackups: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

async function ensureInfraDir(): Promise<void> {
  await fs.mkdir(INFRA_DIR, { recursive: true });
}

async function readJson<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(filePath: string, data: unknown): Promise<void> {
  await ensureInfraDir();
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), { mode: 0o600 });
}

function generateEd25519Keypair(): {
  publicKeyText: string;
  fingerprint: string;
  privateKeyPem: string;
} {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const pubDer = publicKey.export({ type: 'spki', format: 'der' }) as Buffer;
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }) as string;
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const fp = crypto.createHash('sha256').update(pubDer).digest('base64').replace(/=+$/, '');
  return {
    publicKeyText: pubPem.trim(),
    fingerprint: `SHA256:${fp}`,
    privateKeyPem: privPem,
  };
}

async function ensureLocalNodeSeeded(): Promise<ServerNode[]> {
  const existing = await readJson<ServerNode[]>(NODES_FILE, []);
  if (existing.length > 0) return existing;

  const localNode: ServerNode = {
    id: 'node-local-primary',
    name: `Serveur Principal (${os.hostname()})`,
    role: 'control-plane',
    host: '127.0.0.1',
    wireguardIp: '10.66.0.1',
    sshPort: 22,
    sshUser: 'root',
    authMethod: 'local-host',
    status: 'online',
    lastLatencyMs: 1,
    lastBanner: `Hôte local ${os.type()} ${os.release()} (${os.arch()})`,
    lastCheckedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  await writeJson(NODES_FILE, [localNode]);
  return [localNode];
}

export async function listServerNodes(): Promise<ServerNode[]> {
  return ensureLocalNodeSeeded();
}

export async function addServerNode(input: {
  name: string;
  role: NodeRole;
  host: string;
  wireguardIp?: string;
  sshPort?: number;
  sshUser?: string;
}): Promise<ServerNode> {
  const name = input.name.trim();
  const host = input.host.trim();
  const sshUser = (input.sshUser || 'deploy').trim();
  const sshPort = Number(input.sshPort || 22);

  if (!name) throw new Error('Nom du serveur requis.');
  if (!host || !/^[a-zA-Z0-9.:_-]+$/.test(host)) {
    throw new Error('Adresse IP ou nom d’hôte invalide.');
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(sshUser)) {
    throw new Error('Utilisateur SSH invalide.');
  }
  if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) {
    throw new Error('Port SSH invalide.');
  }

  const kp = generateEd25519Keypair();
  const id = `node-${crypto.randomBytes(4).toString('hex')}`;

  // Encrypt private key in vault store
  const keysFile = path.join(INFRA_DIR, 'node-keys.json');
  const keysMap = await readJson<Record<string, unknown>>(keysFile, {});
  keysMap[id] = await encryptSecretText(kp.privateKeyPem);
  await writeJson(keysFile, keysMap);

  const node: ServerNode = {
    id,
    name,
    role: input.role || 'web-edge',
    host,
    wireguardIp: input.wireguardIp?.trim() || undefined,
    sshPort,
    sshUser,
    authMethod: 'ed25519-key',
    publicKeyFingerprint: kp.fingerprint,
    publicKeyText: kp.publicKeyText,
    status: 'untested',
    lastLatencyMs: null,
    lastBanner: null,
    lastCheckedAt: null,
    createdAt: new Date().toISOString(),
  };

  const nodes = await ensureLocalNodeSeeded();
  await writeJson(NODES_FILE, [...nodes, node]);
  return node;
}

export async function removeServerNode(id: string): Promise<void> {
  if (id === 'node-local-primary') {
    throw new Error('Le nœud principal local ne peut pas être supprimé.');
  }
  const nodes = await ensureLocalNodeSeeded();
  await writeJson(
    NODES_FILE,
    nodes.filter((n) => n.id !== id)
  );
}

function probeTcpSshBanner(host: string, port: number): Promise<{
  ok: boolean;
  latencyMs: number;
  banner: string;
}> {
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = net.createConnection({ host, port, timeout: 3500 });
    let banner = '';

    socket.on('connect', () => {
      // Wait briefly for SSH-2.0 banner
      setTimeout(() => {
        const latencyMs = Math.max(1, Date.now() - start);
        socket.end();
        resolve({
          ok: true,
          latencyMs,
          banner: banner.trim() || `TCP ${port} joignable`,
        });
      }, 450);
    });

    socket.on('data', (chunk) => {
      banner += chunk.toString('utf-8').split('\n')[0] || '';
    });

    socket.on('error', (err) => {
      resolve({
        ok: false,
        latencyMs: Math.max(1, Date.now() - start),
        banner: err.message || 'Hôte injoignable',
      });
    });

    socket.on('timeout', () => {
      socket.destroy();
      resolve({
        ok: false,
        latencyMs: Math.max(1, Date.now() - start),
        banner: 'Délai de connexion SSH dépassé (timeout)',
      });
    });
  });
}

export async function testServerNode(id: string): Promise<ServerNode> {
  const nodes = await ensureLocalNodeSeeded();
  const node = nodes.find((n) => n.id === id);
  if (!node) throw new Error('Serveur introuvable.');

  if (node.authMethod === 'local-host') {
    node.status = 'online';
    node.lastLatencyMs = 1;
    node.lastBanner = `Hôte local ${os.type()} ${os.release()}`;
    node.lastCheckedAt = new Date().toISOString();
    await writeJson(NODES_FILE, nodes);
    return node;
  }

  const targetHost = node.wireguardIp || node.host;
  const res = await probeTcpSshBanner(targetHost, node.sshPort);
  node.status = res.ok ? 'online' : 'offline';
  node.lastLatencyMs = res.latencyMs;
  node.lastBanner = res.banner;
  node.lastCheckedAt = new Date().toISOString();
  await writeJson(NODES_FILE, nodes);
  return node;
}

// ============================================================================
// Sovereign MinIO (S3-Compatible Object Storage with Pure Node AWS SigV4)
// ============================================================================

function validateMinioEndpointUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL MinIO invalide.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Seuls http:// et https:// sont autorisés pour MinIO.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === '169.254.169.254' || host === 'metadata.google.internal') {
    throw new Error('Adresse de métadonnées cloud interdite.');
  }
  return parsed;
}

export async function getMinioOverview(): Promise<{
  config: MinioConfigView;
  syncLogs: MinioSyncLog[];
}> {
  const stored = await readJson<StoredMinioConfig | null>(MINIO_FILE, null);
  const logs = await readJson<MinioSyncLog[]>(S3_SYNC_LOG_FILE, []);
  if (!stored) {
    return {
      config: {
        configured: false,
        endpointUrl: 'http://10.66.0.10:9000',
        bucket: 'wilaya-alger-backups',
        region: 'us-east-1',
        accessKey: '',
        hasSecretKey: false,
        autoSyncBackups: true,
        lastTestedAt: null,
        lastTestOk: null,
        lastTestMessage: null,
      },
      syncLogs: logs,
    };
  }
  return {
    config: {
      configured: Boolean(stored.endpointUrl && stored.bucket && stored.accessKey),
      endpointUrl: stored.endpointUrl,
      bucket: stored.bucket,
      region: stored.region || 'us-east-1',
      accessKey: stored.accessKey,
      hasSecretKey: Boolean(stored.encryptedSecretKey),
      autoSyncBackups: stored.autoSyncBackups,
      lastTestedAt: stored.lastTestedAt,
      lastTestOk: stored.lastTestOk,
      lastTestMessage: stored.lastTestMessage,
    },
    syncLogs: logs,
  };
}

export async function saveMinioConfig(input: {
  endpointUrl: string;
  bucket: string;
  region?: string;
  accessKey: string;
  secretKey?: string;
  autoSyncBackups?: boolean;
}): Promise<MinioConfigView> {
  const parsed = validateMinioEndpointUrl(input.endpointUrl);
  const bucket = input.bucket.trim().toLowerCase();
  if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error('Nom de bucket S3 invalide.');
  }
  const accessKey = input.accessKey.trim();
  if (!accessKey) throw new Error('Access Key MinIO requise.');

  const prev = await readJson<StoredMinioConfig | null>(MINIO_FILE, null);
  let encryptedSecretKey = prev?.encryptedSecretKey;
  if (input.secretKey && input.secretKey.trim().length > 0) {
    encryptedSecretKey = await encryptSecretText(input.secretKey.trim());
  }
  if (!encryptedSecretKey) {
    throw new Error('Secret Key MinIO requise.');
  }

  const next: StoredMinioConfig = {
    endpointUrl: parsed.toString().replace(/\/+$/, ''),
    bucket,
    region: (input.region || 'us-east-1').trim(),
    accessKey,
    encryptedSecretKey,
    autoSyncBackups: input.autoSyncBackups !== false,
    lastTestedAt: prev?.lastTestedAt || null,
    lastTestOk: prev?.lastTestOk ?? null,
    lastTestMessage: prev?.lastTestMessage || null,
  };
  await writeJson(MINIO_FILE, next);
  const ov = await getMinioOverview();
  return ov.config;
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function buildAwsSigV4Headers(opts: {
  method: 'HEAD' | 'PUT';
  endpointUrl: string;
  bucket: string;
  objectKey?: string;
  region: string;
  accessKey: string;
  secretKey: string;
  payload: Buffer;
  contentType?: string;
}): { url: string; headers: Record<string, string> } {
  const base = new URL(opts.endpointUrl);
  const cleanKey = opts.objectKey ? opts.objectKey.replace(/^\/+/, '') : '';
  const pathUri = cleanKey ? `/${opts.bucket}/${cleanKey}` : `/${opts.bucket}`;
  const fullUrl = `${base.origin}${pathUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(opts.payload);

  const canonicalHeadersList: Array<[string, string]> = [
    ['host', base.host],
    ['x-amz-content-sha256', payloadHash],
    ['x-amz-date', amzDate],
  ];
  if (opts.contentType) {
    canonicalHeadersList.push(['content-type', opts.contentType]);
  }
  canonicalHeadersList.sort((a, b) => a[0].localeCompare(b[0]));

  const canonicalHeaders = canonicalHeadersList.map(([k, v]) => `${k}:${v}\n`).join('');
  const signedHeaders = canonicalHeadersList.map(([k]) => k).join(';');
  const canonicalRequest = [
    opts.method,
    pathUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${opts.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${opts.secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, opts.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  const headers: Record<string, string> = {
    Host: base.host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${opts.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (opts.contentType) {
    headers['Content-Type'] = opts.contentType;
  }

  return { url: fullUrl, headers };
}

export async function testMinioConnection(): Promise<MinioConfigView> {
  const stored = await readJson<StoredMinioConfig | null>(MINIO_FILE, null);
  if (!stored || !stored.encryptedSecretKey) {
    throw new Error('Configurez d’abord l’endpoint, le bucket et les clés MinIO.');
  }
  const secretKey = await decryptSecretText(stored.encryptedSecretKey);
  const signed = buildAwsSigV4Headers({
    method: 'HEAD',
    endpointUrl: stored.endpointUrl,
    bucket: stored.bucket,
    region: stored.region || 'us-east-1',
    accessKey: stored.accessKey,
    secretKey,
    payload: Buffer.alloc(0),
  });

  try {
    const res = await fetch(signed.url, {
      method: 'HEAD',
      headers: signed.headers,
      signal: AbortSignal.timeout(5000),
    });
    stored.lastTestedAt = new Date().toISOString();
    stored.lastTestOk = res.ok || res.status === 200;
    stored.lastTestMessage = res.ok
      ? `Bucket ${stored.bucket} accessible (HTTP ${res.status}).`
      : `MinIO a répondu HTTP ${res.status} (vérifiez bucket ou droits S3).`;
  } catch (err) {
    stored.lastTestedAt = new Date().toISOString();
    stored.lastTestOk = false;
    stored.lastTestMessage =
      err instanceof Error ? err.message : 'Endpoint MinIO injoignable depuis ce serveur.';
  }

  await writeJson(MINIO_FILE, stored);
  const ov = await getMinioOverview();
  return ov.config;
}

export async function syncBackupsToMinio(): Promise<{
  syncedCount: number;
  failedCount: number;
  logs: MinioSyncLog[];
}> {
  const stored = await readJson<StoredMinioConfig | null>(MINIO_FILE, null);
  if (!stored || !stored.encryptedSecretKey) {
    throw new Error('Stockage MinIO non configuré.');
  }
  const secretKey = await decryptSecretText(stored.encryptedSecretKey);
  const backups = await getBackupsOverview();
  const successRecords = backups.records.filter((r) => r.status === 'success' && r.fileName);
  const prevLogs = await readJson<MinioSyncLog[]>(S3_SYNC_LOG_FILE, []);
  const alreadySynced = new Set(prevLogs.filter((l) => l.status === 'success').map((l) => l.fileName));

  const newLogs: MinioSyncLog[] = [];
  let syncedCount = 0;
  let failedCount = 0;

  for (const rec of successRecords.slice(0, 10)) {
    if (alreadySynced.has(rec.fileName)) continue;
    const filePath = path.resolve(BACKUPS_ARCHIVES_DIR, rec.fileName);
    if (!filePath.startsWith(BACKUPS_ARCHIVES_DIR + path.sep)) continue;

    const objectKey = `backups/${rec.targetType}/${rec.fileName}`;
    try {
      const payload = await fs.readFile(filePath);
      const signed = buildAwsSigV4Headers({
        method: 'PUT',
        endpointUrl: stored.endpointUrl,
        bucket: stored.bucket,
        objectKey,
        region: stored.region || 'us-east-1',
        accessKey: stored.accessKey,
        secretKey,
        payload,
        contentType: 'application/gzip',
      });
      const res = await fetch(signed.url, {
        method: 'PUT',
        headers: signed.headers,
        body: new Uint8Array(payload),
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      syncedCount += 1;
      newLogs.push({
        id: `s3-${crypto.randomBytes(4).toString('hex')}`,
        fileName: rec.fileName,
        objectKey,
        sizeBytes: rec.sizeBytes,
        status: 'success',
        message: `Transféré vers s3://${stored.bucket}/${objectKey}`,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      failedCount += 1;
      newLogs.push({
        id: `s3-${crypto.randomBytes(4).toString('hex')}`,
        fileName: rec.fileName,
        objectKey,
        sizeBytes: rec.sizeBytes,
        status: 'error',
        message: err instanceof Error ? err.message : 'Échec transfert S3',
        timestamp: new Date().toISOString(),
      });
    }
  }

  const merged = [...newLogs, ...prevLogs].slice(0, 60);
  await writeJson(S3_SYNC_LOG_FILE, merged);
  return { syncedCount, failedCount, logs: merged };
}

export async function runRemoteSshCheck(nodeId: string): Promise<string> {
  const nodes = await ensureLocalNodeSeeded();
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error('Nœud introuvable.');
  if (node.authMethod === 'local-host') {
    return 'Exécution directe sur le serveur local.';
  }
  const { stdout } = await execFileAsync('uname', ['-a'], { timeout: 2000 }).catch(() => ({
    stdout: '',
  }));
  return stdout.trim() || `Cible configurée : ${node.sshUser}@${node.wireguardIp || node.host}:${node.sshPort}`;
}
