import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getPlatformsFile(): string {
  return path.join(getWorkspacesRoot(), 'platforms.json');
}

function getSlaHistoryFile(): string {
  return path.join(getWorkspacesRoot(), 'sla-history.json');
}

export interface SlaProbeSample {
  platformId: string;
  platformName: string;
  timestamp: string;
  reachable: boolean;
  statusCode: number | null;
  latencyMs: number;
  tlsValid: boolean | null;
  tlsDaysRemaining: number | null;
  headersPresent: number;
  headersTotal: number;
}

export interface SecurityHeaderCheck {
  header: string;
  present: boolean;
  value: string | null;
  recommendation: string;
}

export interface PlatformProbeResult {
  checkedAt: string;
  reachable: boolean;
  statusCode: number | null;
  latencyMs: number;
  tlsValid: boolean | null;
  tlsProtocol: string | null;
  tlsIssuer: string | null;
  tlsDaysRemaining: number | null;
  headers: SecurityHeaderCheck[];
  error?: string;
}

export interface HostedPlatform {
  id: string;
  name: string;
  url: string;
  environment: 'production' | 'staging' | 'api';
  linkedRepoId: string | null;
  createdAt: string;
  lastProbe: PlatformProbeResult | null;
}

export interface SecurityFinding {
  id: string;
  scope: 'repository' | 'docker' | 'network';
  severity: 'critical' | 'warning' | 'info';
  targetId: string;
  targetName: string;
  title: string;
  description: string;
  remediationAction?: 'harden-gitignore' | 'add-security-policy' | 'isolate-compose-db';
  remediationLabel?: string;
}

export interface HostTelemetry {
  hostname: string;
  platform: string;
  arch: string;
  uptimeSeconds: number;
  cpuCount: number;
  loadAvg1m: number;
  memoryTotalMb: number;
  memoryUsedMb: number;
  memoryUsedPct: number;
}

export interface SecurityAuditSummary {
  auditedAt: string;
  host: HostTelemetry;
  findings: SecurityFinding[];
  passedChecks: Array<{ id: string; title: string; targetName: string }>;
}

const REQUIRED_HEADERS: Array<{ header: string; recommendation: string }> = [
  {
    header: 'strict-transport-security',
    recommendation: 'Activer HSTS (max-age=31536000; includeSubDomains)',
  },
  {
    header: 'content-security-policy',
    recommendation: 'Définir une politique CSP restrictive contre XSS',
  },
  {
    header: 'x-content-type-options',
    recommendation: 'Ajouter X-Content-Type-Options: nosniff',
  },
  {
    header: 'x-frame-options',
    recommendation: 'Ajouter X-Frame-Options: DENY ou SAMEORIGIN',
  },
  {
    header: 'referrer-policy',
    recommendation: 'Configurer Referrer-Policy: strict-origin-when-cross-origin',
  },
  {
    header: 'permissions-policy',
    recommendation: 'Restreindre les API navigateur via Permissions-Policy',
  },
];

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal'
  ) {
    return true;
  }

  const ipv4Mapped = lower.startsWith('::ffff:') ? lower.slice(7) : lower;
  const ipVersion = net.isIP(ipv4Mapped);
  if (ipVersion === 4) {
    const parts = ipv4Mapped.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  } else if (net.isIP(lower) === 6) {
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

export function validateExternalPlatformUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL de plateforme invalide.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Seuls les protocoles http:// et https:// sont acceptés.');
  }
  if (!parsed.hostname || isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Les adresses locales, privées ou de métadonnées sont bloquées.');
  }
  return parsed;
}

async function readPlatforms(): Promise<HostedPlatform[]> {
  try {
    const raw = await fs.readFile(getPlatformsFile(), 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writePlatforms(items: HostedPlatform[]): Promise<void> {
  await fs.mkdir(getWorkspacesRoot(), { recursive: true });
  await fs.writeFile(getPlatformsFile(), JSON.stringify(items, null, 2), 'utf-8');
}

async function appendSlaSample(platform: HostedPlatform, probe: PlatformProbeResult): Promise<void> {
  try {
    await fs.mkdir(getWorkspacesRoot(), { recursive: true });
    let samples: SlaProbeSample[] = [];
    try {
      const raw = await fs.readFile(getSlaHistoryFile(), 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) samples = parsed;
    } catch {
      samples = [];
    }

    const cutoff = Date.now() - 31 * 24 * 60 * 60 * 1000;
    const sample: SlaProbeSample = {
      platformId: platform.id,
      platformName: platform.name,
      timestamp: probe.checkedAt,
      reachable: probe.reachable,
      statusCode: probe.statusCode,
      latencyMs: probe.latencyMs,
      tlsValid: probe.tlsValid,
      tlsDaysRemaining: probe.tlsDaysRemaining,
      headersPresent: probe.headers.filter((h) => h.present).length,
      headersTotal: probe.headers.length,
    };

    const filtered = samples
      .filter((s) => {
        const ts = Date.parse(s.timestamp);
        return !Number.isNaN(ts) && ts >= cutoff;
      })
      .slice(-9999);
    filtered.push(sample);
    await fs.writeFile(getSlaHistoryFile(), JSON.stringify(filtered), 'utf-8');
  } catch {
    // Non-fatal if history write fails
  }
}

async function inspectTls(hostname: string, port: number): Promise<{
  tlsValid: boolean;
  tlsProtocol: string | null;
  tlsIssuer: string | null;
  tlsDaysRemaining: number | null;
}> {
  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host: hostname,
        port,
        servername: hostname,
        rejectUnauthorized: false,
        timeout: 4500,
      },
      () => {
        const authorized = socket.authorized;
        const protocol = socket.getProtocol() || null;
        const cert = socket.getPeerCertificate();
        let issuer: string | null = null;
        let daysRemaining: number | null = null;

        if (cert && Object.keys(cert).length > 0) {
          const rawIssuer = cert.issuer?.O ?? cert.issuer?.CN ?? null;
          issuer = Array.isArray(rawIssuer) ? rawIssuer.join(', ') : rawIssuer;
          if (cert.valid_to) {
            const exp = Date.parse(cert.valid_to);
            if (!Number.isNaN(exp)) {
              daysRemaining = Math.floor((exp - Date.now()) / (1000 * 60 * 60 * 24));
            }
          }
        }
        socket.end();
        resolve({
          tlsValid: authorized,
          tlsProtocol: protocol,
          tlsIssuer: issuer,
          tlsDaysRemaining: daysRemaining,
        });
      }
    );
    socket.on('error', () => {
      resolve({
        tlsValid: false,
        tlsProtocol: null,
        tlsIssuer: null,
        tlsDaysRemaining: null,
      });
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve({
        tlsValid: false,
        tlsProtocol: null,
        tlsIssuer: null,
        tlsDaysRemaining: null,
      });
    });
  });
}

async function runProbe(rawUrl: string): Promise<PlatformProbeResult> {
  const parsed = validateExternalPlatformUrl(rawUrl);
  const start = performance.now();

  let tlsInfo = {
    tlsValid: null as boolean | null,
    tlsProtocol: null as string | null,
    tlsIssuer: null as string | null,
    tlsDaysRemaining: null as number | null,
  };

  if (parsed.protocol === 'https:') {
    const port = parsed.port ? Number(parsed.port) : 443;
    tlsInfo = await inspectTls(parsed.hostname, port);
  }

  try {
    let currentUrl = parsed.toString();
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop += 1) {
      res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: AbortSignal.timeout(6000),
        headers: {
          'User-Agent': 'Git-Sync-Manager-Monitor/1.0',
        },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        const nextUrl = new URL(location, currentUrl);
        validateExternalPlatformUrl(nextUrl.toString());
        currentUrl = nextUrl.toString();
        continue;
      }
      break;
    }
    if (!res) {
      throw new Error('Réponse HTTP vide');
    }
    const latencyMs = Math.round(performance.now() - start);
    const headers: SecurityHeaderCheck[] = REQUIRED_HEADERS.map((item) => {
      const val = res.headers.get(item.header);
      return {
        header: item.header,
        present: Boolean(val),
        value: val,
        recommendation: item.recommendation,
      };
    });

    return {
      checkedAt: new Date().toISOString(),
      reachable: res.ok || res.status < 500,
      statusCode: res.status,
      latencyMs,
      ...tlsInfo,
      headers,
    };
  } catch (err) {
    return {
      checkedAt: new Date().toISOString(),
      reachable: false,
      statusCode: null,
      latencyMs: Math.round(performance.now() - start),
      ...tlsInfo,
      headers: REQUIRED_HEADERS.map((item) => ({
        header: item.header,
        present: false,
        value: null,
        recommendation: item.recommendation,
      })),
      error: err instanceof Error ? err.message : 'Hôte inaccessible',
    };
  }
}

export async function listPlatforms(): Promise<HostedPlatform[]> {
  const existing = await readPlatforms();
  if (existing.length > 0) return existing;

  const initial: HostedPlatform = {
    id: 'plat-github-profile',
    name: 'GitHub Public Edge (ademoo077)',
    url: 'https://github.com/ademoo077',
    environment: 'production',
    linkedRepoId: 'sandbox-platforme',
    createdAt: new Date().toISOString(),
    lastProbe: null,
  };
  initial.lastProbe = await runProbe(initial.url);
  await writePlatforms([initial]);
  await appendSlaSample(initial, initial.lastProbe);
  return [initial];
}

export async function addPlatform(input: {
  name: string;
  url: string;
  environment?: 'production' | 'staging' | 'api';
  linkedRepoId?: string | null;
}): Promise<HostedPlatform> {
  const parsed = validateExternalPlatformUrl(input.url);
  const name = input.name.trim();
  if (!name) throw new Error('Nom de plateforme requis.');

  const probe = await runProbe(parsed.toString());
  const item: HostedPlatform = {
    id: `plat-${crypto.randomBytes(4).toString('hex')}`,
    name,
    url: parsed.toString(),
    environment: input.environment || 'production',
    linkedRepoId: input.linkedRepoId || null,
    createdAt: new Date().toISOString(),
    lastProbe: probe,
  };

  const list = await listPlatforms();
  await writePlatforms([item, ...list]);
  await appendSlaSample(item, probe);
  return item;
}

export async function probePlatform(id: string): Promise<HostedPlatform> {
  const list = await listPlatforms();
  const target = list.find((p) => p.id === id);
  if (!target) throw new Error('Plateforme introuvable.');
  target.lastProbe = await runProbe(target.url);
  await writePlatforms(list);
  await appendSlaSample(target, target.lastProbe);
  return target;
}

export async function removePlatform(id: string): Promise<void> {
  const list = await listPlatforms();
  await writePlatforms(list.filter((p) => p.id !== id));
}

export function getHostTelemetry(): HostTelemetry {
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const totalMb = Math.round(totalBytes / (1024 * 1024));
  const usedMb = Math.round(usedBytes / (1024 * 1024));
  const usedPct = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;

  return {
    hostname: os.hostname(),
    platform: `${os.type()} ${os.release()}`,
    arch: os.arch(),
    uptimeSeconds: Math.round(os.uptime()),
    cpuCount: os.cpus().length,
    loadAvg1m: Number((os.loadavg()[0] || 0).toFixed(2)),
    memoryTotalMb: totalMb,
    memoryUsedMb: usedMb,
    memoryUsedPct: usedPct,
  };
}

export async function runSecurityAudit(): Promise<SecurityAuditSummary> {
  const host = getHostTelemetry();
  const findings: SecurityFinding[] = [];
  const passedChecks: Array<{ id: string; title: string; targetName: string }> = [];

  const wsRoot = getWorkspacesRoot();
  let entries: string[] = [];
  try {
    entries = await fs.readdir(wsRoot);
  } catch {
    entries = [];
  }

  for (const entry of entries) {
    if (entry.startsWith('_') || entry === 'registry.json' || entry === 'platforms.json') continue;
    const repoDir = path.join(wsRoot, entry);
    const stat = await fs.stat(repoDir).catch(() => null);
    if (!stat?.isDirectory()) continue;

    // 1. Check tracked sensitive files in git index
    try {
      const { stdout: tracked } = await execFileAsync('git', ['ls-files'], { cwd: repoDir });
      const trackedFiles = tracked.split('\n').map((s) => s.trim()).filter(Boolean);
      const leaked = trackedFiles.filter(
        (f) =>
          f === '.env' ||
          f.startsWith('.env.') ||
          f.endsWith('.pem') ||
          f.endsWith('.key')
      );
      if (leaked.length > 0) {
        findings.push({
          id: `tracked-secret-${entry}`,
          scope: 'repository',
          severity: 'critical',
          targetId: entry,
          targetName: entry,
          title: 'Fichiers sensibles suivis par Git',
          description: `Les fichiers suivants sont suivis dans l’index Git : ${leaked.join(', ')}.`,
        });
      } else {
        passedChecks.push({
          id: `no-tracked-secrets-${entry}`,
          title: 'Aucun fichier .env ou clé privée indexé dans Git',
          targetName: entry,
        });
      }
    } catch {
      // ignore non-git
    }

    // 2. Check .gitignore secret rules
    const gitignorePath = path.join(repoDir, '.gitignore');
    const gitignore = await fs.readFile(gitignorePath, 'utf-8').catch(() => '');
    const hasEnvIgnore = gitignore.includes('.env');
    const hasKeyIgnore = gitignore.includes('*.key') && gitignore.includes('*.pem');
    if (!hasEnvIgnore || !hasKeyIgnore) {
      findings.push({
        id: `gitignore-hardening-${entry}`,
        scope: 'repository',
        severity: 'warning',
        targetId: entry,
        targetName: entry,
        title: 'Règles .gitignore incomplètes pour les clés & secrets',
        description:
          'Ajoutez *.key, *.pem et .env.* dans .gitignore pour éviter toute fuite accidentelle lors d’un Push Serveur → GitHub.',
        remediationAction: 'harden-gitignore',
        remediationLabel: 'Durcir .gitignore',
      });
    } else {
      passedChecks.push({
        id: `gitignore-ok-${entry}`,
        title: 'Protection .gitignore active (.env, *.pem, *.key)',
        targetName: entry,
      });
    }

    // 3. Check SECURITY.md presence
    const secMdPath = path.join(repoDir, 'SECURITY.md');
    const hasSecMd = await fs.access(secMdPath).then(() => true).catch(() => false);
    if (!hasSecMd) {
      findings.push({
        id: `missing-security-md-${entry}`,
        scope: 'repository',
        severity: 'info',
        targetId: entry,
        targetName: entry,
        title: 'Politique SECURITY.md absente',
        description:
          'Aucun fichier SECURITY.md détecté pour documenter la procédure de signalement de vulnérabilités.',
        remediationAction: 'add-security-policy',
        remediationLabel: 'Créer SECURITY.md',
      });
    } else {
      passedChecks.push({
        id: `sec-md-ok-${entry}`,
        title: 'Politique SECURITY.md présente',
        targetName: entry,
      });
    }

    // 4. Audit docker-compose.yml exposure & network isolation
    const composePath = path.join(repoDir, 'docker-compose.yml');
    const composeContent = await fs.readFile(composePath, 'utf-8').catch(() => '');
    if (composeContent) {
      const exposesDbPort =
        composeContent.includes('"5432:5432"') ||
        composeContent.includes('"3306:3306"') ||
        composeContent.includes('"6379:6379"');
      const hasInternalNet = composeContent.includes('internal: true');
      if (exposesDbPort || !hasInternalNet) {
        findings.push({
          id: `docker-isolation-${entry}`,
          scope: 'network',
          severity: exposesDbPort ? 'critical' : 'warning',
          targetId: entry,
          targetName: entry,
          title: exposesDbPort
            ? 'Port de base de données exposé sur toutes les interfaces (0.0.0.0)'
            : 'Réseau backend-net non marqué internal: true',
          description:
            'Restreignez les ports de base de données à 127.0.0.1, isolez backend-net (internal: true) et activez restart: unless-stopped.',
          remediationAction: 'isolate-compose-db',
          remediationLabel: 'Isoler réseau & DB',
        });
      } else {
        passedChecks.push({
          id: `docker-isolated-${entry}`,
          title: 'Isolation réseau backend-net et ports DB restreints',
          targetName: entry,
        });
      }
    }
  }

  return {
    auditedAt: new Date().toISOString(),
    host,
    findings,
    passedChecks,
  };
}

export async function applySecurityRemediation(
  targetId: string,
  action: 'harden-gitignore' | 'add-security-policy' | 'isolate-compose-db'
): Promise<{ message: string; audit: SecurityAuditSummary }> {
  const cleanedId = targetId.trim();
  if (!cleanedId || !/^[a-zA-Z0-9_-]+$/.test(cleanedId)) {
    throw new Error('Cible invalide.');
  }
  const wsRoot = getWorkspacesRoot();
  const repoDir = path.resolve(wsRoot, cleanedId);
  if (!repoDir.startsWith(wsRoot + path.sep)) {
    throw new Error('Répertoire non autorisé.');
  }

  let message = '';
  if (action === 'harden-gitignore') {
    const gitignorePath = path.join(repoDir, '.gitignore');
    const current = await fs.readFile(gitignorePath, 'utf-8').catch(() => '');
    const lines = new Set(current.split('\n').map((l) => l.trim()).filter(Boolean));
    for (const rule of ['.env', '.env.*', '*.pem', '*.key', 'secrets/', 'uploads/', 'logs/']) {
      lines.add(rule);
    }
    await fs.writeFile(gitignorePath, Array.from(lines).join('\n') + '\n', 'utf-8');
    message = `Règles .gitignore durcies dans ${cleanedId} (prêt à synchroniser).`;
  } else if (action === 'add-security-policy') {
    const secPath = path.join(repoDir, 'SECURITY.md');
    await fs.writeFile(
      secPath,
      `# Politique de Sécurité\n\n## Signalement de vulnérabilité\n\nMerci de signaler toute faille de sécurité de manière responsable avant toute divulgation publique.\n\n## Mesures appliquées\n- Isolation réseau Docker (backend interne)\n- Rotation des secrets et protection .gitignore\n- Synchronisation auditée et snapshots pré-déploiement\n`,
      'utf-8'
    );
    message = `Fichier SECURITY.md créé dans ${cleanedId}.`;
  } else if (action === 'isolate-compose-db') {
    const composePath = path.join(repoDir, 'docker-compose.yml');
    const current = await fs.readFile(composePath, 'utf-8');
    let next = current
      .replace('"5432:5432"', '"127.0.0.1:5432:5432"')
      .replace('"3306:3306"', '"127.0.0.1:3306:3306"')
      .replace('"6379:6379"', '"127.0.0.1:6379:6379"');
    if (!next.includes('internal: true') && next.includes('backend-net:')) {
      next = next.replace(
        /backend-net:\n(\s+)driver: bridge/,
        'backend-net:\n$1driver: bridge\n$1internal: true'
      );
    }
    await fs.writeFile(composePath, next, 'utf-8');
    message = `Configuration Docker isolée dans ${cleanedId} (ports DB liés à 127.0.0.1 + backend-net internal: true).`;
  }

  const audit = await runSecurityAudit();
  return { message, audit };
}
