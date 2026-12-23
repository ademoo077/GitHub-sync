import net from 'node:net';

export const DEFAULT_LAN_SERVER_HOST = '192.168.117.144';
export const DEFAULT_LAN_SUBNET = '192.168.117.0/24';

// Ports déjà occupés sur le serveur hôte LAN (Coolify: 8000/6001/6002, plateforme Git-Sync: 3000/4443/8085/8095, système/proxy)
export const DEFAULT_RESERVED_HOST_PORTS: ReadonlyArray<number> = [
  22, 80, 443, 3000, 4443, 6001, 6002, 8000, 8080, 8085, 8095, 8443, 9000,
];

const RESERVED_PORT_LABELS: Record<number, string> = {
  22: 'SSH',
  80: 'HTTP / Reverse proxy',
  443: 'HTTPS / Reverse proxy',
  3000: 'Plateforme SecOps & Git Sync',
  4443: 'Plateforme SecOps & Git Sync (HTTPS)',
  6001: 'Coolify Realtime',
  6002: 'Coolify Terminal',
  8000: 'Coolify',
  8080: 'Proxy / Service système',
  8085: 'Plateforme SecOps & Git Sync (HTTP)',
  8095: 'Plateforme SecOps & Git Sync (HTTP)',
  8443: 'HTTPS alternatif',
  9000: 'Service système / Admin',
};

const SAFE_HOST_REGEX = /^[a-zA-Z0-9.-]+$/;
const SAFE_SUBNET_REGEX = /^[0-9.\/]+$/;
const SAFE_BIND_HOST_REGEX = /^(0\.0\.0\.0|127\.0\.0\.1|\d{1,3}(\.\d{1,3}){3})$/;

function sanitizeHost(raw: string | undefined): string {
  const cleaned = (raw || '').trim();
  if (!cleaned || cleaned.length > 253 || !SAFE_HOST_REGEX.test(cleaned)) {
    return DEFAULT_LAN_SERVER_HOST;
  }
  return cleaned;
}

function sanitizeSubnet(raw: string | undefined): string {
  const cleaned = (raw || '').trim();
  if (!cleaned || cleaned.length > 32 || !SAFE_SUBNET_REGEX.test(cleaned)) {
    return DEFAULT_LAN_SUBNET;
  }
  return cleaned;
}

export function getLanServerHost(): string {
  return sanitizeHost(process.env.LAN_SERVER_HOST || process.env.SERVER_HOST);
}

export function getLanSubnet(): string {
  return sanitizeSubnet(process.env.LAN_SUBNET);
}

/**
 * Interface d'écoute des conteneurs applicatifs (frontend/backend).
 * Par défaut "0.0.0.0" pour que l'app soit joignable À LA FOIS en local (reverse proxy / healthcheck)
 * ET depuis tout le réseau local (ex: http://192.168.117.144:8200).
 * Les bases de données / Redis / S3 restent liées sur 127.0.0.1 dans componentService.ts.
 */
export function getAppBindHost(): string {
  const cleaned = (process.env.APP_BIND_HOST || '').trim();
  if (cleaned && SAFE_BIND_HOST_REGEX.test(cleaned)) {
    return cleaned;
  }
  return '0.0.0.0';
}

export function getReservedHostPorts(): Set<number> {
  const reserved = new Set<number>(DEFAULT_RESERVED_HOST_PORTS);
  const raw = (process.env.RESERVED_HOST_PORTS || '').trim();
  if (raw) {
    for (const token of raw.split(',')) {
      const n = Number(token.trim());
      if (Number.isInteger(n) && n >= 1 && n <= 65535) {
        reserved.add(n);
      }
    }
  }
  return reserved;
}

export function isReservedHostPort(port: number): boolean {
  return getReservedHostPorts().has(Math.trunc(port));
}

export function describeReservedPort(port: number): string | null {
  const p = Math.trunc(port);
  if (!isReservedHostPort(p)) return null;
  return RESERVED_PORT_LABELS[p] || 'Port réservé (RESERVED_HOST_PORTS)';
}

function canBindPortOnHost(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' || err.code === 'EACCES') {
        resolve(false);
      } else {
        resolve(true);
      }
    });
    server.listen({ port, host, exclusive: true }, () => {
      server.close(() => resolve(true));
    });
  });
}

function canConnectLocalPort(port: number, host: string, timeoutMs = 250): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    let settled = false;
    const finish = (open: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/**
 * Vérifie si un port TCP est déjà occupé sur la machine hôte (ex: Coolify sur :8000, plateforme sur :4443).
 */
export async function isHostPortOccupied(port: number): Promise<boolean> {
  const p = Math.trunc(port);
  if (p < 1 || p > 65535) return true;
  const freeAll = await canBindPortOnHost(p, '0.0.0.0');
  if (!freeAll) return true;
  const freeLoopback = await canBindPortOnHost(p, '127.0.0.1');
  if (!freeLoopback) return true;
  const activeLoopback = await canConnectLocalPort(p, '127.0.0.1');
  if (activeLoopback) return true;
  const lanHost = getLanServerHost();
  if (lanHost !== '127.0.0.1' && lanHost !== '0.0.0.0' && /^\d{1,3}(\.\d{1,3}){3}$/.test(lanHost)) {
    const activeLan = await canConnectLocalPort(p, lanHost);
    if (activeLan) return true;
  }
  return false;
}

export function getLanNetworkInfo(): {
  serverHost: string;
  subnet: string;
  appBindHost: string;
  reservedPorts: number[];
} {
  return {
    serverHost: getLanServerHost(),
    subnet: getLanSubnet(),
    appBindHost: getAppBindHost(),
    reservedPorts: Array.from(getReservedHostPorts()).sort((a, b) => a - b),
  };
}

export function buildExternalHttpUrl(host: string, port: number, urlPath = ''): string {
  const safeHost = sanitizeHost(host);
  const safePort = Math.max(1, Math.min(65535, Math.trunc(port)));
  const cleanPath = urlPath
    ? urlPath.startsWith('/')
      ? urlPath
      : `/${urlPath}`
    : '';
  return `http://${safeHost}:${safePort}${cleanPath}`;
}
