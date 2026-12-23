export const DEFAULT_LAN_SERVER_HOST = '192.168.117.144';
export const DEFAULT_LAN_SUBNET = '192.168.117.0/24';

// Ports déjà occupés sur le serveur hôte LAN (Coolify: 8000/6001/6002, plateforme Git-Sync: 3000, système/proxy)
export const DEFAULT_RESERVED_HOST_PORTS: ReadonlyArray<number> = [
  22, 80, 443, 3000, 6001, 6002, 8000, 8080, 8443, 9000,
];

const SAFE_HOST_REGEX = /^[a-zA-Z0-9.-]+$/;
const SAFE_SUBNET_REGEX = /^[0-9.\/]+$/;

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

export function getLanNetworkInfo(): {
  serverHost: string;
  subnet: string;
  reservedPorts: number[];
} {
  return {
    serverHost: getLanServerHost(),
    subnet: getLanSubnet(),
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
