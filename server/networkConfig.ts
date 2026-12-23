export const DEFAULT_LAN_SERVER_HOST = '192.168.117.144';
export const DEFAULT_LAN_SUBNET = '192.168.117.0/24';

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

export function getLanNetworkInfo(): { serverHost: string; subnet: string } {
  return {
    serverHost: getLanServerHost(),
    subnet: getLanSubnet(),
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
