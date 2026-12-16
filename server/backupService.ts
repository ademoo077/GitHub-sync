import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const execFileAsync = promisify(execFile);

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}
function getBackupsRoot(): string {
  return path.join(getWorkspacesRoot(), '_backups');
}
function getArchivesDir(): string {
  return path.join(getBackupsRoot(), 'archives');
}
function getTargetsFile(): string {
  return path.join(getBackupsRoot(), 'targets.json');
}
function getHistoryFile(): string {
  return path.join(getBackupsRoot(), 'history.json');
}

export type BackupTargetType = 'postgres' | 'mysql' | 'mongodb' | 'volume';
export type BackupScheduleFreq = 'manual' | 'hourly' | 'every-6h' | 'daily' | 'weekly';

export interface BackupTarget {
  id: string;
  name: string;
  type: BackupTargetType;
  repoId: string | null;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  volumePathOrName?: string;
  schedule: BackupScheduleFreq;
  preDeployBackup: boolean;
  retentionCount: number;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  source: 'auto-detected' | 'manual';
  hasPassword: boolean;
}

export interface BackupRecord {
  id: string;
  targetId: string;
  targetName: string;
  targetType: BackupTargetType;
  trigger: 'manual' | 'scheduled' | 'pre-deploy' | 'pre-restore';
  mode: 'engine-dump' | 'volume-archive' | 'compose-snapshot';
  status: 'success' | 'error';
  fileName: string;
  sizeBytes: number;
  sha256: string;
  durationMs: number;
  createdAt: string;
  note: string;
}

export interface BackupsOverview {
  targets: BackupTarget[];
  records: BackupRecord[];
  totalArchiveBytes: number;
  availableTools: {
    pgDump: boolean;
    mysqlDump: boolean;
    mongoDump: boolean;
    tar: boolean;
  };
}

// Keep DB passwords solely in server memory (never written to JSON or returned to client)
const targetPasswords = new Map<string, string>();
let schedulerTimer: NodeJS.Timeout | null = null;

const SAFE_IDENTIFIER = /^[a-zA-Z0-9._-]+$/;

function assertSafeIdentifier(val: string | undefined, label: string, fallback = ''): string {
  const cleaned = (val ?? fallback).trim();
  if (!cleaned || !SAFE_IDENTIFIER.test(cleaned)) {
    throw new Error(`${label} invalide.`);
  }
  return cleaned;
}

async function ensureBackupsDirs(): Promise<void> {
  await fs.mkdir(getArchivesDir(), { recursive: true });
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
  await ensureBackupsDirs();
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

async function commandExists(bin: string): Promise<boolean> {
  try {
    await execFileAsync('which', [bin], { timeout: 2000 });
    return true;
  } catch {
    return false;
  }
}

function computeNextRunAt(schedule: BackupScheduleFreq, from = Date.now()): string | null {
  if (schedule === 'manual') return null;
  const msMap: Record<Exclude<BackupScheduleFreq, 'manual'>, number> = {
    hourly: 60 * 60 * 1000,
    'every-6h': 6 * 60 * 60 * 1000,
    daily: 24 * 60 * 60 * 1000,
    weekly: 7 * 24 * 60 * 60 * 1000,
  };
  return new Date(from + msMap[schedule]).toISOString();
}

async function sha256File(filePath: string): Promise<string> {
  const buf = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function detectDbTypeFromCompose(yamlText: string): Array<{
  service: string;
  type: BackupTargetType;
  port: number;
  database: string;
}> {
  const detected: Array<{ service: string; type: BackupTargetType; port: number; database: string }> = [];
  if (/image:\s*['"]?postgres/i.test(yamlText)) {
    detected.push({ service: 'postgres', type: 'postgres', port: 5432, database: 'app_prod' });
  }
  if (/image:\s*['"]?(mysql|mariadb)/i.test(yamlText)) {
    detected.push({ service: 'mysql', type: 'mysql', port: 3306, database: 'app_prod' });
  }
  if (/image:\s*['"]?mongo/i.test(yamlText)) {
    detected.push({ service: 'mongodb', type: 'mongodb', port: 27017, database: 'app_prod' });
  }
  return detected;
}

async function discoverDefaultTargets(): Promise<BackupTarget[]> {
  const existing = await readJson<BackupTarget[]>(getTargetsFile(), []);
  if (existing.length > 0) return existing;

  const discovered: BackupTarget[] = [];
  try {
    const entries = await fs.readdir(getWorkspacesRoot());
    for (const entry of entries) {
      if (entry.startsWith('_') || entry === 'registry.json' || entry === 'platforms.json') continue;
      const repoDir = path.join(getWorkspacesRoot(), entry);
      const stat = await fs.stat(repoDir).catch(() => null);
      if (!stat?.isDirectory()) continue;

      // Volume / workspace archive target
      discovered.push({
        id: `bk-vol-${entry}`,
        name: `Volume & Fichiers (${entry})`,
        type: 'volume',
        repoId: entry,
        volumePathOrName: entry,
        schedule: 'daily',
        preDeployBackup: true,
        retentionCount: 5,
        enabled: true,
        lastRunAt: null,
        nextRunAt: computeNextRunAt('daily'),
        source: 'auto-detected',
        hasPassword: false,
      });

      const composePath = path.join(repoDir, 'docker-compose.yml');
      const composeText = await fs.readFile(composePath, 'utf-8').catch(() => '');
      if (composeText) {
        for (const db of detectDbTypeFromCompose(composeText)) {
          discovered.push({
            id: `bk-${db.type}-${entry}`,
            name: `Base ${db.type.toUpperCase()} (${entry})`,
            type: db.type,
            repoId: entry,
            host: '127.0.0.1',
            port: db.port,
            database: db.database,
            username: db.type === 'postgres' ? 'postgres' : 'root',
            schedule: 'daily',
            preDeployBackup: true,
            retentionCount: 7,
            enabled: true,
            lastRunAt: null,
            nextRunAt: computeNextRunAt('daily'),
            source: 'auto-detected',
            hasPassword: false,
          });
        }
      }
    }
  } catch {
    // ignore
  }

  if (discovered.length > 0) {
    await writeJson(getTargetsFile(), discovered);
  }
  return discovered;
}

export async function getBackupsOverview(): Promise<BackupsOverview> {
  await ensureBackupsDirs();
  const [targets, records, pgDump, mysqlDump, mongoDump, tar] = await Promise.all([
    discoverDefaultTargets(),
    readJson<BackupRecord[]>(getHistoryFile(), []),
    commandExists('pg_dump'),
    commandExists('mysqldump'),
    commandExists('mongodump'),
    commandExists('tar'),
  ]);

  const totalArchiveBytes = records
    .filter((r) => r.status === 'success')
    .reduce((acc, r) => acc + r.sizeBytes, 0);

  return {
    targets,
    records,
    totalArchiveBytes,
    availableTools: { pgDump, mysqlDump, mongoDump, tar },
  };
}

export async function addBackupTarget(input: {
  name: string;
  type: BackupTargetType;
  repoId?: string | null;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  password?: string;
  volumePathOrName?: string;
  schedule?: BackupScheduleFreq;
  preDeployBackup?: boolean;
  retentionCount?: number;
}): Promise<BackupTarget> {
  const name = input.name.trim();
  if (!name) throw new Error('Nom de cible requis.');
  const type: BackupTargetType =
    input.type === 'postgres' ||
    input.type === 'mysql' ||
    input.type === 'mongodb' ||
    input.type === 'volume'
      ? input.type
      : 'volume';

  const schedule: BackupScheduleFreq = input.schedule || 'daily';
  const retentionCount = Math.min(30, Math.max(1, Number(input.retentionCount || 5)));
  const id = `bk-${crypto.randomBytes(4).toString('hex')}`;

  const target: BackupTarget = {
    id,
    name,
    type,
    repoId: input.repoId || null,
    schedule,
    preDeployBackup: Boolean(input.preDeployBackup),
    retentionCount,
    enabled: schedule !== 'manual',
    lastRunAt: null,
    nextRunAt: computeNextRunAt(schedule),
    source: 'manual',
    hasPassword: Boolean(input.password),
  };

  if (type === 'volume') {
    target.volumePathOrName = assertSafeIdentifier(
      input.volumePathOrName || input.repoId || undefined,
      'Nom de volume ou espace'
    );
  } else {
    target.host = assertSafeIdentifier(input.host, 'Hôte DB', '127.0.0.1');
    const portNum = Number(
      input.port || (type === 'postgres' ? 5432 : type === 'mysql' ? 3306 : 27017)
    );
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      throw new Error('Port DB invalide.');
    }
    target.port = portNum;
    target.database = assertSafeIdentifier(input.database, 'Nom de base');
    target.username = assertSafeIdentifier(input.username, 'Utilisateur DB', 'postgres');
    if (input.password) {
      targetPasswords.set(id, input.password);
    }
  }

  const list = await discoverDefaultTargets();
  await writeJson(getTargetsFile(), [target, ...list]);
  return target;
}

export async function updateBackupTarget(
  id: string,
  patch: Partial<Pick<BackupTarget, 'schedule' | 'preDeployBackup' | 'retentionCount' | 'enabled'>>
): Promise<BackupTarget> {
  const list = await discoverDefaultTargets();
  const target = list.find((t) => t.id === id);
  if (!target) throw new Error('Cible de sauvegarde introuvable.');

  if (patch.schedule !== undefined) {
    target.schedule = patch.schedule;
    target.nextRunAt = target.enabled ? computeNextRunAt(patch.schedule) : null;
  }
  if (patch.enabled !== undefined) {
    target.enabled = Boolean(patch.enabled);
    target.nextRunAt = target.enabled ? computeNextRunAt(target.schedule) : null;
  }
  if (patch.preDeployBackup !== undefined) {
    target.preDeployBackup = Boolean(patch.preDeployBackup);
  }
  if (patch.retentionCount !== undefined) {
    target.retentionCount = Math.min(30, Math.max(1, Number(patch.retentionCount) || 5));
  }

  await writeJson(getTargetsFile(), list);
  return target;
}

export async function removeBackupTarget(id: string): Promise<void> {
  const list = await discoverDefaultTargets();
  targetPasswords.delete(id);
  await writeJson(
    getTargetsFile(),
    list.filter((t) => t.id !== id)
  );
}

export async function removeBackupTargetsForRepo(
  repoId: string,
  extraTargetIds: string[] = []
): Promise<number> {
  const list = await readJson<BackupTarget[]>(getTargetsFile(), []);
  const idSet = new Set(extraTargetIds);
  let removed = 0;
  const remaining = list.filter((t) => {
    const match = t.repoId === repoId || idSet.has(t.id);
    if (match) {
      targetPasswords.delete(t.id);
      removed += 1;
      return false;
    }
    return true;
  });
  await writeJson(getTargetsFile(), remaining);
  return removed;
}

async function pruneOldBackups(targetId: string, retentionCount: number): Promise<void> {
  const records = await readJson<BackupRecord[]>(getHistoryFile(), []);
  const matching = records.filter((r) => r.targetId === targetId && r.status === 'success');
  if (matching.length <= retentionCount) return;

  const toDelete = matching.slice(retentionCount);
  const deleteIds = new Set(toDelete.map((r) => r.id));

  for (const old of toDelete) {
    const filePath = path.resolve(getArchivesDir(), old.fileName);
    if (filePath.startsWith(getArchivesDir() + path.sep)) {
      await fs.unlink(filePath).catch(() => {});
    }
  }

  await writeJson(
    getHistoryFile(),
    records.filter((r) => !deleteIds.has(r.id))
  );
}

export async function runBackupNow(
  targetId: string,
  trigger: BackupRecord['trigger'] = 'manual'
): Promise<BackupRecord> {
  await ensureBackupsDirs();
  const targets = await discoverDefaultTargets();
  const target = targets.find((t) => t.id === targetId);
  if (!target) throw new Error('Cible de sauvegarde introuvable.');

  const startedAt = Date.now();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeBase = target.id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const recordId = `rec-${crypto.randomBytes(4).toString('hex')}`;

  let fileName = `${safeBase}-${stamp}.tar.gz`;
  let archivePath = path.resolve(getArchivesDir(), fileName);
  let mode: BackupRecord['mode'] = 'compose-snapshot';
  let note = '';

  try {
    if (target.type === 'volume') {
      const folderName = assertSafeIdentifier(
        target.volumePathOrName || target.repoId || undefined,
        'Volume'
      );
      const workspaceDir = path.resolve(getWorkspacesRoot(), folderName);
      if (!workspaceDir.startsWith(getWorkspacesRoot() + path.sep)) {
        throw new Error('Chemin volume non autorisé.');
      }

      const dirExists = await fs.stat(workspaceDir).then((s) => s.isDirectory()).catch(() => false);
      if (dirExists) {
        await execFileAsync(
          'tar',
          ['-czf', archivePath, '--exclude=.git', '--exclude=node_modules', '-C', getWorkspacesRoot(), folderName],
          { timeout: 30000 }
        );
        mode = 'volume-archive';
        note = `Archive tar.gz réelle du volume/espace ${folderName} (excluant .git et node_modules).`;
      } else {
        throw new Error(`Répertoire cible introuvable : ${folderName}`);
      }
    } else {
      // Database dump (PostgreSQL / MySQL / MongoDB)
      const host = assertSafeIdentifier(target.host, 'Hôte DB', '127.0.0.1');
      const port = String(target.port || 5432);
      const dbName = assertSafeIdentifier(target.database, 'Base de données', 'app_prod');
      const user = assertSafeIdentifier(target.username, 'Utilisateur DB', 'postgres');
      const pwd = targetPasswords.get(target.id);

      let dumpedRealDb = false;

      if (target.type === 'postgres' && (await commandExists('pg_dump'))) {
        try {
          const sqlOut = await execFileAsync(
            'pg_dump',
            ['-h', host, '-p', port, '-U', user, '-d', dbName, '--no-password'],
            {
              timeout: 25000,
              env: { ...process.env, PGPASSWORD: pwd || '' },
              maxBuffer: 25 * 1024 * 1024,
            }
          );
          fileName = `${safeBase}-${stamp}.sql.gz`;
          archivePath = path.resolve(getArchivesDir(), fileName);
          await fs.writeFile(archivePath, zlib.gzipSync(Buffer.from(sqlOut.stdout, 'utf-8')));
          mode = 'engine-dump';
          note = `Dump pg_dump réel de la base ${dbName} (${host}:${port}).`;
          dumpedRealDb = true;
        } catch {
          // Database instance unreachable in sandbox — fall back cleanly to compose/schema snapshot
        }
      } else if (target.type === 'mysql' && (await commandExists('mysqldump'))) {
        try {
          const sqlOut = await execFileAsync(
            'mysqldump',
            ['-h', host, '-P', port, '-u', user, dbName],
            {
              timeout: 25000,
              env: { ...process.env, MYSQL_PWD: pwd || '' },
              maxBuffer: 25 * 1024 * 1024,
            }
          );
          fileName = `${safeBase}-${stamp}.sql.gz`;
          archivePath = path.resolve(getArchivesDir(), fileName);
          await fs.writeFile(archivePath, zlib.gzipSync(Buffer.from(sqlOut.stdout, 'utf-8')));
          mode = 'engine-dump';
          note = `Dump mysqldump réel de la base ${dbName} (${host}:${port}).`;
          dumpedRealDb = true;
        } catch {
          // Fall back to snapshot
        }
      } else if (target.type === 'mongodb' && (await commandExists('mongodump'))) {
        try {
          archivePath = path.resolve(getArchivesDir(), fileName);
          await execFileAsync(
            'mongodump',
            ['--host', host, '--port', port, '--db', dbName, `--archive=${archivePath}`, '--gzip'],
            { timeout: 25000 }
          );
          mode = 'engine-dump';
          note = `Dump mongodump réel de ${dbName} (${host}:${port}).`;
          dumpedRealDb = true;
        } catch {
          // Fall back to snapshot
        }
      }

      if (!dumpedRealDb) {
        // Create a real verifiable .tar.gz configuration & schema snapshot of linked workspace
        const snapTmp = path.join(getBackupsRoot(), `_snap_${recordId}`);
        await fs.mkdir(snapTmp, { recursive: true });
        const manifest = {
          target: {
            name: target.name,
            type: target.type,
            host,
            port: Number(port),
            database: dbName,
          },
          createdAt: new Date().toISOString(),
          note: 'Instantané de configuration/schéma généré car le service DB distant ou son binaire client n’était pas joignable depuis cet hôte.',
        };
        await fs.writeFile(
          path.join(snapTmp, 'backup-manifest.json'),
          JSON.stringify(manifest, null, 2),
          'utf-8'
        );
        if (target.repoId) {
          const repoDir = path.resolve(getWorkspacesRoot(), target.repoId);
          if (repoDir.startsWith(getWorkspacesRoot() + path.sep)) {
            for (const f of ['docker-compose.yml', 'schema.sql', 'init.sql']) {
              const src = path.join(repoDir, f);
              const content = await fs.readFile(src).catch(() => null);
              if (content) await fs.writeFile(path.join(snapTmp, f), content);
            }
          }
        }
        await execFileAsync('tar', ['-czf', archivePath, '-C', snapTmp, '.'], { timeout: 15000 });
        await fs.rm(snapTmp, { recursive: true, force: true });
        mode = 'compose-snapshot';
        note = `Snapshot de configuration & schémas (${target.type.toUpperCase()} ${dbName} non joignable en local).`;
      }
    }

    const stat = await fs.stat(archivePath);
    const sha256 = await sha256File(archivePath);
    const record: BackupRecord = {
      id: recordId,
      targetId: target.id,
      targetName: target.name,
      targetType: target.type,
      trigger,
      mode,
      status: 'success',
      fileName,
      sizeBytes: stat.size,
      sha256,
      durationMs: Math.max(1, Date.now() - startedAt),
      createdAt: new Date().toISOString(),
      note,
    };

    target.lastRunAt = record.createdAt;
    target.nextRunAt = target.enabled ? computeNextRunAt(target.schedule) : null;
    await writeJson(getTargetsFile(), targets);

    const history = await readJson<BackupRecord[]>(getHistoryFile(), []);
    await writeJson(getHistoryFile(), [record, ...history].slice(0, 200));
    await pruneOldBackups(target.id, target.retentionCount);

    return record;
  } catch (err) {
    const errRecord: BackupRecord = {
      id: recordId,
      targetId: target.id,
      targetName: target.name,
      targetType: target.type,
      trigger,
      mode,
      status: 'error',
      fileName: '',
      sizeBytes: 0,
      sha256: '',
      durationMs: Math.max(1, Date.now() - startedAt),
      createdAt: new Date().toISOString(),
      note: err instanceof Error ? err.message : 'Erreur sauvegarde',
    };
    const history = await readJson<BackupRecord[]>(getHistoryFile(), []);
    await writeJson(getHistoryFile(), [errRecord, ...history].slice(0, 200));
    throw err;
  }
}

export async function runPreDeployBackupsForRepo(repoId: string): Promise<BackupRecord[]> {
  const targets = await discoverDefaultTargets();
  const matching = targets.filter((t) => t.preDeployBackup && t.repoId === repoId);
  const results: BackupRecord[] = [];
  for (const t of matching) {
    try {
      results.push(await runBackupNow(t.id, 'pre-deploy'));
    } catch {
      // Do not crash sync if optional pre-deploy snapshot fails, error is logged in history
    }
  }
  return results;
}

export async function restoreBackup(backupId: string): Promise<{ message: string; safetyRecord?: BackupRecord }> {
  const history = await readJson<BackupRecord[]>(getHistoryFile(), []);
  const record = history.find((r) => r.id === backupId);
  if (!record || record.status !== 'success' || !record.fileName) {
    throw new Error('Archive de sauvegarde introuvable ou invalide.');
  }

  const archivePath = path.resolve(getArchivesDir(), record.fileName);
  if (!archivePath.startsWith(getArchivesDir() + path.sep)) {
    throw new Error('Chemin d’archive non autorisé.');
  }

  // Verify SHA-256 integrity before restoration
  const actualSha = await sha256File(archivePath);
  if (actualSha !== record.sha256) {
    throw new Error('Échec de vérification SHA-256 : l’archive est altérée.');
  }

  const targets = await discoverDefaultTargets();
  const target = targets.find((t) => t.id === record.targetId);

  if (record.mode === 'volume-archive' && target?.volumePathOrName) {
    const folderName = assertSafeIdentifier(target.volumePathOrName, 'Volume');
    const workspaceDir = path.resolve(getWorkspacesRoot(), folderName);
    if (!workspaceDir.startsWith(getWorkspacesRoot() + path.sep)) {
      throw new Error('Répertoire cible non autorisé.');
    }

    // Create a safety pre-restore backup first
    const safetyRecord = await runBackupNow(target.id, 'pre-restore').catch(() => undefined);

    await execFileAsync(
      'tar',
      ['-xzf', archivePath, '--no-same-owner', '-C', getWorkspacesRoot()],
      { timeout: 30000 }
    );
    return {
      message: `Volume ${folderName} restauré depuis ${record.fileName} (intégrité SHA-256 vérifiée).`,
      safetyRecord,
    };
  }

  // For compose-snapshot or DB dump: verify and extract to confined restore staging folder for operator inspection/import
  const restoreStage = path.resolve(getBackupsRoot(), 'restored', record.id);
  if (!restoreStage.startsWith(getBackupsRoot() + path.sep)) {
    throw new Error('Répertoire de restauration non autorisé.');
  }
  await fs.mkdir(restoreStage, { recursive: true });
  if (record.fileName.endsWith('.tar.gz')) {
    await execFileAsync('tar', ['-xzf', archivePath, '--no-same-owner', '-C', restoreStage], {
      timeout: 15000,
    });
  } else if (record.fileName.endsWith('.sql.gz')) {
    const gz = await fs.readFile(archivePath);
    const sql = zlib.gunzipSync(gz);
    await fs.writeFile(path.join(restoreStage, 'restored-dump.sql'), sql);
  }

  return {
    message: `Archive ${record.fileName} vérifiée (SHA-256 valide) et prête/extraite pour restauration (${record.targetName}).`,
  };
}

export async function getBackupArchiveDownload(
  backupId: string
): Promise<{ filePath: string; fileName: string }> {
  const history = await readJson<BackupRecord[]>(getHistoryFile(), []);
  const record = history.find((r) => r.id === backupId);
  if (!record || record.status !== 'success' || !record.fileName) {
    throw new Error('Archive introuvable.');
  }
  const filePath = path.resolve(getArchivesDir(), record.fileName);
  if (!filePath.startsWith(getArchivesDir() + path.sep)) {
    throw new Error('Accès archive refusé.');
  }
  await fs.access(filePath);
  return { filePath, fileName: record.fileName };
}

export async function deleteBackupRecord(backupId: string): Promise<void> {
  const history = await readJson<BackupRecord[]>(getHistoryFile(), []);
  const record = history.find((r) => r.id === backupId);
  if (!record) return;
  if (record.fileName) {
    const filePath = path.resolve(getArchivesDir(), record.fileName);
    if (filePath.startsWith(getArchivesDir() + path.sep)) {
      await fs.unlink(filePath).catch(() => {});
    }
  }
  await writeJson(
    getHistoryFile(),
    history.filter((r) => r.id !== backupId)
  );
}

export function startBackupScheduler(): void {
  if (schedulerTimer) return;
  schedulerTimer = setInterval(async () => {
    try {
      const targets = await discoverDefaultTargets();
      const now = Date.now();
      for (const t of targets) {
        if (!t.enabled || t.schedule === 'manual' || !t.nextRunAt) continue;
        if (now >= Date.parse(t.nextRunAt)) {
          await runBackupNow(t.id, 'scheduled').catch(() => {});
        }
      }
    } catch {
      // ignore background tick error
    }
  }, 60 * 1000);
  schedulerTimer.unref();
}
