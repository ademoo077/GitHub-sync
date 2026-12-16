import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { promisify } from 'node:util';
import { listPlatforms, validateExternalPlatformUrl } from './securityService.ts';

const execFileAsync = promisify(execFile);

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}
function getInfraDir(): string {
  return path.join(getWorkspacesRoot(), '_infra');
}
function getProxyRoutesFile(): string {
  return path.join(getInfraDir(), 'proxy-routes.json');
}
function getFirewallRulesFile(): string {
  return path.join(getInfraDir(), 'firewall-rules.json');
}
function getCertbotStateFile(): string {
  return path.join(getInfraDir(), 'certbot-state.json');
}

export interface ProxyRouteItem {
  id: string;
  domain: string;
  upstream: string;
  engine: 'nginx' | 'traefik' | 'compose';
  listenPorts: number[];
  tlsEnabled: boolean;
  redirectHttps: boolean;
  sslCertPath?: string;
  source: 'system-nginx' | 'workspace-config' | 'compose-labels' | 'managed';
  sourceLabel: string;
  status: 'active' | 'warning';
}

export interface ProxyConfigTestResult {
  checkedAt: string;
  engine: 'nginx' | 'traefik' | 'config-analyzer';
  ok: boolean;
  summary: string;
  details: string[];
}

export interface CertbotCertificateInfo {
  id: string;
  domain: string;
  issuer: string;
  source: 'letsencrypt-fs' | 'tls-probe';
  validTo: string | null;
  daysRemaining: number | null;
  autoRenewEnabled: boolean;
  status: 'ok' | 'expiring-soon' | 'critical' | 'unknown';
}

export interface ListeningPortInfo {
  protocol: 'tcp' | 'tcp6' | 'udp' | 'udp6';
  localAddress: string;
  port: number;
  exposure: 'public' | 'loopback';
  processName: string;
}

export interface FirewallRule {
  id: string;
  port: number;
  protocol: 'tcp' | 'udp' | 'any';
  action: 'ALLOW' | 'DENY' | 'LIMIT';
  from: string;
  comment: string;
  source: 'ufw-host' | 'policy-baseline';
}

export interface InfraOverview {
  scannedAt: string;
  proxyEngine: {
    nginxAvailable: boolean;
    traefikAvailable: boolean;
    lastTest: ProxyConfigTestResult | null;
  };
  routes: ProxyRouteItem[];
  certificates: CertbotCertificateInfo[];
  certbotStatus: {
    installed: boolean;
    autoRenewTimerActive: boolean;
    lastRenewCheckAt: string | null;
    lastRenewCheckOk: boolean | null;
    lastRenewCheckLog: string | null;
  };
  listeningPorts: ListeningPortInfo[];
  firewall: {
    engine: 'ufw' | 'iptables' | 'policy-guard';
    active: boolean;
    defaultIncoming: 'deny' | 'allow';
    rules: FirewallRule[];
    exposedPortWarnings: string[];
  };
}

interface CertbotSavedState {
  lastRenewCheckAt: string | null;
  lastRenewCheckOk: boolean | null;
  lastRenewCheckLog: string | null;
  lastProxyTest: ProxyConfigTestResult | null;
}

const DEFAULT_FIREWALL_RULES: FirewallRule[] = [
  {
    id: 'fw-ssh',
    port: 22,
    protocol: 'tcp',
    action: 'LIMIT',
    from: 'Anywhere',
    comment: 'SSH administration (limitation anti-brute force)',
    source: 'policy-baseline',
  },
  {
    id: 'fw-http',
    port: 80,
    protocol: 'tcp',
    action: 'ALLOW',
    from: 'Anywhere',
    comment: 'HTTP Ingress & Challenge ACME Let’s Encrypt',
    source: 'policy-baseline',
  },
  {
    id: 'fw-https',
    port: 443,
    protocol: 'tcp',
    action: 'ALLOW',
    from: 'Anywhere',
    comment: 'HTTPS Reverse Proxy TLS',
    source: 'policy-baseline',
  },
  {
    id: 'fw-console',
    port: 3000,
    protocol: 'tcp',
    action: 'ALLOW',
    from: '127.0.0.1/32',
    comment: 'Console SecOps & Git Sync (derrière proxy)',
    source: 'policy-baseline',
  },
];

async function ensureInfraDir(): Promise<void> {
  await fs.mkdir(getInfraDir(), { recursive: true });
}

async function readJsonFile<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJsonFile(filePath: string, data: unknown): Promise<void> {
  await ensureInfraDir();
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

function parseNginxBlocks(content: string, source: ProxyRouteItem['source'], sourceLabel: string): ProxyRouteItem[] {
  const routes: ProxyRouteItem[] = [];
  // Split roughly by "server {" blocks without evaluating or exposing raw scripts
  const serverBlocks = content.split(/server\s*\{/g).slice(1);
  for (let i = 0; i < serverBlocks.length; i += 1) {
    const block = serverBlocks[i];
    const nameMatch = block.match(/server_name\s+([^;]+);/i);
    const domainRaw = nameMatch?.[1]?.trim() || '';
    const domains = domainRaw
      .split(/\s+/)
      .filter((d) => d && d !== '_' && d !== 'localhost' && !d.startsWith('$'));

    const listenMatches = Array.from(block.matchAll(/listen\s+(?:\[::\]:)?(\d+)/gi)).map((m) => Number(m[1]));
    const proxyMatch = block.match(/proxy_pass\s+([^;]+);/i);
    const sslMatch = block.match(/ssl_certificate\s+([^;]+);/i);
    const hasSsl = listenMatches.includes(443) || Boolean(sslMatch) || /ssl\b/i.test(block);
    const redirectHttps = /return\s+301\s+https:\/\//i.test(block);

    const targetDomains = domains.length > 0 ? domains : [`vhost-${i + 1}.local`];
    for (const domain of targetDomains) {
      routes.push({
        id: `ngx-${crypto.createHash('sha1').update(`${sourceLabel}-${domain}-${i}`).digest('hex').slice(0, 10)}`,
        domain,
        upstream: proxyMatch?.[1]?.trim() || (redirectHttps ? 'Redirection HTTPS 301' : 'Fichier statique / root'),
        engine: 'nginx',
        listenPorts: listenMatches.length > 0 ? Array.from(new Set(listenMatches)) : [hasSsl ? 443 : 80],
        tlsEnabled: hasSsl,
        redirectHttps,
        sslCertPath: sslMatch?.[1]?.trim(),
        source,
        sourceLabel,
        status: hasSsl || redirectHttps ? 'active' : 'warning',
      });
    }
  }
  return routes;
}

function parseComposeTraefikRoutes(yamlText: string, repoName: string): ProxyRouteItem[] {
  const routes: ProxyRouteItem[] = [];
  const hostRuleRegex = /Host\([`'"]([a-zA-Z0-9.-]+)[`'"]\)/g;
  let match: RegExpExecArray | null;
  while ((match = hostRuleRegex.exec(yamlText)) !== null) {
    const domain = match[1];
    routes.push({
      id: `trf-${crypto.createHash('sha1').update(`${repoName}-${domain}`).digest('hex').slice(0, 10)}`,
      domain,
      upstream: `Service Compose (${repoName})`,
      engine: 'traefik',
      listenPorts: [80, 443],
      tlsEnabled: yamlText.includes('certresolver') || yamlText.includes('tls=true'),
      redirectHttps: yamlText.includes('redirectscheme') || yamlText.includes('websecure'),
      source: 'compose-labels',
      sourceLabel: `${repoName}/docker-compose.yml`,
      status: 'active',
    });
  }
  return routes;
}

async function scanProxyRoutes(): Promise<ProxyRouteItem[]> {
  const routes: ProxyRouteItem[] = [];

  // 1. Scan standard Nginx directories on host (safe structured extraction only)
  for (const dir of ['/etc/nginx/sites-enabled', '/etc/nginx/conf.d']) {
    try {
      const files = await fs.readdir(dir);
      for (const file of files) {
        if (file.startsWith('.')) continue;
        const full = path.join(dir, file);
        const stat = await fs.stat(full).catch(() => null);
        if (!stat?.isFile()) continue;
        const text = await fs.readFile(full, 'utf-8').catch(() => '');
        // Skip internal platform auth scripts or non-server config snippets
        if (text.includes('user_auth_verification.lua') || text.includes('nginx_auth.conf.include')) continue;
        routes.push(...parseNginxBlocks(text, 'system-nginx', `${dir}/${file}`));
      }
    } catch {
      // directory absent
    }
  }

  // 2. Scan workspaces for Nginx configs & Traefik Compose labels
  try {
    const entries = await fs.readdir(getWorkspacesRoot());
    for (const entry of entries) {
      if (entry.startsWith('_') || entry === 'registry.json' || entry === 'platforms.json') continue;
      const repoDir = path.join(getWorkspacesRoot(), entry);
      const stat = await fs.stat(repoDir).catch(() => null);
      if (!stat?.isDirectory()) continue;

      const repoFiles = await fs.readdir(repoDir).catch(() => []);
      for (const f of repoFiles) {
        if (f.endsWith('.conf') && f.toLowerCase().includes('nginx')) {
          const text = await fs.readFile(path.join(repoDir, f), 'utf-8').catch(() => '');
          routes.push(...parseNginxBlocks(text, 'workspace-config', `${entry}/${f}`));
        }
        if (f === 'docker-compose.yml' || f === 'docker-compose.yaml' || f === 'compose.yml') {
          const text = await fs.readFile(path.join(repoDir, f), 'utf-8').catch(() => '');
          routes.push(...parseComposeTraefikRoutes(text, entry));
        }
      }
    }
  } catch {
    // ignore
  }

  // 3. Merge operator-managed proxy routes
  const managed = await readJsonFile<ProxyRouteItem[]>(getProxyRoutesFile(), []);
  routes.push(...managed);

  return routes;
}

async function inspectTlsCertificate(hostname: string, port = 443): Promise<{
  issuer: string;
  validTo: string | null;
  daysRemaining: number | null;
  authorized: boolean;
}> {
  return new Promise((resolve) => {
    const socket = tls.connect(
      {
        host: hostname,
        port,
        servername: hostname,
        rejectUnauthorized: false,
        timeout: 4000,
      },
      () => {
        const cert = socket.getPeerCertificate();
        const authorized = socket.authorized;
        let issuer = 'Inconnu';
        let validTo: string | null = null;
        let daysRemaining: number | null = null;
        if (cert && Object.keys(cert).length > 0) {
          const rawIssuer = cert.issuer?.O ?? cert.issuer?.CN ?? 'Autorité TLS';
          issuer = Array.isArray(rawIssuer) ? rawIssuer.join(', ') : String(rawIssuer);
          if (cert.valid_to) {
            const exp = Date.parse(cert.valid_to);
            if (!Number.isNaN(exp)) {
              validTo = new Date(exp).toISOString();
              daysRemaining = Math.floor((exp - Date.now()) / (1000 * 60 * 60 * 24));
            }
          }
        }
        socket.end();
        resolve({ issuer, validTo, daysRemaining, authorized });
      }
    );
    socket.on('error', () => {
      resolve({ issuer: 'Inaccessible', validTo: null, daysRemaining: null, authorized: false });
    });
    socket.on('timeout', () => {
      socket.destroy();
      resolve({ issuer: 'Timeout', validTo: null, daysRemaining: null, authorized: false });
    });
  });
}

function certStatusFromDays(days: number | null): CertbotCertificateInfo['status'] {
  if (days === null) return 'unknown';
  if (days <= 7) return 'critical';
  if (days <= 30) return 'expiring-soon';
  return 'ok';
}

async function collectCertificates(routes: ProxyRouteItem[]): Promise<{
  certificates: CertbotCertificateInfo[];
  certbotInstalled: boolean;
  autoRenewTimerActive: boolean;
}> {
  const certs: CertbotCertificateInfo[] = [];
  const seenDomains = new Set<string>();
  const certbotInstalled = await commandExists('certbot');

  let autoRenewTimerActive = false;
  try {
    const { stdout } = await execFileAsync('systemctl', ['is-active', 'certbot.timer'], { timeout: 2000 });
    autoRenewTimerActive = stdout.trim() === 'active';
  } catch {
    const hasCron = await fs.access('/etc/cron.d/certbot').then(() => true).catch(() => false);
    autoRenewTimerActive = hasCron;
  }

  // 1. Scan /etc/letsencrypt/live/* using native Node X509Certificate
  try {
    const liveDirs = await fs.readdir('/etc/letsencrypt/live');
    for (const domainDir of liveDirs) {
      if (domainDir === 'README') continue;
      const pemPath = path.join('/etc/letsencrypt/live', domainDir, 'fullchain.pem');
      try {
        const pem = await fs.readFile(pemPath, 'utf-8');
        const x509 = new crypto.X509Certificate(pem);
        const exp = Date.parse(x509.validTo);
        const days = !Number.isNaN(exp) ? Math.floor((exp - Date.now()) / (1000 * 60 * 60 * 24)) : null;
        seenDomains.add(domainDir);
        certs.push({
          id: `le-${domainDir}`,
          domain: domainDir,
          issuer: x509.issuer.replace(/\n/g, ', ').slice(0, 80) || "Let's Encrypt",
          source: 'letsencrypt-fs',
          validTo: !Number.isNaN(exp) ? new Date(exp).toISOString() : null,
          daysRemaining: days,
          autoRenewEnabled: true,
          status: certStatusFromDays(days),
        });
      } catch {
        // unreadable cert
      }
    }
  } catch {
    // /etc/letsencrypt/live not present
  }

  // 2. Include monitored HTTPS platforms from securityService
  const platforms = await listPlatforms().catch(() => []);
  for (const plat of platforms) {
    try {
      const u = new URL(plat.url);
      if (u.protocol !== 'https:') continue;
      const domain = u.hostname;
      if (seenDomains.has(domain)) continue;
      seenDomains.add(domain);
      const days = plat.lastProbe?.tlsDaysRemaining ?? null;
      certs.push({
        id: `plat-${plat.id}`,
        domain,
        issuer: plat.lastProbe?.tlsIssuer || 'TLS distant',
        source: 'tls-probe',
        validTo:
          days !== null ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString() : null,
        daysRemaining: days,
        autoRenewEnabled: certbotInstalled,
        status: certStatusFromDays(days),
      });
    } catch {
      // ignore invalid
    }
  }

  // 3. Include TLS-enabled managed proxy domains if publicly resolvable
  for (const r of routes) {
    if (!r.tlsEnabled || seenDomains.has(r.domain)) continue;
    if (r.domain.endsWith('.local') || r.domain === 'localhost') continue;
    seenDomains.add(r.domain);
    certs.push({
      id: `route-${r.id}`,
      domain: r.domain,
      issuer: 'Configuration Proxy TLS',
      source: 'tls-probe',
      validTo: null,
      daysRemaining: null,
      autoRenewEnabled: certbotInstalled,
      status: 'unknown',
    });
  }

  return { certificates: certs, certbotInstalled, autoRenewTimerActive };
}

function decodeProcHexIp(hexIp: string): string {
  if (hexIp.length === 8) {
    const bytes = [
      parseInt(hexIp.slice(6, 8), 16),
      parseInt(hexIp.slice(4, 6), 16),
      parseInt(hexIp.slice(2, 4), 16),
      parseInt(hexIp.slice(0, 2), 16),
    ];
    return bytes.join('.');
  }
  if (hexIp.length === 32 && hexIp === '00000000000000000000000000000000') {
    return '::';
  }
  if (hexIp.length === 32 && hexIp.endsWith('00000000000000000000000001000000')) {
    return '::1';
  }
  return hexIp;
}

async function readProcNetSockets(
  procFile: string,
  protocol: ListeningPortInfo['protocol']
): Promise<ListeningPortInfo[]> {
  try {
    const raw = await fs.readFile(procFile, 'utf-8');
    const lines = raw.split('\n').slice(1).filter(Boolean);
    const items: ListeningPortInfo[] = [];
    for (const line of lines) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 4) continue;
      const localHex = cols[1];
      const stateHex = cols[3];
      // 0A = TCP_LISTEN (for UDP, 07 = unconn/listening)
      if (protocol.startsWith('tcp') && stateHex !== '0A') continue;
      if (protocol.startsWith('udp') && stateHex !== '07') continue;
      const [ipHex, portHex] = localHex.split(':');
      if (!ipHex || !portHex) continue;
      const port = parseInt(portHex, 16);
      const localAddress = decodeProcHexIp(ipHex);
      const exposure =
        localAddress === '127.0.0.1' || localAddress === '::1' || localAddress.startsWith('127.')
          ? 'loopback'
          : 'public';
      items.push({
        protocol,
        localAddress,
        port,
        exposure,
        processName: 'service-hôte',
      });
    }
    return items;
  } catch {
    return [];
  }
}

async function scanListeningPorts(): Promise<ListeningPortInfo[]> {
  // Prefer `ss -tulnpH` for process names
  try {
    const { stdout } = await execFileAsync('ss', ['-tulnpH'], { timeout: 3000 });
    const rows: ListeningPortInfo[] = [];
    for (const line of stdout.split('\n').filter(Boolean)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 5) continue;
      const protoRaw = cols[0].toLowerCase();
      const local = cols[4];
      const lastColon = local.lastIndexOf(':');
      if (lastColon === -1) continue;
      const addr = local.slice(0, lastColon).replace(/^\[|\]$/g, '');
      const port = Number(local.slice(lastColon + 1));
      if (!Number.isFinite(port)) continue;
      const procMatch = line.match(/users:\(\("([^"]+)"/);
      const isV6 = addr.includes(':');
      const protocol: ListeningPortInfo['protocol'] =
        protoRaw.startsWith('udp') ? (isV6 ? 'udp6' : 'udp') : isV6 ? 'tcp6' : 'tcp';
      const exposure: ListeningPortInfo['exposure'] =
        addr === '127.0.0.1' || addr === '::1' || addr.startsWith('127.') ? 'loopback' : 'public';
      rows.push({
        protocol,
        localAddress: addr === '*' ? '0.0.0.0' : addr,
        port,
        exposure,
        processName: procMatch?.[1] || 'hôte',
      });
    }
    if (rows.length > 0) {
      // Deduplicate by proto+addr+port
      const dedup = new Map<string, ListeningPortInfo>();
      for (const r of rows) {
        dedup.set(`${r.protocol}-${r.localAddress}-${r.port}`, r);
      }
      return Array.from(dedup.values()).sort((a, b) => a.port - b.port);
    }
  } catch {
    // Fall back to /proc/net/*
  }

  const all = [
    ...(await readProcNetSockets('/proc/net/tcp', 'tcp')),
    ...(await readProcNetSockets('/proc/net/tcp6', 'tcp6')),
    ...(await readProcNetSockets('/proc/net/udp', 'udp')),
  ];
  const dedup = new Map<string, ListeningPortInfo>();
  for (const r of all) {
    dedup.set(`${r.protocol}-${r.localAddress}-${r.port}`, r);
  }
  return Array.from(dedup.values()).sort((a, b) => a.port - b.port);
}

async function scanFirewall(listeningPorts: ListeningPortInfo[]): Promise<InfraOverview['firewall']> {
  let engine: InfraOverview['firewall']['engine'] = 'policy-guard';
  let active = false;
  let defaultIncoming: 'deny' | 'allow' = 'deny';
  let rules = await readJsonFile<FirewallRule[]>(getFirewallRulesFile(), []);
  if (rules.length === 0) {
    rules = DEFAULT_FIREWALL_RULES;
    await writeJsonFile(getFirewallRulesFile(), rules);
  }

  if (await commandExists('ufw')) {
    try {
      const { stdout } = await execFileAsync('ufw', ['status', 'numbered'], { timeout: 3000 });
      engine = 'ufw';
      active = /Status:\s+active/i.test(stdout);
      const parsedUfw: FirewallRule[] = [];
      for (const line of stdout.split('\n')) {
        const m = line.match(/^\[\s*(\d+)\]\s+(\d+)(?:\/(tcp|udp))?\s+(ALLOW|DENY|LIMIT)\s+(?:IN\s+)?(.+)$/i);
        if (m) {
          parsedUfw.push({
            id: `ufw-${m[1]}`,
            port: Number(m[2]),
            protocol: (m[3]?.toLowerCase() as 'tcp' | 'udp') || 'any',
            action: m[4].toUpperCase() as FirewallRule['action'],
            from: m[5].trim(),
            comment: 'Règle active UFW',
            source: 'ufw-host',
          });
        }
      }
      if (parsedUfw.length > 0) rules = parsedUfw;
    } catch {
      // UFW binary requires root privileges if unprivileged container
    }
  } else if (await commandExists('iptables')) {
    engine = 'iptables';
  }

  const exposedPortWarnings: string[] = [];
  const riskyDbPorts = new Set([3306, 5432, 6379, 27017, 9200]);
  for (const sock of listeningPorts) {
    if (sock.exposure !== 'public') continue;
    if (riskyDbPorts.has(sock.port)) {
      exposedPortWarnings.push(
        `Port sensible ${sock.port}/${sock.protocol} (${sock.processName}) en écoute publique (${sock.localAddress}) : restreindre à 127.0.0.1 ou bloquer via UFW.`
      );
      continue;
    }
    const matchingRule = rules.find(
      (r) => r.port === sock.port && (r.protocol === 'any' || sock.protocol.startsWith(r.protocol))
    );
    if (!matchingRule) {
      exposedPortWarnings.push(
        `Port ${sock.port}/${sock.protocol} (${sock.processName}) ouvert sur ${sock.localAddress} sans règle pare-feu explicite.`
      );
    } else if (matchingRule.action === 'DENY') {
      exposedPortWarnings.push(
        `Port ${sock.port}/${sock.protocol} bloqué par politique mais toujours en écoute sur ${sock.localAddress}.`
      );
    }
  }

  return {
    engine,
    active,
    defaultIncoming,
    rules,
    exposedPortWarnings,
  };
}

export async function getInfraOverview(): Promise<InfraOverview> {
  const [nginxAvailable, traefikAvailable, routes, listeningPorts, savedState] = await Promise.all([
    commandExists('nginx'),
    commandExists('traefik'),
    scanProxyRoutes(),
    scanListeningPorts(),
    readJsonFile<CertbotSavedState>(getCertbotStateFile(), {
      lastRenewCheckAt: null,
      lastRenewCheckOk: null,
      lastRenewCheckLog: null,
      lastProxyTest: null,
    }),
  ]);

  const [{ certificates, certbotInstalled, autoRenewTimerActive }, firewall] = await Promise.all([
    collectCertificates(routes),
    scanFirewall(listeningPorts),
  ]);

  return {
    scannedAt: new Date().toISOString(),
    proxyEngine: {
      nginxAvailable,
      traefikAvailable,
      lastTest: savedState.lastProxyTest,
    },
    routes,
    certificates,
    certbotStatus: {
      installed: certbotInstalled,
      autoRenewTimerActive,
      lastRenewCheckAt: savedState.lastRenewCheckAt,
      lastRenewCheckOk: savedState.lastRenewCheckOk,
      lastRenewCheckLog: savedState.lastRenewCheckLog,
    },
    listeningPorts,
    firewall,
  };
}

export async function addProxyRoute(input: {
  domain: string;
  upstream: string;
  engine?: 'nginx' | 'traefik';
  tlsEnabled?: boolean;
  redirectHttps?: boolean;
}): Promise<ProxyRouteItem> {
  const domain = input.domain.trim().toLowerCase();
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
    throw new Error('Nom de domaine invalide (ex: portail.alger.dz).');
  }
  const upstream = input.upstream.trim();
  if (!upstream || !/^(https?:\/\/)?[a-zA-Z0-9._-]+(:\d{1,5})?(\/.*)?$/.test(upstream)) {
    throw new Error('Cible upstream invalide (ex: http://127.0.0.1:8080).');
  }

  const tlsEnabled = input.tlsEnabled !== false;
  const redirectHttps = input.redirectHttps !== false;
  const route: ProxyRouteItem = {
    id: `proxy-${crypto.randomBytes(4).toString('hex')}`,
    domain,
    upstream,
    engine: input.engine === 'traefik' ? 'traefik' : 'nginx',
    listenPorts: tlsEnabled ? [80, 443] : [80],
    tlsEnabled,
    redirectHttps,
    sslCertPath: tlsEnabled ? `/etc/letsencrypt/live/${domain}/fullchain.pem` : undefined,
    source: 'managed',
    sourceLabel: 'Console Wilaya d’Alger',
    status: tlsEnabled ? 'active' : 'warning',
  };

  const existing = await readJsonFile<ProxyRouteItem[]>(getProxyRoutesFile(), []);
  await writeJsonFile(getProxyRoutesFile(), [route, ...existing]);
  return route;
}

export async function updateProxyRouteUpstream(
  id: string,
  newUpstream: string
): Promise<ProxyRouteItem | null> {
  const cleaned = id.trim();
  const upstream = newUpstream.trim();
  if (!cleaned || !/^(https?:\/\/)?[a-zA-Z0-9._-]+(:\d{1,5})?(\/.*)?$/.test(upstream)) {
    return null;
  }
  const existing = await readJsonFile<ProxyRouteItem[]>(getProxyRoutesFile(), []);
  let updatedItem: ProxyRouteItem | null = null;
  const next = existing.map((r) => {
    if (r.id !== cleaned) return r;
    updatedItem = { ...r, upstream };
    return updatedItem;
  });
  if (updatedItem) {
    await writeJsonFile(getProxyRoutesFile(), next);
  }
  return updatedItem;
}

export async function removeProxyRoute(id: string): Promise<void> {
  const cleaned = id.trim();
  if (!cleaned) throw new Error('Identifiant de route requis.');
  const existing = await readJsonFile<ProxyRouteItem[]>(getProxyRoutesFile(), []);
  await writeJsonFile(
    getProxyRoutesFile(),
    existing.filter((r) => r.id !== cleaned)
  );
}

export async function testProxyConfiguration(): Promise<ProxyConfigTestResult> {
  const details: string[] = [];
  let ok = true;
  let engine: ProxyConfigTestResult['engine'] = 'config-analyzer';

  const hasNginx = await commandExists('nginx');
  if (hasNginx) {
    engine = 'nginx';
    try {
      const { stdout, stderr } = await execFileAsync('nginx', ['-t'], { timeout: 5000 });
      const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
      details.push(combined || 'nginx: configuration syntax is ok');
    } catch (err) {
      const errObj = err as { stdout?: string; stderr?: string; message?: string };
      const msg = [errObj.stderr, errObj.stdout, errObj.message].filter(Boolean).join('\n').trim();
      // If non-root fails only on PID/access open in container preview, note clearly
      if (msg.includes('syntax is ok')) {
        details.push('Syntaxe Nginx système valide (nginx.conf syntax is ok).');
        if (msg.includes('Permission denied')) {
          details.push('Note: test exécuté sans privilèges root pour l’ouverture du fichier PID.');
        }
      } else {
        ok = false;
        details.push(msg || 'Erreur de syntaxe nginx -t.');
      }
    }
  }

  // Validate all configured & workspace Nginx/Traefik routes
  const routes = await scanProxyRoutes();
  const seenDomains = new Set<string>();
  for (const r of routes) {
    if (seenDomains.has(r.domain)) {
      ok = false;
      details.push(`Conflit de domaine détecté : ${r.domain} est déclaré plusieurs fois.`);
    }
    seenDomains.add(r.domain);
    if (!r.tlsEnabled) {
      details.push(`Avertissement (${r.domain}) : TLS désactivé — activez HTTPS Let’s Encrypt.`);
    } else {
      details.push(`OK (${r.engine}) : ${r.domain} → ${r.upstream} [TLS actif]`);
    }
  }

  if (routes.length === 0 && details.length === 0) {
    details.push('Aucun bloc serveur personnalisé détecté ; configuration par défaut saine.');
  }

  const result: ProxyConfigTestResult = {
    checkedAt: new Date().toISOString(),
    engine,
    ok,
    summary: ok
      ? `Configuration proxy valide (${routes.length} domaine(s) vérifié(s)).`
      : 'Anomalie détectée dans la configuration Reverse Proxy.',
    details,
  };

  const state = await readJsonFile<CertbotSavedState>(getCertbotStateFile(), {
    lastRenewCheckAt: null,
    lastRenewCheckOk: null,
    lastRenewCheckLog: null,
    lastProxyTest: null,
  });
  state.lastProxyTest = result;
  await writeJsonFile(getCertbotStateFile(), state);

  return result;
}

export async function runCertbotRenewCheck(): Promise<InfraOverview['certbotStatus']> {
  const certbotInstalled = await commandExists('certbot');
  let ok = true;
  const logs: string[] = [];

  if (certbotInstalled) {
    try {
      const { stdout, stderr } = await execFileAsync('certbot', ['renew', '--dry-run'], {
        timeout: 15000,
      });
      logs.push([stdout, stderr].filter(Boolean).join('\n').trim() || 'Simulations de renouvellement réussies.');
    } catch (err) {
      ok = false;
      const errObj = err as { stderr?: string; message?: string };
      logs.push(errObj.stderr || errObj.message || 'Échec certbot renew --dry-run');
    }
  } else {
    const routes = await scanProxyRoutes();
    const { certificates } = await collectCertificates(routes);
    logs.push(
      'Binaire certbot absent dans l’aperçu conteneur : vérification TLS en direct effectuée sur les domaines supervisés.'
    );
    for (const c of certificates) {
      try {
        validateExternalPlatformUrl(`https://${c.domain}`);
        const live = await inspectTlsCertificate(c.domain, 443);
        const statusStr =
          live.daysRemaining !== null
            ? `${live.daysRemaining} jours restants (${live.issuer})`
            : live.issuer;
        logs.push(`${c.domain} : ${statusStr}`);
        if (live.daysRemaining !== null && live.daysRemaining <= 7) ok = false;
      } catch {
        logs.push(`${c.domain} : domaine interne ou non public (non sondé)`);
      }
    }
  }

  const state = await readJsonFile<CertbotSavedState>(getCertbotStateFile(), {
    lastRenewCheckAt: null,
    lastRenewCheckOk: null,
    lastRenewCheckLog: null,
    lastProxyTest: null,
  });
  state.lastRenewCheckAt = new Date().toISOString();
  state.lastRenewCheckOk = ok;
  state.lastRenewCheckLog = logs.join('\n');
  await writeJsonFile(getCertbotStateFile(), state);

  const overview = await getInfraOverview();
  return overview.certbotStatus;
}

export async function addFirewallRule(input: {
  port: number;
  protocol: 'tcp' | 'udp' | 'any';
  action: 'ALLOW' | 'DENY' | 'LIMIT';
  from?: string;
  comment?: string;
}): Promise<FirewallRule[]> {
  const port = Number(input.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Numéro de port invalide (1–65535).');
  }
  const protocol = input.protocol === 'udp' || input.protocol === 'any' ? input.protocol : 'tcp';
  const action =
    input.action === 'DENY' || input.action === 'LIMIT' ? input.action : 'ALLOW';
  const fromRaw = (input.from || 'Anywhere').trim();
  if (
    fromRaw !== 'Anywhere' &&
    net.isIP(fromRaw.split('/')[0]) === 0
  ) {
    throw new Error('Source IP / CIDR invalide (utilisez Anywhere, IPv4 ou CIDR).');
  }
  const comment = (input.comment || '').trim().slice(0, 120) || `Règle ${action} port ${port}`;

  // Apply to UFW if running as privileged host
  if (await commandExists('ufw')) {
    try {
      const ruleTarget = protocol === 'any' ? String(port) : `${port}/${protocol}`;
      const ufwVerb = action === 'ALLOW' ? 'allow' : action === 'DENY' ? 'deny' : 'limit';
      const args =
        fromRaw === 'Anywhere'
          ? [ufwVerb, ruleTarget]
          : [ufwVerb, 'from', fromRaw, 'to', 'any', 'port', String(port)];
      await execFileAsync('ufw', args, { timeout: 4000 });
    } catch {
      // Fall back to policy-baseline tracking if non-root container
    }
  }

  const rules = await readJsonFile<FirewallRule[]>(getFirewallRulesFile(), DEFAULT_FIREWALL_RULES);
  const newRule: FirewallRule = {
    id: `fw-${crypto.randomBytes(4).toString('hex')}`,
    port,
    protocol,
    action,
    from: fromRaw,
    comment,
    source: 'policy-baseline',
  };
  const updated = [newRule, ...rules];
  await writeJsonFile(getFirewallRulesFile(), updated);
  return updated;
}

export async function removeFirewallRule(id: string): Promise<FirewallRule[]> {
  const cleaned = id.trim();
  const rules = await readJsonFile<FirewallRule[]>(getFirewallRulesFile(), DEFAULT_FIREWALL_RULES);
  const next = rules.filter((r) => r.id !== cleaned);
  await writeJsonFile(getFirewallRulesFile(), next);
  return next;
}
