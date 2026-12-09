import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DOCKER_SOCK = '/var/run/docker.sock';
const WORKSPACES_ROOT = path.resolve(process.cwd(), '.git-sync-workspaces');
const SAFE_CONTAINER_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

export type ContainerState = 'running' | 'exited' | 'restarting' | 'paused' | 'created';

export interface ContainerPort {
  privatePort: number;
  publicPort?: number;
  type: string;
}

export interface DockerContainerInfo {
  id: string;
  shortId: string;
  name: string;
  image: string;
  state: ContainerState;
  statusText: string;
  createdAt: string;
  ports: ContainerPort[];
  networks: Array<{
    name: string;
    ipAddress: string;
    gateway: string;
  }>;
  source: 'docker-engine' | 'compose-detected';
  repoName?: string;
}

export interface DockerNetworkInfo {
  id: string;
  name: string;
  driver: string;
  scope: string;
  subnet: string;
  gateway: string;
  internal: boolean;
  containers: Array<{
    id: string;
    name: string;
    ipAddress: string;
  }>;
  source: 'docker-engine' | 'compose-detected';
}

export interface HostNetworkInterface {
  name: string;
  address: string;
  netmask: string;
  cidr: string;
  family: string;
  internal: boolean;
}

export interface DockerOverview {
  engineMode: 'docker-socket' | 'docker-cli' | 'compose-fallback';
  engineVersion: string | null;
  lastScanAt: string;
  containers: DockerContainerInfo[];
  networks: DockerNetworkInfo[];
  hostInterfaces: HostNetworkInterface[];
}

// In-memory state for compose-detected services when Docker socket is unavailable in sandbox
const composeSimState = new Map<string, { state: ContainerState; updatedAt: number }>();

export interface DockerActionLog {
  id: string;
  containerId: string;
  containerName: string;
  action: 'restart' | 'start' | 'stop' | 'auto-restart';
  mode: 'docker-engine' | 'compose-simulation';
  status: 'success' | 'error';
  message: string;
  timestamp: string;
}

let dockerLogs: DockerActionLog[] = [];

function recordDockerLog(entry: Omit<DockerActionLog, 'id' | 'timestamp'>) {
  dockerLogs = [
    { ...entry, id: crypto.randomUUID(), timestamp: new Date().toISOString() },
    ...dockerLogs,
  ].slice(0, 80);
}

export function getDockerActionLogs(): DockerActionLog[] {
  return dockerLogs;
}

function assertSafeContainerId(id: string): string {
  const trimmed = id.trim();
  if (!trimmed || !SAFE_CONTAINER_ID_REGEX.test(trimmed)) {
    throw new Error('Identifiant de conteneur invalide.');
  }
  return trimmed;
}

async function hasDockerSocket(): Promise<boolean> {
  try {
    await fs.access(DOCKER_SOCK);
    return true;
  } catch {
    return false;
  }
}

function dockerSocketRequest<T = unknown>(
  method: 'GET' | 'POST',
  apiPath: string
): Promise<{ statusCode: number; body: T }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: DOCKER_SOCK,
        path: apiPath,
        method,
        timeout: 8000,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          const code = res.statusCode ?? 500;
          if (!data) {
            resolve({ statusCode: code, body: {} as T });
            return;
          }
          try {
            resolve({ statusCode: code, body: JSON.parse(data) as T });
          } catch {
            resolve({ statusCode: code, body: data as unknown as T });
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Timeout Docker socket'));
    });
    req.end();
  });
}

async function hasDockerCli(): Promise<boolean> {
  try {
    await execFileAsync('docker', ['version', '--format', '{{.Server.Version}}'], {
      timeout: 3000,
    });
    return true;
  } catch {
    return false;
  }
}

function getHostInterfaces(): HostNetworkInterface[] {
  const nets = os.networkInterfaces();
  const list: HostNetworkInterface[] = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    for (const a of addrs) {
      if (a.family === 'IPv4' || a.family === 'IPv6') {
        list.push({
          name,
          address: a.address,
          netmask: a.netmask,
          cidr: a.cidr || a.address,
          family: a.family,
          internal: a.internal,
        });
      }
    }
  }
  return list;
}

// Lightweight parser for docker-compose.yml services & networks
function parseComposeYaml(
  yamlText: string,
  repoName: string
): { containers: DockerContainerInfo[]; networks: DockerNetworkInfo[] } {
  const lines = yamlText.split('\n');
  let topSection: 'services' | 'networks' | 'other' = 'other';
  let currentService: string | null = null;
  let currentNet: string | null = null;
  let subKey: 'ports' | 'networks' | 'ipam' | 'other' = 'other';

  const servicesMap = new Map<
    string,
    { image: string; containerName?: string; ports: ContainerPort[]; networks: string[] }
  >();
  const networksMap = new Map<string, { driver: string; subnet: string; gateway: string }>();

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = rawLine.search(/\S/);

    if (indent === 0) {
      currentService = null;
      currentNet = null;
      subKey = 'other';
      if (trimmed.startsWith('services:')) topSection = 'services';
      else if (trimmed.startsWith('networks:')) topSection = 'networks';
      else topSection = 'other';
      continue;
    }

    if (topSection === 'services') {
      if (indent === 2 && trimmed.endsWith(':')) {
        currentService = trimmed.slice(0, -1).trim();
        subKey = 'other';
        servicesMap.set(currentService, { image: 'service:latest', ports: [], networks: [] });
        continue;
      }
      if (!currentService) continue;
      const svc = servicesMap.get(currentService)!;

      if (indent === 4) {
        if (trimmed.startsWith('image:')) {
          svc.image = trimmed.slice('image:'.length).trim().replace(/^["']|["']$/g, '');
          subKey = 'other';
        } else if (trimmed.startsWith('container_name:')) {
          svc.containerName = trimmed.slice('container_name:'.length).trim().replace(/^["']|["']$/g, '');
          subKey = 'other';
        } else if (trimmed.startsWith('ports:')) {
          subKey = 'ports';
        } else if (trimmed.startsWith('networks:')) {
          subKey = 'networks';
        } else {
          subKey = 'other';
        }
        continue;
      }

      if (indent >= 6 && trimmed.startsWith('-')) {
        const val = trimmed.slice(1).trim().replace(/^["']|["']$/g, '');
        if (subKey === 'ports') {
          const m = val.match(/^(\d+):(\d+)(?:\/(tcp|udp))?$/);
          if (m) {
            svc.ports.push({
              publicPort: Number(m[1]),
              privatePort: Number(m[2]),
              type: m[3] || 'tcp',
            });
          }
        } else if (subKey === 'networks') {
          svc.networks.push(val);
        }
      }
    } else if (topSection === 'networks') {
      if (indent === 2 && trimmed.endsWith(':')) {
        currentNet = trimmed.slice(0, -1).trim();
        networksMap.set(currentNet, {
          driver: 'bridge',
          subnet: `172.${20 + networksMap.size}.0.0/16`,
          gateway: `172.${20 + networksMap.size}.0.1`,
        });
        continue;
      }
      if (!currentNet) continue;
      const net = networksMap.get(currentNet)!;
      if (trimmed.startsWith('driver:')) {
        net.driver = trimmed.slice('driver:'.length).trim();
      } else if (trimmed.startsWith('subnet:')) {
        net.subnet = trimmed.slice('subnet:'.length).trim().replace(/^["']|["']$/g, '');
        const base = net.subnet.split('/')[0].split('.');
        if (base.length === 4) {
          net.gateway = `${base[0]}.${base[1]}.${base[2]}.1`;
        }
      }
    }
  }

  if (networksMap.size === 0 && servicesMap.size > 0) {
    networksMap.set('default_bridge', {
      driver: 'bridge',
      subnet: '172.24.0.0/16',
      gateway: '172.24.0.1',
    });
  }

  const containers: DockerContainerInfo[] = [];
  const netCounters = new Map<string, number>();

  for (const [svcKey, svc] of servicesMap.entries()) {
    const cName = svc.containerName || `${repoName}-${svcKey}`;
    const cId = `compose-${cName}`;
    const sim = composeSimState.get(cId);
    const state: ContainerState = sim?.state || 'running';
    const attachedNets = svc.networks.length > 0 ? svc.networks : Array.from(networksMap.keys()).slice(0, 1);

    const netBindings = attachedNets.map((netName) => {
      if (!networksMap.has(netName)) {
        networksMap.set(netName, {
          driver: 'bridge',
          subnet: `172.${22 + networksMap.size}.0.0/16`,
          gateway: `172.${22 + networksMap.size}.0.1`,
        });
      }
      const net = networksMap.get(netName)!;
      const idx = (netCounters.get(netName) ?? 1) + 1;
      netCounters.set(netName, idx);
      const octets = net.subnet.split('/')[0].split('.');
      const ipAddress =
        octets.length === 4 ? `${octets[0]}.${octets[1]}.${octets[2]}.${idx}` : `172.24.0.${idx}`;
      return {
        name: netName,
        ipAddress,
        gateway: net.gateway,
      };
    });

    containers.push({
      id: cId,
      shortId: crypto.createHash('sha1').update(cId).digest('hex').slice(0, 12),
      name: cName,
      image: svc.image,
      state,
      statusText:
        state === 'running'
          ? 'Actif (détecté via Compose)'
          : state === 'restarting'
          ? 'Redémarrage...'
          : 'Arrêté (simulation)',
      createdAt: new Date().toISOString(),
      ports: svc.ports,
      networks: netBindings,
      source: 'compose-detected',
      repoName,
    });
  }

  const networks: DockerNetworkInfo[] = [];
  for (const [netName, net] of networksMap.entries()) {
    const members = containers
      .filter((c) => c.networks.some((n) => n.name === netName))
      .map((c) => ({
        id: c.id,
        name: c.name,
        ipAddress: c.networks.find((n) => n.name === netName)?.ipAddress || '',
      }));

    networks.push({
      id: `net-${netName}`,
      name: netName,
      driver: net.driver,
      scope: 'local',
      subnet: net.subnet,
      gateway: net.gateway,
      internal: netName.includes('backend') || netName.includes('internal'),
      containers: members,
      source: 'compose-detected',
    });
  }

  return { containers, networks };
}

async function scanWorkspaceComposeFiles(): Promise<{
  containers: DockerContainerInfo[];
  networks: DockerNetworkInfo[];
}> {
  const allContainers: DockerContainerInfo[] = [];
  const allNetworks: DockerNetworkInfo[] = [];

  let entries: string[] = [];
  try {
    entries = await fs.readdir(WORKSPACES_ROOT);
  } catch {
    return { containers: [], networks: [] };
  }

  for (const entry of entries) {
    if (entry.startsWith('_') || entry === 'registry.json') continue;
    const repoDir = path.join(WORKSPACES_ROOT, entry);
    const stat = await fs.stat(repoDir).catch(() => null);
    if (!stat?.isDirectory()) continue;

    for (const candidate of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml']) {
      const composePath = path.join(repoDir, candidate);
      try {
        const yamlText = await fs.readFile(composePath, 'utf-8');
        const parsed = parseComposeYaml(yamlText, entry);
        allContainers.push(...parsed.containers);
        for (const net of parsed.networks) {
          const existing = allNetworks.find((n) => n.name === net.name);
          if (existing) {
            existing.containers.push(...net.containers);
          } else {
            allNetworks.push(net);
          }
        }
        break;
      } catch {
        // file not present
      }
    }
  }

  return { containers: allContainers, networks: allNetworks };
}

export async function getDockerOverview(): Promise<DockerOverview> {
  const hostInterfaces = getHostInterfaces();
  const socketAvailable = await hasDockerSocket();

  if (socketAvailable) {
    try {
      const [verRes, containersRes, networksRes] = await Promise.all([
        dockerSocketRequest<{ Version?: string }>('GET', '/version'),
        dockerSocketRequest<
          Array<{
            Id: string;
            Names?: string[];
            Image: string;
            State: string;
            Status: string;
            Created: number;
            Ports?: Array<{ PrivatePort: number; PublicPort?: number; Type: string }>;
            NetworkSettings?: {
              Networks?: Record<string, { IPAddress?: string; Gateway?: string }>;
            };
          }>
        >('GET', '/containers/json?all=true'),
        dockerSocketRequest<
          Array<{
            Id: string;
            Name: string;
            Driver: string;
            Scope: string;
            Internal?: boolean;
            IPAM?: { Config?: Array<{ Subnet?: string; Gateway?: string }> };
            Containers?: Record<string, { Name?: string; IPv4Address?: string }>;
          }>
        >('GET', '/networks'),
      ]);

      const containers: DockerContainerInfo[] = (containersRes.body || []).map((c) => {
        const netObj = c.NetworkSettings?.Networks || {};
        return {
          id: c.Id,
          shortId: c.Id.slice(0, 12),
          name: (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, ''),
          image: c.Image,
          state: (c.State as ContainerState) || 'exited',
          statusText: c.Status || c.State,
          createdAt: new Date((c.Created || 0) * 1000).toISOString(),
          ports: (c.Ports || []).map((p) => ({
            privatePort: p.PrivatePort,
            publicPort: p.PublicPort,
            type: p.Type || 'tcp',
          })),
          networks: Object.entries(netObj).map(([name, info]) => ({
            name,
            ipAddress: info.IPAddress || '',
            gateway: info.Gateway || '',
          })),
          source: 'docker-engine',
        };
      });

      const networks: DockerNetworkInfo[] = (networksRes.body || []).map((n) => {
        const cfg = n.IPAM?.Config?.[0];
        const members = Object.entries(n.Containers || {}).map(([cid, cinfo]) => ({
          id: cid,
          name: cinfo.Name || cid.slice(0, 12),
          ipAddress: (cinfo.IPv4Address || '').split('/')[0],
        }));
        return {
          id: n.Id,
          name: n.Name,
          driver: n.Driver,
          scope: n.Scope,
          subnet: cfg?.Subnet || 'auto',
          gateway: cfg?.Gateway || 'auto',
          internal: Boolean(n.Internal),
          containers: members,
          source: 'docker-engine',
        };
      });

      return {
        engineMode: 'docker-socket',
        engineVersion: verRes.body?.Version || 'Docker Engine',
        lastScanAt: new Date().toISOString(),
        containers,
        networks,
        hostInterfaces,
      };
    } catch {
      // Fallback to CLI or Compose scanner
    }
  }

  if (await hasDockerCli()) {
    try {
      const { stdout: verOut } = await execFileAsync('docker', [
        'version',
        '--format',
        '{{.Server.Version}}',
      ]);
      const { stdout: psOut } = await execFileAsync('docker', ['ps', '-a', '--format', '{{json .}}']);
      const rows = psOut
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, string>);

      const containers: DockerContainerInfo[] = [];
      for (const r of rows) {
        let nets: Array<{ name: string; ipAddress: string; gateway: string }> = [];
        try {
          const { stdout: insp } = await execFileAsync('docker', ['inspect', r.ID]);
          const parsed = JSON.parse(insp)[0];
          const netMap = (parsed?.NetworkSettings?.Networks || {}) as Record<
            string,
            { IPAddress?: string; Gateway?: string }
          >;
          nets = Object.entries(netMap).map(([name, v]) => ({
            name,
            ipAddress: v.IPAddress || '',
            gateway: v.Gateway || '',
          }));
        } catch {
          nets = [];
        }

        containers.push({
          id: r.ID,
          shortId: r.ID.slice(0, 12),
          name: r.Names,
          image: r.Image,
          state: (r.State as ContainerState) || 'exited',
          statusText: r.Status,
          createdAt: r.CreatedAt || new Date().toISOString(),
          ports: [],
          networks: nets,
          source: 'docker-engine',
        });
      }

      const { stdout: netLs } = await execFileAsync('docker', [
        'network',
        'ls',
        '--format',
        '{{json .}}',
      ]);
      const netRows = netLs
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, string>);

      const networks: DockerNetworkInfo[] = [];
      for (const nr of netRows) {
        try {
          const { stdout: ni } = await execFileAsync('docker', ['network', 'inspect', nr.ID]);
          const parsed = JSON.parse(ni)[0];
          const cfg = parsed?.IPAM?.Config?.[0];
          const members = Object.entries(
            (parsed?.Containers || {}) as Record<string, { Name?: string; IPv4Address?: string }>
          ).map(([cid, cinfo]) => ({
            id: cid,
            name: cinfo.Name || cid.slice(0, 12),
            ipAddress: (cinfo.IPv4Address || '').split('/')[0],
          }));
          networks.push({
            id: nr.ID,
            name: nr.Name,
            driver: nr.Driver,
            scope: nr.Scope,
            subnet: cfg?.Subnet || 'auto',
            gateway: cfg?.Gateway || 'auto',
            internal: Boolean(parsed?.Internal),
            containers: members,
            source: 'docker-engine',
          });
        } catch {
          // ignore
        }
      }

      return {
        engineMode: 'docker-cli',
        engineVersion: verOut.trim(),
        lastScanAt: new Date().toISOString(),
        containers,
        networks,
        hostInterfaces,
      };
    } catch {
      // Fall through to compose detection
    }
  }

  const composeDetected = await scanWorkspaceComposeFiles();
  return {
    engineMode: 'compose-fallback',
    engineVersion: null,
    lastScanAt: new Date().toISOString(),
    containers: composeDetected.containers,
    networks: composeDetected.networks,
    hostInterfaces,
  };
}

export async function controlContainer(
  containerId: string,
  action: 'restart' | 'start' | 'stop',
  isAutoSync = false
): Promise<{ overview: DockerOverview; message: string }> {
  const safeId = assertSafeContainerId(containerId);
  const overviewBefore = await getDockerOverview();
  const target = overviewBefore.containers.find(
    (c) => c.id === safeId || c.shortId === safeId || c.name === safeId
  );
  const displayName = target?.name || safeId;

  if (overviewBefore.engineMode === 'docker-socket') {
    const res = await dockerSocketRequest('POST', `/containers/${encodeURIComponent(safeId)}/${action}`);
    if (res.statusCode >= 400) {
      const msg = `Docker socket a répondu avec le statut HTTP ${res.statusCode}`;
      recordDockerLog({
        containerId: safeId,
        containerName: displayName,
        action: isAutoSync ? 'auto-restart' : action,
        mode: 'docker-engine',
        status: 'error',
        message: msg,
      });
      throw new Error(msg);
    }
    const label =
      action === 'restart' ? 'redémarré' : action === 'start' ? 'démarré' : 'arrêté';
    const message = `Conteneur ${displayName} ${label} via Docker Engine.`;
    recordDockerLog({
      containerId: safeId,
      containerName: displayName,
      action: isAutoSync ? 'auto-restart' : action,
      mode: 'docker-engine',
      status: 'success',
      message,
    });
    return { overview: await getDockerOverview(), message };
  }

  if (overviewBefore.engineMode === 'docker-cli') {
    await execFileAsync('docker', [action, safeId], { timeout: 15000 });
    const label =
      action === 'restart' ? 'redémarré' : action === 'start' ? 'démarré' : 'arrêté';
    const message = `Conteneur ${displayName} ${label} via Docker CLI.`;
    recordDockerLog({
      containerId: safeId,
      containerName: displayName,
      action: isAutoSync ? 'auto-restart' : action,
      mode: 'docker-engine',
      status: 'success',
      message,
    });
    return { overview: await getDockerOverview(), message };
  }

  // Compose fallback simulation (when container runs without Docker socket mounted)
  const nextState: ContainerState = action === 'stop' ? 'exited' : 'running';
  composeSimState.set(target?.id || safeId, { state: nextState, updatedAt: Date.now() });
  const label =
    action === 'restart' ? 'redémarré' : action === 'start' ? 'démarré' : 'arrêté';
  const message = `Service ${displayName} ${label} (mode détection Compose — montez /var/run/docker.sock sur votre serveur pour piloter le démon Docker réel).`;
  recordDockerLog({
    containerId: safeId,
    containerName: displayName,
    action: isAutoSync ? 'auto-restart' : action,
    mode: 'compose-simulation',
    status: 'success',
    message,
  });
  return { overview: await getDockerOverview(), message };
}

export async function getContainerLogs(containerId: string): Promise<string> {
  const safeId = assertSafeContainerId(containerId);
  const overview = await getDockerOverview();

  if (overview.engineMode === 'docker-socket') {
    const res = await dockerSocketRequest<string>(
      'GET',
      `/containers/${encodeURIComponent(safeId)}/logs?stdout=1&stderr=1&tail=60&timestamps=1`
    );
    return typeof res.body === 'string'
      ? res.body.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
      : JSON.stringify(res.body, null, 2);
  }

  if (overview.engineMode === 'docker-cli') {
    const { stdout, stderr } = await execFileAsync('docker', ['logs', '--tail', '60', safeId], {
      timeout: 8000,
    });
    return [stdout, stderr].filter(Boolean).join('\n') || 'Aucun log disponible.';
  }

  const c = overview.containers.find((item) => item.id === safeId || item.name === safeId);
  const related = dockerLogs.filter((l) => l.containerId === safeId || l.containerName === c?.name);
  const lines = [
    `[${new Date().toISOString()}] Service détecté : ${c?.name || safeId} (${c?.image || 'image'})`,
    `[${new Date().toISOString()}] Réseaux connectés : ${(c?.networks || []).map((n) => `${n.name} (${n.ipAddress})`).join(', ') || 'aucun'}`,
    `[${new Date().toISOString()}] Mode actif : Détection Compose (démon Docker non monté dans cet aperçu)`,
    ...related.map((r) => `[${r.timestamp}] [${r.action}] ${r.message}`),
  ];
  return lines.join('\n');
}
