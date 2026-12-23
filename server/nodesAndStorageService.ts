import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ssh2, { type Client as SshClient, type SFTPWrapper } from 'ssh2';
const { Client: SshClientCtor, utils: ssh2Utils } = ssh2;
import { getBackupsOverview } from './backupService.ts';
import { decryptSecretText, encryptSecretText } from './envVaultService.ts';

const execFileAsync = promisify(execFile);

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}
function getInfraDir(): string {
  return path.join(getWorkspacesRoot(), '_infra');
}
function getBackupsArchivesDir(): string {
  return path.join(getWorkspacesRoot(), '_backups', 'archives');
}
function getNodesFile(): string {
  return path.join(getInfraDir(), 'server-nodes.json');
}
function getMinioFile(): string {
  return path.join(getInfraDir(), 'minio-storage.json');
}
function getS3SyncLogFile(): string {
  return path.join(getInfraDir(), 'minio-sync-logs.json');
}
const SAFE_NODE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const SAFE_REMOTE_APP_DIR_REGEX = /^\/(?:opt|srv)\/secops-apps\/[a-zA-Z0-9._-]+$/;

export type NodeRole = 'control-plane' | 'web-edge' | 'database' | 'staging' | 'backup';

export interface NodeCapabilities {
  osInfo: string;
  dockerAvailable: boolean;
  composeAvailable: boolean;
  nginxAvailable: boolean;
  traefikAvailable: boolean;
  gitAvailable: boolean;
  sshAuthOk: boolean;
  checkedAt: string;
}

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
  knownHostFingerprint?: string;
  capabilities?: NodeCapabilities;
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
  await fs.mkdir(getInfraDir(), { recursive: true });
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

export function shellQuote(val: string): string {
  return `'${val.replace(/'/g, `'\\''`)}'`;
}

function spkiPemToOpenSshEd25519(spkiPem: string, comment = 'secops-wilaya-alger'): {
  publicKeyText: string;
  fingerprint: string;
} | null {
  try {
    const pubKeyObj = crypto.createPublicKey(spkiPem);
    const der = pubKeyObj.export({ type: 'spki', format: 'der' }) as Buffer;
    if (der.length < 32) return null;
    const raw32 = der.subarray(der.length - 32);
    const keyType = Buffer.from('ssh-ed25519', 'utf8');
    const typeLen = Buffer.alloc(4);
    typeLen.writeUInt32BE(keyType.length, 0);
    const keyLen = Buffer.alloc(4);
    keyLen.writeUInt32BE(raw32.length, 0);
    const wire = Buffer.concat([typeLen, keyType, keyLen, raw32]);
    const fp = crypto.createHash('sha256').update(wire).digest('base64').replace(/=+$/, '');
    return {
      publicKeyText: `ssh-ed25519 ${wire.toString('base64')} ${comment}`,
      fingerprint: `SHA256:${fp}`,
    };
  } catch {
    return null;
  }
}

function fingerprintOpenSshPublicLine(openSshLine: string): string | null {
  try {
    const parts = openSshLine.trim().split(/\s+/);
    if (parts.length < 2) return null;
    const wire = Buffer.from(parts[1], 'base64');
    const fp = crypto.createHash('sha256').update(wire).digest('base64').replace(/=+$/, '');
    return `SHA256:${fp}`;
  } catch {
    return null;
  }
}

function generateEd25519Keypair(comment = 'secops-wilaya-alger'): {
  publicKeyText: string;
  fingerprint: string;
  privateKeyPem: string;
} {
  const pair = ssh2Utils.generateKeyPairSync('ed25519', { comment });
  const fp =
    fingerprintOpenSshPublicLine(pair.public) ||
    `SHA256:${crypto.createHash('sha256').update(pair.public).digest('base64').replace(/=+$/, '')}`;
  return {
    publicKeyText: pair.public.trim(),
    fingerprint: fp,
    privateKeyPem: pair.private,
  };
}

async function detectLocalCapabilities(): Promise<NodeCapabilities> {
  const hasBin = async (bin: string) =>
    execFileAsync('which', [bin], { timeout: 2000 })
      .then(() => true)
      .catch(() => false);

  const [dockerAvailable, nginxAvailable, traefikAvailable, gitAvailable] = await Promise.all([
    hasBin('docker'),
    hasBin('nginx'),
    hasBin('traefik'),
    hasBin('git'),
  ]);

  let composeAvailable = false;
  if (dockerAvailable) {
    composeAvailable = await execFileAsync('docker', ['compose', 'version'], { timeout: 2500 })
      .then(() => true)
      .catch(() => hasBin('docker-compose'));
  }

  return {
    osInfo: `${os.type()} ${os.release()} (${os.arch()})`,
    dockerAvailable,
    composeAvailable,
    nginxAvailable,
    traefikAvailable,
    gitAvailable,
    sshAuthOk: true,
    checkedAt: new Date().toISOString(),
  };
}

async function ensureLocalNodeSeeded(): Promise<ServerNode[]> {
  const existing = await readJson<ServerNode[]>(getNodesFile(), []);
  if (existing.length > 0) {
    let changed = false;
    for (const n of existing) {
      if (n.publicKeyText && n.publicKeyText.startsWith('-----BEGIN PUBLIC KEY-----')) {
        const converted = spkiPemToOpenSshEd25519(n.publicKeyText, `secops-${n.id}`);
        if (converted) {
          n.publicKeyText = converted.publicKeyText;
          n.publicKeyFingerprint = converted.fingerprint;
          changed = true;
        }
      }
    }
    if (changed) {
      await writeJson(getNodesFile(), existing);
    }
    return existing;
  }

  const caps = await detectLocalCapabilities();
  const localNode: ServerNode = {
    id: 'node-local-primary',
    name: `Serveur Principal (${os.hostname()})`,
    role: 'control-plane',
    host: '127.0.0.1',
    wireguardIp: '10.66.0.1',
    sshPort: 22,
    sshUser: 'root',
    authMethod: 'local-host',
    capabilities: caps,
    status: 'online',
    lastLatencyMs: 1,
    lastBanner: `Hôte local ${caps.osInfo}`,
    lastCheckedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  };
  await writeJson(getNodesFile(), [localNode]);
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

  const id = `node-${crypto.randomBytes(4).toString('hex')}`;
  const kp = generateEd25519Keypair(`secops-${id}@wilaya-alger`);

  // Encrypt private key in vault store
  const keysFile = path.join(getInfraDir(), 'node-keys.json');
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
  await writeJson(getNodesFile(), [...nodes, node]);
  return node;
}

export async function regenerateServerNodeKey(id: string): Promise<ServerNode> {
  if (!SAFE_NODE_ID_REGEX.test(id) || id === 'node-local-primary') {
    throw new Error('Rotation de clé réservée aux nœuds SSH distants.');
  }
  const nodes = await ensureLocalNodeSeeded();
  const node = nodes.find((n) => n.id === id);
  if (!node) throw new Error('Nœud introuvable.');

  const kp = generateEd25519Keypair(`secops-${id}@wilaya-alger`);
  const keysFile = path.join(getInfraDir(), 'node-keys.json');
  const keysMap = await readJson<Record<string, unknown>>(keysFile, {});
  keysMap[id] = await encryptSecretText(kp.privateKeyPem);
  await writeJson(keysFile, keysMap);

  node.publicKeyFingerprint = kp.fingerprint;
  node.publicKeyText = kp.publicKeyText;
  node.status = 'untested';
  node.lastBanner = 'Nouvelle clé Ed25519 générée — autorisez-la dans ~/.ssh/authorized_keys';
  await writeJson(getNodesFile(), nodes);
  return node;
}

export async function removeServerNode(id: string): Promise<void> {
  if (id === 'node-local-primary') {
    throw new Error('Le nœud principal local ne peut pas être supprimé.');
  }
  const nodes = await ensureLocalNodeSeeded();
  await writeJson(
    getNodesFile(),
    nodes.filter((n) => n.id !== id)
  );
  const keysFile = path.join(getInfraDir(), 'node-keys.json');
  const keysMap = await readJson<Record<string, unknown>>(keysFile, {});
  if (id in keysMap) {
    delete keysMap[id];
    await writeJson(keysFile, keysMap);
  }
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

async function getDecryptedNodeCredentials(nodeId: string): Promise<{
  node: ServerNode;
  privateKeyPem: string;
}> {
  if (!SAFE_NODE_ID_REGEX.test(nodeId)) {
    throw new Error('Identifiant de nœud invalide.');
  }
  const nodes = await ensureLocalNodeSeeded();
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error('Nœud serveur introuvable.');
  if (node.authMethod !== 'ed25519-key') {
    throw new Error('Ce nœud n’utilise pas l’authentification SSH distante.');
  }
  const keysFile = path.join(getInfraDir(), 'node-keys.json');
  const keysMap = await readJson<Record<string, { iv: string; tag: string; ciphertext: string }>>(keysFile, {});
  const encrypted = keysMap[nodeId];
  if (!encrypted) {
    throw new Error(`Clé privée Ed25519 introuvable pour le nœud ${node.name}.`);
  }
  const privateKeyPem = await decryptSecretText(encrypted);
  return { node, privateKeyPem };
}

function execOnClient(
  conn: SshClient,
  command: string,
  timeoutMs = 60000
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Timeout commande SSH (${timeoutMs} ms)`));
      }
    }, timeoutMs);

    conn.exec(command, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
        return;
      }

      let stdout = '';
      let stderr = '';
      stream.on('data', (chunk: Buffer) => {
        if (stdout.length < 128_000) stdout += chunk.toString('utf-8');
      });
      stream.stderr.on('data', (chunk: Buffer) => {
        if (stderr.length < 128_000) stderr += chunk.toString('utf-8');
      });
      stream.on('close', (code: number | null) => {
        clearTimeout(timer);
        if (!settled) {
          settled = true;
          resolve({ exitCode: code ?? 0, stdout: stdout.trim(), stderr: stderr.trim() });
        }
      });
    });
  });
}

async function withSshSession<T>(
  nodeId: string,
  fn: (ctx: { node: ServerNode; conn: SshClient; hostFingerprint: string }) => Promise<T>,
  readyTimeoutMs = 9000
): Promise<T> {
  const { node, privateKeyPem } = await getDecryptedNodeCredentials(nodeId);
  const targetHost = node.wireguardIp || node.host;

  let capturedFingerprint = '';
  let hostKeyMismatch = false;

  const conn = new SshClientCtor();

  try {
    await new Promise<void>((resolve, reject) => {
      conn.once('ready', () => resolve());
      conn.once('error', (err) => {
        if (hostKeyMismatch) {
          reject(
            new Error(
              `Empreinte hôte SSH modifiée sur ${targetHost} (attendu ${node.knownHostFingerprint}, reçu ${capturedFingerprint}). Connexion bloquée par sécurité.`
            )
          );
          return;
        }
        reject(err);
      });

      conn.connect({
        host: targetHost,
        port: node.sshPort,
        username: node.sshUser,
        privateKey: privateKeyPem,
        readyTimeout: readyTimeoutMs,
        hostVerifier: (key: Buffer) => {
          const digest = crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
          capturedFingerprint = `SHA256:${digest}`;
          if (node.knownHostFingerprint && node.knownHostFingerprint !== capturedFingerprint) {
            hostKeyMismatch = true;
            return false;
          }
          return true;
        },
      });
    });

    // Save TOFU host fingerprint on first successful verification
    if (!node.knownHostFingerprint && capturedFingerprint) {
      const nodes = await ensureLocalNodeSeeded();
      const target = nodes.find((n) => n.id === nodeId);
      if (target) {
        target.knownHostFingerprint = capturedFingerprint;
        await writeJson(getNodesFile(), nodes);
      }
    }

    return await fn({ node, conn, hostFingerprint: capturedFingerprint });
  } finally {
    try {
      conn.end();
    } catch {
      // ignore close error
    }
  }
}

export async function execRemoteSshCommand(
  nodeId: string,
  command: string,
  timeoutMs = 60000
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return withSshSession(nodeId, ({ conn }) => execOnClient(conn, command, timeoutMs));
}

/**
 * Vérifie via SSH si un port TCP est déjà écouté sur le nœud distant (ex: Coolify sur :8000,
 * console sur :4443/:8085/:8095). Retourne false en cas d'erreur de sonde afin de ne pas bloquer
 * un déploiement sur une image minimale sans ss/netstat.
 */
export async function isRemotePortOccupied(nodeId: string, port: number): Promise<boolean> {
  const safePort = Math.trunc(port);
  if (!Number.isInteger(safePort) || safePort < 1 || safePort > 65535) return true;
  const cmd = [
    `if command -v ss >/dev/null 2>&1; then ss -ltnH "sport = :${safePort}" | grep -q .;`,
    `elif command -v netstat >/dev/null 2>&1; then netstat -ltn 2>/dev/null | awk '{print $4}' | grep -qE '[:.]${safePort}$';`,
    `else false; fi`,
  ].join(' ');
  try {
    const res = await execRemoteSshCommand(nodeId, cmd, 8000);
    return res.exitCode === 0;
  } catch {
    return false;
  }
}

function openSftp(conn: SshClient): Promise<SFTPWrapper> {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) reject(err);
      else resolve(sftp);
    });
  });
}

function sftpFastPut(sftp: SFTPWrapper, localPath: string, remotePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    sftp.fastPut(localPath, remotePath, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function sftpWriteFile(
  sftp: SFTPWrapper,
  remotePath: string,
  content: string,
  mode = 0o600
): Promise<void> {
  return new Promise((resolve, reject) => {
    const stream = sftp.createWriteStream(remotePath, { mode });
    stream.on('error', (err: Error) => reject(err));
    stream.on('close', () => resolve());
    stream.end(Buffer.from(content, 'utf-8'));
  });
}

export async function syncWorkspaceOverSsh(opts: {
  nodeId: string;
  localDir: string;
  remoteDir: string;
  envContent?: string;
}): Promise<{ remoteDir: string; bytesSent: number; stdout: string }> {
  if (!SAFE_REMOTE_APP_DIR_REGEX.test(opts.remoteDir)) {
    throw new Error(`Chemin distant non autorisé : ${opts.remoteDir}`);
  }
  const tmpTar = path.join(os.tmpdir(), `secops-bundle-${crypto.randomBytes(6).toString('hex')}.tar.gz`);
  const remoteTar = `/tmp/secops-bundle-${crypto.randomBytes(6).toString('hex')}.tar.gz`;

  try {
    await execFileAsync(
      'tar',
      [
        '--exclude=.git',
        '--exclude=node_modules',
        '--exclude=vendor',
        '--exclude=.venv',
        '--exclude=target',
        '--exclude=.env',
        '-czf',
        tmpTar,
        '-C',
        opts.localDir,
        '.',
      ],
      { timeout: 30000 }
    );
    const stat = await fs.stat(tmpTar);

    const out = await withSshSession(opts.nodeId, async ({ conn }) => {
      const mk = await execOnClient(conn, `mkdir -p ${shellQuote(opts.remoteDir)}`, 15000);
      if (mk.exitCode !== 0) {
        throw new Error(`Création répertoire distant impossible : ${mk.stderr || mk.stdout}`);
      }

      const sftp = await openSftp(conn);
      await sftpFastPut(sftp, tmpTar, remoteTar);

      const extractCmd = `tar -xzf ${shellQuote(remoteTar)} -C ${shellQuote(opts.remoteDir)} && rm -f ${shellQuote(remoteTar)}`;
      const ext = await execOnClient(conn, extractCmd, 45000);
      if (ext.exitCode !== 0) {
        throw new Error(`Extraction archive distante échouée : ${ext.stderr || ext.stdout}`);
      }

      if (opts.envContent !== undefined) {
        await sftpWriteFile(sftp, `${opts.remoteDir}/.env`, opts.envContent, 0o600);
      }

      return ext.stdout;
    });

    return { remoteDir: opts.remoteDir, bytesSent: stat.size, stdout: out };
  } finally {
    await fs.rm(tmpTar, { force: true }).catch(() => {});
  }
}

export async function writeRemoteFileOverSsh(opts: {
  nodeId: string;
  remotePath: string;
  content: string;
  sudoFallback?: boolean;
}): Promise<{ writtenPath: string; usedSudo: boolean }> {
  if (!/^\/(?:etc\/nginx|etc\/traefik|opt\/secops-apps|srv\/secops-apps)\/[a-zA-Z0-9._/-]+$/.test(opts.remotePath) || opts.remotePath.includes('..')) {
    throw new Error(`Chemin de configuration distant non autorisé : ${opts.remotePath}`);
  }

  return withSshSession(opts.nodeId, async ({ conn }) => {
    const sftp = await openSftp(conn);
    try {
      await sftpWriteFile(sftp, opts.remotePath, opts.content, 0o644);
      return { writtenPath: opts.remotePath, usedSudo: false };
    } catch (err) {
      if (!opts.sudoFallback) throw err;
      const tmpRemote = `/tmp/secops-cfg-${crypto.randomBytes(5).toString('hex')}`;
      await sftpWriteFile(sftp, tmpRemote, opts.content, 0o644);
      const mv = await execOnClient(
        conn,
        `sudo -n mkdir -p ${shellQuote(path.posix.dirname(opts.remotePath))} && sudo -n mv ${shellQuote(tmpRemote)} ${shellQuote(opts.remotePath)}`,
        15000
      );
      if (mv.exitCode !== 0) {
        await execOnClient(conn, `rm -f ${shellQuote(tmpRemote)}`, 5000).catch(() => {});
        throw new Error(
          `Permission refusée pour écrire ${opts.remotePath} (${mv.stderr || mv.stdout}). Autorisez sudo NOPASSWD sur mv/nginx ou déployez avec un utilisateur autorisé.`
        );
      }
      return { writtenPath: opts.remotePath, usedSudo: true };
    }
  });
}

export async function testServerNode(id: string): Promise<ServerNode> {
  const nodes = await ensureLocalNodeSeeded();
  const node = nodes.find((n) => n.id === id);
  if (!node) throw new Error('Serveur introuvable.');

  if (node.authMethod === 'local-host') {
    const caps = await detectLocalCapabilities();
    node.status = 'online';
    node.lastLatencyMs = 1;
    node.capabilities = caps;
    node.lastBanner = `Hôte local ${caps.osInfo}`;
    node.lastCheckedAt = new Date().toISOString();
    await writeJson(getNodesFile(), nodes);
    return node;
  }

  const targetHost = node.wireguardIp || node.host;
  const tcpRes = await probeTcpSshBanner(targetHost, node.sshPort);
  if (!tcpRes.ok) {
    node.status = 'offline';
    node.lastLatencyMs = tcpRes.latencyMs;
    node.lastBanner = tcpRes.banner;
    node.capabilities = {
      osInfo: 'Hôte injoignable',
      dockerAvailable: false,
      composeAvailable: false,
      nginxAvailable: false,
      traefikAvailable: false,
      gitAvailable: false,
      sshAuthOk: false,
      checkedAt: new Date().toISOString(),
    };
    node.lastCheckedAt = new Date().toISOString();
    await writeJson(getNodesFile(), nodes);
    return node;
  }

  // Attempt real SSH2 authentication & host capability inspection
  try {
    const start = Date.now();
    const inspect = await withSshSession(id, async ({ conn, hostFingerprint }) => {
      const cmd = [
        'echo "OS=$(uname -srm)"',
        'command -v docker >/dev/null 2>&1 && echo "DOCKER=1" || echo "DOCKER=0"',
        '(docker compose version >/dev/null 2>&1 || command -v docker-compose >/dev/null 2>&1) && echo "COMPOSE=1" || echo "COMPOSE=0"',
        'command -v nginx >/dev/null 2>&1 && echo "NGINX=1" || echo "NGINX=0"',
        'command -v traefik >/dev/null 2>&1 && echo "TRAEFIK=1" || echo "TRAEFIK=0"',
        'command -v git >/dev/null 2>&1 && echo "GIT=1" || echo "GIT=0"',
      ].join(' ; ');
      const res = await execOnClient(conn, cmd, 12000);
      return { res, hostFingerprint };
    });

    const lines = inspect.res.stdout.split('\n');
    const getVal = (k: string) => lines.find((l) => l.startsWith(`${k}=`))?.slice(k.length + 1).trim() || '';
    const caps: NodeCapabilities = {
      osInfo: getVal('OS') || 'Linux SSH',
      dockerAvailable: getVal('DOCKER') === '1',
      composeAvailable: getVal('COMPOSE') === '1',
      nginxAvailable: getVal('NGINX') === '1',
      traefikAvailable: getVal('TRAEFIK') === '1',
      gitAvailable: getVal('GIT') === '1',
      sshAuthOk: true,
      checkedAt: new Date().toISOString(),
    };

    node.status = 'online';
    node.lastLatencyMs = Math.max(1, Date.now() - start);
    node.knownHostFingerprint = inspect.hostFingerprint || node.knownHostFingerprint;
    node.capabilities = caps;
    node.lastBanner = `${tcpRes.banner} · Auth Ed25519 OK (${caps.osInfo})`;
    node.lastCheckedAt = new Date().toISOString();
    await writeJson(getNodesFile(), nodes);
    return node;
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Authentification Ed25519 refusée';
    node.status = 'online';
    node.lastLatencyMs = tcpRes.latencyMs;
    node.capabilities = {
      osInfo: tcpRes.banner,
      dockerAvailable: false,
      composeAvailable: false,
      nginxAvailable: false,
      traefikAvailable: false,
      gitAvailable: false,
      sshAuthOk: false,
      checkedAt: new Date().toISOString(),
    };
    node.lastBanner = `${tcpRes.banner} · Auth SSH en attente (${reason.slice(0, 90)})`;
    node.lastCheckedAt = new Date().toISOString();
    await writeJson(getNodesFile(), nodes);
    return node;
  }
}

export type NodeDiagnosticCommand =
  | 'system-info'
  | 'docker-ps'
  | 'nginx-test'
  | 'disk-space'
  | 'listening-ports';

export async function execNodeDiagnostic(
  nodeId: string,
  commandKey: NodeDiagnosticCommand
): Promise<{
  nodeId: string;
  nodeName: string;
  commandKey: NodeDiagnosticCommand;
  commandLabel: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}> {
  const nodes = await ensureLocalNodeSeeded();
  const node = nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error('Nœud serveur introuvable.');

  const COMMANDS: Record<NodeDiagnosticCommand, { label: string; cmd: string; localArgs: [string, string[]] }> = {
    'system-info': {
      label: 'uname -a && uptime && free -m',
      cmd: 'uname -a && uptime && (free -m || true)',
      localArgs: ['uname', ['-a']],
    },
    'docker-ps': {
      label: 'docker ps --format table',
      cmd: 'docker ps --format "table {{.Names}}\\t{{.Image}}\\t{{.Status}}\\t{{.Ports}}"',
      localArgs: ['docker', ['ps', '--format', 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}']],
    },
    'nginx-test': {
      label: 'nginx -t',
      cmd: 'sudo -n nginx -t 2>&1 || nginx -t 2>&1',
      localArgs: ['nginx', ['-t']],
    },
    'disk-space': {
      label: 'df -h / /opt',
      cmd: 'df -h / /opt 2>/dev/null || df -h /',
      localArgs: ['df', ['-h', '/']],
    },
    'listening-ports': {
      label: 'ss -tulnp',
      cmd: 'ss -tulnp 2>/dev/null | head -n 40 || netstat -tulnp 2>/dev/null | head -n 40',
      localArgs: ['ss', ['-tulnp']],
    },
  };

  const entry = COMMANDS[commandKey];
  if (!entry) throw new Error('Commande de diagnostic non autorisée.');

  const start = Date.now();
  if (node.authMethod === 'local-host') {
    try {
      const { stdout, stderr } = await execFileAsync(entry.localArgs[0], entry.localArgs[1], {
        timeout: 10000,
      });
      return {
        nodeId: node.id,
        nodeName: node.name,
        commandKey,
        commandLabel: entry.label,
        exitCode: 0,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        durationMs: Date.now() - start,
      };
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
      return {
        nodeId: node.id,
        nodeName: node.name,
        commandKey,
        commandLabel: entry.label,
        exitCode: typeof e.code === 'number' ? e.code : 1,
        stdout: e.stdout?.trim() || '',
        stderr: e.stderr?.trim() || e.message || 'Commande indisponible sur hôte local',
        durationMs: Date.now() - start,
      };
    }
  }

  const res = await execRemoteSshCommand(node.id, entry.cmd, 20000);
  return {
    nodeId: node.id,
    nodeName: node.name,
    commandKey,
    commandLabel: entry.label,
    exitCode: res.exitCode,
    stdout: res.stdout,
    stderr: res.stderr,
    durationMs: Date.now() - start,
  };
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
  const stored = await readJson<StoredMinioConfig | null>(getMinioFile(), null);
  const logs = await readJson<MinioSyncLog[]>(getS3SyncLogFile(), []);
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

  const prev = await readJson<StoredMinioConfig | null>(getMinioFile(), null);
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
  await writeJson(getMinioFile(), next);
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
  const stored = await readJson<StoredMinioConfig | null>(getMinioFile(), null);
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

  await writeJson(getMinioFile(), stored);
  const ov = await getMinioOverview();
  return ov.config;
}

export async function syncBackupsToMinio(): Promise<{
  syncedCount: number;
  failedCount: number;
  logs: MinioSyncLog[];
}> {
  const stored = await readJson<StoredMinioConfig | null>(getMinioFile(), null);
  if (!stored || !stored.encryptedSecretKey) {
    throw new Error('Stockage MinIO non configuré.');
  }
  const secretKey = await decryptSecretText(stored.encryptedSecretKey);
  const backups = await getBackupsOverview();
  const successRecords = backups.records.filter((r) => r.status === 'success' && r.fileName);
  const prevLogs = await readJson<MinioSyncLog[]>(getS3SyncLogFile(), []);
  const alreadySynced = new Set(prevLogs.filter((l) => l.status === 'success').map((l) => l.fileName));

  const newLogs: MinioSyncLog[] = [];
  let syncedCount = 0;
  let failedCount = 0;

  for (const rec of successRecords.slice(0, 10)) {
    if (alreadySynced.has(rec.fileName)) continue;
    const archivesDir = getBackupsArchivesDir();
    const filePath = path.resolve(archivesDir, rec.fileName);
    if (!filePath.startsWith(archivesDir + path.sep)) continue;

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
  await writeJson(getS3SyncLogFile(), merged);
  return { syncedCount, failedCount, logs: merged };
}

export async function getServerNodeById(nodeId: string): Promise<ServerNode | undefined> {
  const nodes = await ensureLocalNodeSeeded();
  return nodes.find((n) => n.id === nodeId);
}

export async function runRemoteSshCheck(nodeId: string): Promise<string> {
  const updated = await testServerNode(nodeId);
  if (updated.authMethod === 'local-host') {
    return `Serveur local (${updated.capabilities?.osInfo || os.hostname()})${
      updated.capabilities?.dockerAvailable ? ' · Docker actif' : ''
    }`;
  }
  const addr = `${updated.sshUser}@${updated.wireguardIp || updated.host}:${updated.sshPort}`;
  if (updated.capabilities?.sshAuthOk) {
    return `SSH Ed25519 OK sur ${addr} (${updated.capabilities.osInfo})`;
  }
  return `Nœud distant ${addr} — ${updated.lastBanner || 'SSH non authentifié'}`;
}
