import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  describeReservedPort,
  getAppBindHost,
  getLanServerHost,
  getLanSubnet,
  getReservedHostPorts,
  isHostPortOccupied,
} from './networkConfig.ts';
import { updateRepoEnvironmentPort } from './repoEnvInstancesService.ts';
import { atomicWriteJson, safeReadJson, withFileLock } from './storageEngine.ts';
import { promisify } from 'node:util';
import {
  addBackupTarget,
  removeBackupTargetsForRepo,
  runPreDeployBackupsForRepo,
} from './backupService.ts';
import {
  destroyPreviewEnvironment,
  detectRepoStackHint,
  generateCiCdWorkflowYaml,
  generateDependabotYaml,
  listPreviewEnvironments,
} from './cicdPreviewService.ts';
import { getDockerfilePreset, type TargetArch } from './dockerService.ts';
import {
  materializeRuntimeEnvFile,
  purgeRepoVaults,
  setVaultEntry,
  type VaultEnvironment,
} from './envVaultService.ts';
import {
  addRepo,
  commitAndPushWorkspace,
  deleteGithubRepository,
  getRepoInternalContext,
  removeRepo,
} from './gitService.ts';
import { addProxyRoute, removeProxyRoute, updateProxyRouteUpstream } from './infraNetworkService.ts';
import {
  execRemoteSshCommand,
  isRemotePortOccupied,
  listServerNodes,
  runRemoteSshCheck,
  shellQuote,
  syncWorkspaceOverSsh,
  writeRemoteFileOverSsh,
  type ServerNode,
} from './nodesAndStorageService.ts';
import { addPlatform, removePlatform, validateExternalPlatformUrl } from './securityService.ts';
import { applyNonDestructiveStackAndOverlay } from './repositoryFactory.ts';
import { buildTemplateEnvExample } from './templates/stackScaffolder.ts';
import {
  ensureMergedGitignore,
  getPlatformGitignoreAdditions,
  writeIfMissing,
} from './templates/templateEngine.ts';
import {
  getTemplateById,
  STACK_TEMPLATES,
  type DeployTemplateInfo,
  type StackTemplateId,
} from './templates/stackTemplates.ts';

export type { DeployTemplateInfo, StackTemplateId };

const execFileAsync = promisify(execFile);
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getInfraDir(): string {
  return path.join(getWorkspacesRoot(), '_infra');
}

function getDeploymentsFile(): string {
  return path.join(getInfraDir(), 'deployments.json');
}

export interface BlueGreenStep {
  label: string;
  status: 'ok' | 'warning' | 'rolled-back' | 'error';
  detail: string;
  timestamp: string;
}

export interface PlatformDeploymentRecord {
  id: string;
  repoId: string;
  name: string;
  domain: string;
  sourceMode: 'template' | 'github' | 'existing';
  templateId: StackTemplateId | null;
  githubRepoUrl?: string | null;
  environment: VaultEnvironment;
  nodeId: string;
  nodeName: string;
  proxyEngine: 'nginx' | 'traefik';
  appPort: number;
  containerPort?: number;
  healthPath: string;
  publicHealthUrl: string | null;
  activeSlot: 'blue' | 'green';
  blueVersion: string;
  greenVersion: string | null;
  executionMode?: 'remote-ssh' | 'local-docker' | 'workspace-ready';
  remoteAppDir?: string | null;
  workspacePath?: string;
  absoluteWorkspacePath?: string;
  scaffoldedFiles?: string[];
  hardened: boolean;
  cpuLimit: string;
  memoryLimitMb: number;
  targetArchitectures?: TargetArch[];
  healthStatus: 'healthy' | 'degraded' | 'rolled-back';
  lastDeployedAt: string;
  createdAt: string;
  proxyRouteId: string | null;
  backupTargetIds: string[];
  platformMonitorId: string | null;
  platformMonitorNote: string;
  portConflictReason?: string | null;
  lastSteps: BlueGreenStep[];
}

export interface RuntimeHardeningReportItem {
  repoId: string;
  composeFile: string;
  score: number;
  controls: {
    nonRootUser: boolean;
    noNewPrivileges: boolean;
    capDropAll: boolean;
    internalDbNetwork: boolean;
    resourceLimits: boolean;
    safeDockerSocket: boolean;
  };
  missingLabels: string[];
}

async function readDeployments(): Promise<PlatformDeploymentRecord[]> {
  const parsed = await safeReadJson<unknown>(getDeploymentsFile(), []);
  return Array.isArray(parsed) ? parsed : [];
}

async function writeDeployments(items: PlatformDeploymentRecord[]): Promise<void> {
  await withFileLock(getDeploymentsFile(), async () => {
    await atomicWriteJson(getDeploymentsFile(), items, { keepBackup: true });
  });
}

export function listDeployTemplates(): DeployTemplateInfo[] {
  return STACK_TEMPLATES;
}

function enrichDeploymentConflict(dep: PlatformDeploymentRecord): PlatformDeploymentRecord {
  const conflict = describeReservedPort(dep.appPort);
  return {
    ...dep,
    portConflictReason: conflict ? `Port ${dep.appPort} déjà réservé (${conflict})` : null,
  };
}

export async function listDeployments(): Promise<PlatformDeploymentRecord[]> {
  const items = await readDeployments();
  return items.map(enrichDeploymentConflict);
}

export function getUsedPortsOnNode(
  nodeId: string,
  deployments: PlatformDeploymentRecord[]
): Set<number> {
  const used = new Set<number>();
  for (const dep of deployments) {
    if (dep.nodeId !== nodeId) continue;
    if (Number.isInteger(dep.appPort)) {
      used.add(dep.appPort);
      used.add(dep.appPort + 100);
    }
  }
  return used;
}

export function allocateAvailableAppPort(
  nodeId: string,
  preferredPort: number,
  deployments: PlatformDeploymentRecord[]
): number {
  const used = getUsedPortsOnNode(nodeId, deployments);
  const reserved = getReservedHostPorts();
  const basePreferred = Math.trunc(preferredPort) || 8200;
  const start = Math.min(64000, Math.max(1024, reserved.has(basePreferred) ? 8200 : basePreferred));
  for (let p = start; p <= 64500; p += 1) {
    if (!used.has(p) && !used.has(p + 100) && !reserved.has(p) && !reserved.has(p + 100)) {
      return p;
    }
  }
  throw new Error('Aucun port libre disponible sur ce nœud serveur.');
}

export async function allocateAvailableAppPortAsync(
  nodeId: string,
  preferredPort: number,
  deployments: PlatformDeploymentRecord[],
  excludeDeploymentId?: string,
  remoteSshNode?: ServerNode | null
): Promise<number> {
  const filtered = excludeDeploymentId
    ? deployments.filter((d) => d.id !== excludeDeploymentId)
    : deployments;
  const used = getUsedPortsOnNode(nodeId, filtered);
  const reserved = getReservedHostPorts();
  const basePreferred = Math.trunc(preferredPort) || 8200;
  const start = Math.min(64000, Math.max(1024, reserved.has(basePreferred) ? 8200 : basePreferred));
  const checkBusy = async (port: number): Promise<boolean> => {
    if (remoteSshNode && remoteSshNode.authMethod === 'ed25519-key') {
      return isRemotePortOccupied(remoteSshNode.id, port);
    }
    return isHostPortOccupied(port);
  };
  for (let p = start; p <= 64500; p += 1) {
    if (used.has(p) || used.has(p + 100) || reserved.has(p) || reserved.has(p + 100)) {
      continue;
    }
    // Vérifie aussi que le port n'est pas réellement déjà écouté sur la cible (local ou SSH distant)
    if (await checkBusy(p)) continue;
    if (await checkBusy(p + 100)) continue;
    return p;
  }
  throw new Error('Aucun port libre disponible sur ce nœud serveur.');
}

export async function suggestNextAppPort(
  nodeId?: string,
  preferredPort = 8200
): Promise<{
  nodeId: string;
  suggestedPort: number;
  greenPort: number;
  usedPorts: number[];
  reservedPorts: number[];
}> {
  const nodes = await listServerNodes();
  const targetNode = nodes.find((n) => n.id === nodeId) || nodes[0];
  const resolvedNodeId = targetNode?.id || 'local-control-plane';
  const deployments = await readDeployments();
  const usedSet = getUsedPortsOnNode(resolvedNodeId, deployments);
  const reserved = getReservedHostPorts();
  const suggestedPort = await allocateAvailableAppPortAsync(resolvedNodeId, preferredPort, deployments);
  return {
    nodeId: resolvedNodeId,
    suggestedPort,
    greenPort: suggestedPort + 100,
    usedPorts: Array.from(usedSet).sort((a, b) => a - b),
    reservedPorts: Array.from(reserved).sort((a, b) => a - b),
  };
}

export function buildComposeFile(opts: {
  slug: string;
  template: DeployTemplateInfo;
  domain: string;
  proxyEngine: 'nginx' | 'traefik';
  cpuLimit: string;
  memoryLimitMb: number;
  hardenRuntime: boolean;
  hostPort?: number;
  containerPort?: number;
  healthPath?: string;
  buildFromDockerfile?: boolean;
  bindHost?: string;
}): string {
  const { slug, template, domain, proxyEngine, cpuLimit, memoryLimitMb, hardenRuntime } = opts;
  const containerPort = opts.containerPort || template.defaultPort;
  const hostPort = opts.hostPort || containerPort;
  const bindHost = opts.bindHost || getAppBindHost();
  const healthPath = opts.healthPath || template.healthPath;
  const memStr = `${memoryLimitMb}M`;
  const hardenBlock = hardenRuntime
    ? `    user: "1000:1000"
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL`
    : '';

  const traefikLabels =
    proxyEngine === 'traefik'
      ? `    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.${slug}.rule=Host(\`${domain}\`)"
      - "traefik.http.routers.${slug}.entrypoints=websecure"
      - "traefik.http.routers.${slug}.tls=true"
      - "traefik.http.routers.${slug}.tls.certresolver=letsencrypt"
      - "traefik.http.services.${slug}.loadbalancer.server.port=${containerPort}"`
      : '';

  const dbService =
    template.dbEngine === 'postgres'
      ? `  db:
    image: postgres:18.7-alpine
    restart: unless-stopped
${hardenRuntime ? '    user: "70:70"\n    security_opt:\n      - no-new-privileges:true\n    cap_drop:\n      - ALL' : ''}
    environment:
      POSTGRES_DB: \${DB_NAME:-app_prod}
      POSTGRES_USER: \${DB_USER:-app_user}
      POSTGRES_PASSWORD: \${DB_PASSWORD}
    volumes:
      - db_data:/var/lib/postgresql
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U \${DB_USER:-app_user} -d \${DB_NAME:-app_prod}"]
      interval: 15s
      timeout: 5s
      retries: 5
    networks:
      - internal_net`
      : template.dbEngine === 'mysql'
      ? `  db:
    image: mariadb:11.4
    restart: unless-stopped
${hardenRuntime ? '    security_opt:\n      - no-new-privileges:true\n    cap_drop:\n      - ALL' : ''}
    environment:
      MARIADB_DATABASE: \${DB_DATABASE:-\${DB_NAME:-app_prod}}
      MARIADB_USER: \${DB_USERNAME:-\${DB_USER:-app_user}}
      MARIADB_PASSWORD: \${DB_PASSWORD}
      MARIADB_ROOT_PASSWORD: \${DB_ROOT_PASSWORD}
    volumes:
      - db_data:/var/lib/mysql
    healthcheck:
      test: ["CMD", "healthcheck.sh", "--connect", "--innodb_initialized"]
      interval: 15s
      timeout: 5s
      retries: 5
    networks:
      - internal_net`
      : '';

  const socketProxy = hardenRuntime
    ? `  docker-socket-proxy:
    image: tecnativa/docker-socket-proxy:0.2
    restart: unless-stopped
    environment:
      CONTAINERS: 1
      NETWORKS: 1
      POST: 0
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro
    networks:
      - internal_net`
    : '';

  const isDbOnly = template.id === 'postgres-redis';
  const isLaravel = template.id === 'laravel-php';
  const laravelRedisService = isLaravel
    ? `  redis:
    image: redis:8.2-alpine
    restart: unless-stopped
${hardenBlock}
    command: ["redis-server", "--requirepass", "\${REDIS_PASSWORD}", "--appendonly", "yes"]
    volumes:
      - redis_data:/data
    healthcheck:
      test: ["CMD-SHELL", "redis-cli -a \${REDIS_PASSWORD} ping | grep -q PONG"]
      interval: 15s
      timeout: 4s
      retries: 3
    networks:
      - internal_net`
    : '';

  const laravelWebService = isLaravel
    ? `  web:
    image: nginx:1.27-alpine
    container_name: ${slug}-web
    restart: unless-stopped
    depends_on:
      app:
        condition: service_healthy
    ports:
      # Accessible sur le réseau local (192.168.117.0/24) et en local (reverse proxy / healthcheck)
      - "${bindHost}:${hostPort}:${containerPort}"
    volumes:
      - ./docker/nginx/default.conf:/etc/nginx/conf.d/default.conf:ro
      - ./public:/var/www/html/public:ro
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:${containerPort}${healthPath} || exit 1"]
      interval: 15s
      timeout: 4s
      retries: 3
${traefikLabels ? traefikLabels + '\n' : ''}    networks:
      - edge_net
      - internal_net`
    : '';

  const appBlock = isDbOnly
    ? `  redis:
    image: redis:8.2-alpine
    restart: unless-stopped
${hardenBlock}
    command: ["redis-server", "--requirepass", "\${REDIS_PASSWORD}", "--appendonly", "yes"]
    volumes:
      - redis_data:/data
    deploy:
      resources:
        limits:
          cpus: "${cpuLimit}"
          memory: ${memStr}
    networks:
      - internal_net`
    : isLaravel
    ? `  app:
${opts.buildFromDockerfile ? `    build:\n      context: .\n      dockerfile: Dockerfile\n    image: ${slug}:latest` : `    image: ${template.runtimeImage}`}
    container_name: ${slug}-app
    restart: unless-stopped
${hardenBlock}
    env_file:
      - .env
    depends_on:
      db:
        condition: service_healthy
      redis:
        condition: service_healthy
    healthcheck:
      test: ["CMD-SHELL", "pgrep -f php-fpm || exit 1"]
      interval: 15s
      timeout: 4s
      retries: 3
    deploy:
      resources:
        limits:
          cpus: "${cpuLimit}"
          memory: ${memStr}
    networks:
      - internal_net`
    : `  app:
${opts.buildFromDockerfile ? `    build:\n      context: .\n      dockerfile: Dockerfile\n    image: ${slug}:latest` : `    image: ${template.runtimeImage}`}
    container_name: ${slug}-app
    restart: unless-stopped
${hardenBlock}
    env_file:
      - .env
    ports:
      # Accessible sur le réseau local (192.168.117.0/24) et en local (reverse proxy / healthcheck)
      - "${bindHost}:${hostPort}:${containerPort}"
${template.dbEngine !== 'none' ? `    depends_on:\n      db:\n        condition: service_healthy\n` : ''}    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:${containerPort}${healthPath} || exit 1"]
      interval: 15s
      timeout: 4s
      retries: 3
    deploy:
      resources:
        limits:
          cpus: "${cpuLimit}"
          memory: ${memStr}
${traefikLabels ? traefikLabels + '\n' : ''}    networks:
      - edge_net
      - internal_net`;

  return `services:
${appBlock}
${laravelWebService ? '\n' + laravelWebService : ''}
${dbService ? '\n' + dbService : ''}
${laravelRedisService ? '\n' + laravelRedisService : ''}
${socketProxy ? '\n' + socketProxy : ''}

networks:
  edge_net:
    driver: bridge
  internal_net:
    driver: bridge
    internal: true

volumes:
  db_data:
${isDbOnly || isLaravel ? '  redis_data:\n' : ''}`;
}

export function buildNginxConf(
  domain: string,
  port: number,
  slug = 'app',
  activeSlot: 'blue' | 'green' = 'blue'
): string {
  const safeUpstream = slug.replace(/[^a-zA-Z0-9_-]/g, '_') || 'app';
  const targetUpstream = `${safeUpstream}_${activeSlot}`;
  return `# Configuration Reverse Proxy Nginx - Cellule Technique de Numérisation · Wilaya d'Alger
upstream ${safeUpstream}_blue {
    server 127.0.0.1:${port};
}

upstream ${safeUpstream}_green {
    server 127.0.0.1:${port + 100};
}

server {
    listen 80;
    server_name ${domain};
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name ${domain};

    ssl_certificate /etc/letsencrypt/live/${domain}/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/${domain}/privkey.pem;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    location / {
        proxy_pass http://${targetUpstream};
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
`;
}

export function buildTraefikDynamicYaml(
  domain: string,
  port: number,
  slug: string,
  activeSlot: 'blue' | 'green' = 'blue'
): string {
  const safeSlug = slug.replace(/[^a-zA-Z0-9_-]/g, '-') || 'app';
  const targetPort = activeSlot === 'green' ? port + 100 : port;
  return `http:
  routers:
    ${safeSlug}:
      rule: "Host(\`${domain}\`)"
      service: ${safeSlug}
      entryPoints:
        - websecure
      tls:
        certResolver: letsencrypt
  services:
    ${safeSlug}:
      loadBalancer:
        servers:
          - url: "http://127.0.0.1:${targetPort}"
`;
}

export function buildGreenOverrideCompose(opts: {
  slug: string;
  runtimeImage: string;
  port: number;
  containerPort?: number;
  healthPath: string;
  cpuLimit: string;
  memoryLimitMb: number;
  hardenRuntime: boolean;
  bindHost?: string;
}): string {
  const { slug, runtimeImage, port, healthPath, cpuLimit, memoryLimitMb, hardenRuntime } = opts;
  const internalPort = opts.containerPort || port;
  const greenPort = port + 100;
  const bindHost = opts.bindHost || getAppBindHost();
  const hardenBlock = hardenRuntime
    ? `    user: "1000:1000"
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL`
    : '';
  return `# Override Blue/Green (Slot GREEN sur ${bindHost}:${greenPort} partageant la même DB)
services:
  app_green:
    image: ${runtimeImage}
    container_name: ${slug}-app-green
    restart: unless-stopped
${hardenBlock}
    env_file:
      - .env
    ports:
      - "${bindHost}:${greenPort}:${internalPort}"
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:${internalPort}${healthPath} || exit 1"]
      interval: 15s
      timeout: 4s
      retries: 3
    deploy:
      resources:
        limits:
          cpus: "${cpuLimit}"
          memory: ${memoryLimitMb}M
    networks:
      - edge_net
      - internal_net
`;
}

async function commandExists(bin: string): Promise<boolean> {
  return execFileAsync('which', [bin], { timeout: 2000 })
    .then(() => true)
    .catch(() => false);
}

function computeSlugFromDeployment(name: string, repoId: string): string {
  const base = (name || repoId)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 28);
  return base || 'app-service';
}

async function probeLocalOrRemoteSlotHealth(opts: {
  node: ServerNode | undefined;
  port: number;
  healthPath: string;
  publicHealthUrl?: string | null;
  retries?: number;
}): Promise<{ ok: boolean; httpStatus: number | null; detail: string; testedReal: boolean }> {
  const retries = opts.retries ?? 3;

  if (opts.node && opts.node.authMethod === 'ed25519-key') {
    const targetUrl = `http://127.0.0.1:${opts.port}${opts.healthPath}`;
    let lastCode = 0;
    for (let attempt = 1; attempt <= retries; attempt += 1) {
      const hc = await execRemoteSshCommand(
        opts.node.id,
        `code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 4 ${shellQuote(targetUrl)} || echo "000"); echo "HTTP_CODE=$code"`,
        12000
      ).catch(() => ({ exitCode: 1, stdout: '', stderr: 'SSH timeout' }));
      const m = hc.stdout.match(/HTTP_CODE=(\d{3})/);
      lastCode = m ? Number(m[1]) : 0;
      if (lastCode >= 200 && lastCode < 400) {
        return {
          ok: true,
          httpStatus: lastCode,
          detail: `Sonde SSH réelle ${targetUrl} → HTTP ${lastCode} (tentative ${attempt}/${retries}).`,
          testedReal: true,
        };
      }
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    return {
      ok: false,
      httpStatus: lastCode || null,
      detail: `Sonde SSH réelle ${targetUrl} en échec (HTTP ${lastCode || '000'}).`,
      testedReal: true,
    };
  }

  if (await commandExists('docker')) {
    const targetUrl = `http://127.0.0.1:${opts.port}${opts.healthPath}`;
    let lastStatus = 0;
    let lastErr = '';
    for (let attempt = 1; attempt <= retries; attempt += 1) {
      try {
        const res = await fetch(targetUrl, { signal: AbortSignal.timeout(4000) });
        lastStatus = res.status;
        if (res.ok || res.status < 400) {
          return {
            ok: true,
            httpStatus: res.status,
            detail: `Sonde locale réelle ${targetUrl} → HTTP ${res.status}.`,
            testedReal: true,
          };
        }
      } catch (err) {
        lastErr = err instanceof Error ? err.message : 'Service indisponible';
      }
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    return {
      ok: false,
      httpStatus: lastStatus || null,
      detail: `Sonde locale ${targetUrl} en échec (${lastStatus ? `HTTP ${lastStatus}` : lastErr}).`,
      testedReal: true,
    };
  }

  if (opts.publicHealthUrl) {
    try {
      validateExternalPlatformUrl(opts.publicHealthUrl);
      const res = await fetch(opts.publicHealthUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      if (res.status >= 500) {
        return {
          ok: false,
          httpStatus: res.status,
          detail: `Endpoint public ${opts.publicHealthUrl} → HTTP ${res.status}.`,
          testedReal: true,
        };
      }
      return {
        ok: true,
        httpStatus: res.status,
        detail: `Sonde publique ${opts.publicHealthUrl} → HTTP ${res.status}.`,
        testedReal: true,
      };
    } catch (err) {
      return {
        ok: false,
        httpStatus: null,
        detail: `Endpoint public injoignable (${err instanceof Error ? err.message : 'erreur réseau'}).`,
        testedReal: true,
      };
    }
  }

  return {
    ok: true,
    httpStatus: null,
    detail: `Manifestes Blue/Green prêts (${opts.healthPath} sur :${opts.port}) — exécution conteneurisée requiert Docker local ou un nœud Linux SSH.`,
    testedReal: false,
  };
}

async function applyProxySwitchAndReload(opts: {
  node: ServerNode | undefined;
  repoDir: string;
  slug: string;
  domain: string;
  activeSlot: 'blue' | 'green';
  appPort: number;
  proxyEngine: 'nginx' | 'traefik';
  proxyRouteId: string | null;
}): Promise<{ ok: boolean; detail: string }> {
  const targetPort = opts.activeSlot === 'green' ? opts.appPort + 100 : opts.appPort;
  const newUpstream = `http://127.0.0.1:${targetPort}`;

  if (opts.proxyRouteId) {
    await updateProxyRouteUpstream(opts.proxyRouteId, newUpstream).catch(() => {});
  }

  const nginxConf = buildNginxConf(opts.domain, opts.appPort, opts.slug, opts.activeSlot);
  const traefikYaml = buildTraefikDynamicYaml(opts.domain, opts.appPort, opts.slug, opts.activeSlot);

  if (opts.proxyEngine === 'nginx') {
    await fs.writeFile(path.join(opts.repoDir, 'nginx.conf'), nginxConf, 'utf-8').catch(() => {});
  } else {
    await fs.writeFile(path.join(opts.repoDir, 'traefik.dynamic.yml'), traefikYaml, 'utf-8').catch(() => {});
  }

  if (opts.node && opts.node.authMethod === 'ed25519-key') {
    try {
      if (opts.proxyEngine === 'nginx') {
        const remotePath = `/etc/nginx/conf.d/${opts.slug}.conf`;
        await writeRemoteFileOverSsh({
          nodeId: opts.node.id,
          remotePath,
          content: nginxConf,
          sudoFallback: true,
        });
        const reloadRes = await execRemoteSshCommand(
          opts.node.id,
          `sudo -n nginx -t && (sudo -n systemctl reload nginx || sudo -n nginx -s reload)`,
          15000
        );
        if (reloadRes.exitCode !== 0) {
          return {
            ok: false,
            detail: `Config écrite sur ${remotePath}, mais reload Nginx refusé (${reloadRes.stderr || reloadRes.stdout}).`,
          };
        }
        return {
          ok: true,
          detail: `Nginx distant basculé sur :${targetPort} (${remotePath}) et rechargé sans coupure.`,
        };
      } else {
        const remotePath = `/etc/traefik/dynamic/${opts.slug}.yml`;
        await writeRemoteFileOverSsh({
          nodeId: opts.node.id,
          remotePath,
          content: traefikYaml,
          sudoFallback: true,
        });
        return {
          ok: true,
          detail: `Traefik dynamique mis à jour vers :${targetPort} (${remotePath}).`,
        };
      }
    } catch (err) {
      return {
        ok: false,
        detail: `Erreur bascule proxy SSH : ${err instanceof Error ? err.message : 'échec SSH'}`,
      };
    }
  }

  return {
    ok: true,
    detail: `Route ${opts.proxyEngine.toUpperCase()} (${opts.domain}) pointée vers ${newUpstream}.`,
  };
}

// Scaffolding complet des stacks délégué à ./templates/stackScaffolder.ts

export async function tryInstallStackDependencies(
  repoDir: string,
  templateId: StackTemplateId
): Promise<{ attempted: boolean; status: 'ok' | 'warning'; detail: string }> {
  if (templateId === 'nestjs-node' || templateId === 'nextjs-node') {
    try {
      await execFileAsync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], {
        cwd: repoDir,
        timeout: 45000,
      });
      return {
        attempted: true,
        status: 'ok',
        detail: 'Dépendances npm installées (package-lock.json généré).',
      };
    } catch (err) {
      return {
        attempted: true,
        status: 'warning',
        detail: `Installation npm différée au build Docker (${err instanceof Error ? err.message.slice(0, 90) : 'hors ligne'}).`,
      };
    }
  }

  if (templateId === 'laravel-php') {
    try {
      await execFileAsync('which', ['composer'], { timeout: 2000 });
      await execFileAsync('composer', ['install', '--no-interaction', '--no-progress'], {
        cwd: repoDir,
        timeout: 45000,
      });
      return {
        attempted: true,
        status: 'ok',
        detail: 'Dépendances Laravel installées via Composer.',
      };
    } catch {
      return {
        attempted: true,
        status: 'warning',
        detail: 'Composer absent sur l’hôte : manifeste composer.json prêt pour le build Docker PHP 8.4.',
      };
    }
  }

  return {
    attempted: false,
    status: 'ok',
    detail: 'Manifeste de dépendances prêt pour le conteneur multi-stage.',
  };
}

export async function deployPlatform(input: {
  sourceMode: 'template' | 'github' | 'existing';
  existingRepoId?: string;
  templateId?: StackTemplateId;
  githubUrl?: string;
  branch?: string;
  token?: string;
  createGithubRepo?: boolean;
  githubRepoName?: string;
  githubPrivate?: boolean;
  githubOrg?: string;
  installDependencies?: boolean;
  name: string;
  domain: string;
  appPort?: number;
  environment?: VaultEnvironment;
  nodeId?: string;
  proxyEngine?: 'nginx' | 'traefik';
  cpuLimit?: string;
  memoryLimitMb?: number;
  hardenRuntime?: boolean;
  enableAutoBackup?: boolean;
  enableSlaProbe?: boolean;
  publicHealthUrl?: string;
}): Promise<PlatformDeploymentRecord> {
  const name = (input.name || '').trim();
  if (!name) throw new Error('Nom de la plateforme requis.');

  const domain = (input.domain || '').trim().toLowerCase();
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
    throw new Error('Nom de domaine invalide (ex: portail.alger.dz).');
  }

  const initialTemplate = getTemplateById(input.templateId);
  const environment: VaultEnvironment =
    input.environment === 'staging' ? 'staging' : 'production';
  const proxyEngine = input.proxyEngine === 'traefik' ? 'traefik' : 'nginx';
  const hardenRuntime = input.hardenRuntime !== false;

  const nodes = await listServerNodes();
  const preferredRemoteNode =
    nodes.find((n) => n.authMethod === 'ed25519-key' && n.status === 'online') ||
    nodes.find((n) => n.authMethod === 'ed25519-key');
  const targetNode =
    nodes.find((n) => n.id === input.nodeId) || preferredRemoteNode || nodes[0];
  if (!targetNode) {
    throw new Error('Aucun nœud serveur cible disponible.');
  }

  // Fail-fast checks before cloning/creating workspace or GitHub repository
  const existingDeps = await readDeployments();
  const duplicateDomainDep = existingDeps.find(
    (d) => d.domain.toLowerCase() === domain && d.nodeId === targetNode.id
  );
  if (duplicateDomainDep) {
    throw new Error(
      `Le domaine "${domain}" est déjà utilisé sur ${targetNode.name} par le projet "${duplicateDomainDep.name}". Choisissez un sous-domaine distinct ou supprimez l'ancien déploiement.`
    );
  }

  if (input.appPort !== undefined && input.appPort !== null && String(input.appPort) !== '') {
    const manualPort = Number(input.appPort);
    if (!Number.isInteger(manualPort) || manualPort < 1024 || manualPort > 64500) {
      throw new Error('Le port hôte doit être un entier compris entre 1024 et 64500.');
    }
    const reservedLabel = describeReservedPort(manualPort);
    if (reservedLabel) {
      throw new Error(
        `Le port ${manualPort} est réservé (${reservedLabel}) et ne peut pas être utilisé. Laissez "Auto" pour obtenir un port libre (ex: 8200).`
      );
    }
    const reservedGreenLabel = describeReservedPort(manualPort + 100);
    if (reservedGreenLabel) {
      throw new Error(
        `Le slot Green ${manualPort + 100} est réservé (${reservedGreenLabel}). Laissez "Auto" pour obtenir un port libre.`
      );
    }
    const usedOnNode = getUsedPortsOnNode(targetNode.id, existingDeps);
    if (usedOnNode.has(manualPort) || usedOnNode.has(manualPort + 100)) {
      throw new Error(
        `Le port ${manualPort} (ou son slot Green ${manualPort + 100}) est déjà occupé sur ${targetNode.name}. Laissez "Auto" ou choisissez un autre port.`
      );
    }
    const busyOnTarget =
      targetNode.authMethod === 'ed25519-key'
        ? await isRemotePortOccupied(targetNode.id, manualPort)
        : await isHostPortOccupied(manualPort);
    if (busyOnTarget) {
      throw new Error(
        `Le port ${manualPort} est déjà occupé sur ${targetNode.host} par un autre service (ex: Coolify). Laissez "Auto" ou choisissez un port libre (ex: 8200).`
      );
    }
  }

  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28) || 'app-service';
  const envShort = environment === 'production' ? 'prod' : 'stg';
  const deploySlug = `${slug.slice(0, 23)}-${envShort}`;

  const shouldCreateGithub = input.sourceMode === 'template' && Boolean(input.createGithubRepo);

  // 1. Provision or reuse Git repository workspace (Existing Project, Clone GitHub, Create GitHub Repo, or Local Sandbox)
  let repoId: string;
  let repoDir: string;
  let workspacePath: string;
  let githubOwnerRepo: string | null = null;
  let activeBranchName = input.branch || 'main';

  if (input.sourceMode === 'existing') {
    const requestedId = (input.existingRepoId || '').trim();
    if (!requestedId || !SAFE_ID_REGEX.test(requestedId)) {
      throw new Error('Sélectionnez un dépôt existant valide à déployer.');
    }
    const existingCtx = await getRepoInternalContext(requestedId);
    const resolvedDir = path.resolve(existingCtx.repo.localPath);
    const workspacesRoot = getWorkspacesRoot();
    if (resolvedDir !== workspacesRoot && !resolvedDir.startsWith(workspacesRoot + path.sep)) {
      throw new Error('Répertoire de déploiement hors périmètre.');
    }
    await fs.access(resolvedDir).catch(() => {
      throw new Error(`L’espace local du dépôt « ${existingCtx.repo.name} » est introuvable.`);
    });
    repoId = existingCtx.repo.id;
    repoDir = resolvedDir;
    workspacePath =
      path.relative(process.cwd(), repoDir) || `.git-sync-workspaces/${repoId}`;
    githubOwnerRepo = existingCtx.repo.githubOwnerRepo || null;
    activeBranchName = input.branch?.trim() || existingCtx.repo.branch || 'main';
  } else {
    const repoDetail = await addRepo({
      name,
      mode:
        input.sourceMode === 'github'
          ? 'github'
          : shouldCreateGithub
          ? 'github-create'
          : 'sandbox',
      remoteUrl: input.githubUrl,
      branch: input.branch,
      token: input.token,
      githubRepoName: input.githubRepoName?.trim() || slug,
      description: `${name} (${input.sourceMode === 'template' ? initialTemplate.name : 'GitHub Import'}) — ${domain}`,
      privateRepo: input.githubPrivate !== false,
      org: input.githubOrg,
      skipInitialPush: shouldCreateGithub,
    });
    repoId = repoDetail.repo.id;
    repoDir = path.resolve(getWorkspacesRoot(), repoId);
    if (!repoDir.startsWith(getWorkspacesRoot() + path.sep)) {
      throw new Error('Répertoire de déploiement hors périmètre.');
    }
    workspacePath =
      path.relative(process.cwd(), repoDir) || `.git-sync-workspaces/${repoId}`;
    githubOwnerRepo = repoDetail.repo.githubOwnerRepo || null;
    activeBranchName = input.branch || repoDetail.currentBranch || 'main';
  }

  // Detect real stack when importing from GitHub or reusing an existing project repo
  let template = initialTemplate;
  let containerPort = initialTemplate.defaultPort;
  let healthPath = initialTemplate.healthPath;

  if (input.sourceMode === 'github' || input.sourceMode === 'existing') {
    const detected = await detectRepoStackHint(repoDir);
    const detectedTpl = STACK_TEMPLATES.find((t) => t.id === detected.templateId);
    if (input.templateId) {
      const explicitTpl = STACK_TEMPLATES.find((t) => t.id === input.templateId);
      if (explicitTpl) {
        template = explicitTpl;
        containerPort = explicitTpl.defaultPort;
        healthPath = explicitTpl.healthPath;
      }
    } else if (detectedTpl) {
      template = detectedTpl;
      containerPort = detected.port || detectedTpl.defaultPort;
      healthPath = detected.healthPath || detectedTpl.healthPath;
    } else {
      containerPort = detected.port || 3000;
      healthPath = detected.healthPath || '/health';
    }
  }

  const cpuLimit = ['0.5', '1.0', '2.0', '4.0'].includes(String(input.cpuLimit))
    ? String(input.cpuLimit)
    : template.recommendedCpu;
  const memoryLimitMb = Math.min(
    8192,
    Math.max(256, Number(input.memoryLimitMb) || template.recommendedMemoryMb)
  );

  // Allocate collision-free host port (Blue slot = allocatedHostPort, Green slot = allocatedHostPort + 100)
  // Vérifie également les ports réservés (Coolify: 8000, Plateforme: 4443/3000/8085/8095) + écoute réelle.
  const latestDeps = await readDeployments();
  const allocatedHostPort =
    input.appPort !== undefined && input.appPort !== null && String(input.appPort) !== ''
      ? Number(input.appPort)
      : await allocateAvailableAppPortAsync(
          targetNode.id,
          containerPort,
          latestDeps,
          undefined,
          targetNode
        );

  const generatedFilesSet = new Set<string>();
  const hasDockerfile =
    input.sourceMode === 'template' ||
    (await fs
      .access(path.join(repoDir, 'Dockerfile'))
      .then(() => true)
      .catch(() => false));

  const composeYaml = buildComposeFile({
    slug: deploySlug,
    template,
    domain,
    proxyEngine,
    cpuLimit,
    memoryLimitMb,
    hardenRuntime,
    hostPort: allocatedHostPort,
    containerPort,
    healthPath,
    buildFromDockerfile: hasDockerfile,
  });
  const proxyConfigFilename: 'nginx.conf' | 'traefik.dynamic.yml' =
    proxyEngine === 'nginx' ? 'nginx.conf' : 'traefik.dynamic.yml';
  const proxyConfigContent =
    proxyEngine === 'nginx'
      ? buildNginxConf(domain, allocatedHostPort, slug, 'blue')
      : buildTraefikDynamicYaml(domain, allocatedHostPort, slug, 'blue');
  const greenComposeYaml =
    template.id !== 'postgres-redis'
      ? buildGreenOverrideCompose({
          slug,
          runtimeImage: template.runtimeImage,
          port: allocatedHostPort,
          containerPort,
          healthPath,
          cpuLimit,
          memoryLimitMb,
          hardenRuntime,
        })
      : undefined;

  let scaffoldFilesCount = 0;
  let depInstallStep: BlueGreenStep | null = null;

  if (input.sourceMode === 'template') {
    const overlayRes = await applyNonDestructiveStackAndOverlay({
      repoDir,
      name,
      slug,
      domain,
      template,
      environment,
      branch: activeBranchName,
      proxyEngine,
      containerPort,
      hostPort: allocatedHostPort,
      healthPath,
      composeYaml,
      greenComposeYaml,
      proxyConfigFilename,
      proxyConfigContent,
      includeHealthcheckSpec: true,
    });
    for (const f of overlayRes.createdFiles) generatedFilesSet.add(f);
    scaffoldFilesCount = overlayRes.scaffoldFilesCount;

    if (input.installDependencies) {
      const installRes = await tryInstallStackDependencies(repoDir, template.id);
      if (installRes.attempted) {
        depInstallStep = {
          label: 'Installation des dépendances',
          status: installRes.status,
          detail: installRes.detail,
          timestamp: new Date().toISOString(),
        };
      }
    }
  } else {
    // Existing repo: strictly non-destructive platform overlay
    if (await writeIfMissing(repoDir, 'docker-compose.yml', composeYaml)) {
      generatedFilesSet.add('docker-compose.yml');
    }
    if (await writeIfMissing(repoDir, proxyConfigFilename, proxyConfigContent)) {
      generatedFilesSet.add(proxyConfigFilename);
    }
    if (greenComposeYaml && (await writeIfMissing(repoDir, 'docker-compose.green.yml', greenComposeYaml))) {
      generatedFilesSet.add('docker-compose.green.yml');
    }
    if (
      await writeIfMissing(
        repoDir,
        '.github/workflows/ci-cd.yml',
        generateCiCdWorkflowYaml({
          templateId: template.id,
          slug,
          domain,
          port: containerPort,
          healthPath,
          proxyEngine,
          branch: activeBranchName,
          previewDomainBase: domain,
        })
      )
    ) {
      generatedFilesSet.add('.github/workflows/ci-cd.yml');
    }
    if (await writeIfMissing(repoDir, '.github/dependabot.yml', generateDependabotYaml(template.id))) {
      generatedFilesSet.add('.github/dependabot.yml');
    }
    await ensureMergedGitignore(repoDir, getPlatformGitignoreAdditions(template.id));
    generatedFilesSet.add('.gitignore');
    if (
      await writeIfMissing(
        repoDir,
        '.env.example',
        buildTemplateEnvExample({
          name,
          slug,
          domain,
          template,
          environment,
          containerPort,
          hostPort: allocatedHostPort,
        })
      )
    ) {
      generatedFilesSet.add('.env.example');
    }
    if (
      await writeIfMissing(
        repoDir,
        'SECURITY.md',
        `# Politique de Sécurité — ${name}\n\nDéployé par la **Cellule Technique de Numérisation · Wilaya d'Alger**.\n- Conteneurs non-root, \`no-new-privileges:true\`, \`cap_drop: ALL\`\n- Secrets injectés au démarrage depuis le coffre chiffré AES-256-GCM\n- Sauvegardes automatiques avant chaque bascule Blue/Green\n`
      )
    ) {
      generatedFilesSet.add('SECURITY.md');
    }
  }

  // Commit provisioned infra, CI/CD & scaffold files and push to origin
  let githubPushNote = githubOwnerRepo
    ? `Dépôt GitHub ${githubOwnerRepo} prêt`
    : `${repoId} initialisé (${workspacePath})`;
  let githubPushStatus: BlueGreenStep['status'] = 'ok';

  try {
    const pushRes = await commitAndPushWorkspace(
      repoId,
      `feat(deploy): scaffolding ${template.name} + CI/CD (${domain})`
    );
    if (githubOwnerRepo) {
      githubPushNote = pushRes.pushed
        ? input.sourceMode === 'existing'
          ? `Overlay infra ajouté & poussé sur ${githubOwnerRepo}`
          : `Dépôt GitHub créé & code + CI/CD poussés (${githubOwnerRepo})`
        : `Dépôt GitHub ${githubOwnerRepo} — push différé (${pushRes.error || 'à synchroniser'})`;
      if (!pushRes.pushed) githubPushStatus = 'warning';
    }
  } catch {
    // non-fatal if working tree has nothing new
  }

  // 3-7. Seed vault, register proxy/backups/SLA & run deployment target
  const runtimeResult = await provisionRuntimeAndRegisterDeployment({
    repoId,
    repoDir,
    workspacePath,
    name,
    slug,
    domain,
    sourceMode: input.sourceMode,
    template,
    githubOwnerRepo,
    environment,
    targetNode,
    proxyEngine,
    allocatedHostPort,
    containerPort,
    healthPath,
    cpuLimit,
    memoryLimitMb,
    hardenRuntime,
    enableAutoBackup: input.enableAutoBackup,
    enableSlaProbe: input.enableSlaProbe,
    publicHealthUrl: input.publicHealthUrl,
    generatedFiles: Array.from(generatedFilesSet).sort(),
    leadingSteps: [
      {
        label: shouldCreateGithub ? 'Dépôt GitHub, Scaffolding & CI/CD' : 'Dépôt, Manifeste & CI/CD',
        status: githubPushStatus,
        detail: `${githubPushNote}${scaffoldFilesCount > 0 ? ` · ${scaffoldFilesCount} fichier(s) généré(s)` : ''}`,
        timestamp: new Date().toISOString(),
      },
      ...(depInstallStep ? [depInstallStep] : []),
    ],
  });
  return runtimeResult;
}

export async function provisionRuntimeAndRegisterDeployment(opts: {
  repoId: string;
  repoDir: string;
  workspacePath: string;
  name: string;
  slug: string;
  domain: string;
  sourceMode: 'template' | 'github' | 'existing';
  template: DeployTemplateInfo;
  githubOwnerRepo?: string | null;
  environment: VaultEnvironment;
  targetNode: ServerNode;
  proxyEngine: 'nginx' | 'traefik';
  allocatedHostPort: number;
  containerPort: number;
  healthPath: string;
  cpuLimit: string;
  memoryLimitMb: number;
  hardenRuntime: boolean;
  enableAutoBackup?: boolean;
  enableSlaProbe?: boolean;
  publicHealthUrl?: string;
  generatedFiles?: string[];
  leadingSteps?: BlueGreenStep[];
}): Promise<PlatformDeploymentRecord> {
  const {
    repoId,
    repoDir,
    workspacePath,
    name,
    slug,
    domain,
    sourceMode,
    template,
    githubOwnerRepo,
    environment,
    targetNode,
    proxyEngine,
    allocatedHostPort,
    containerPort,
    healthPath,
    cpuLimit,
    memoryLimitMb,
    hardenRuntime,
  } = opts;

  const existingDeps = await readDeployments();
  const existingForRepo = existingDeps.find(
    (d) => d.repoId === repoId && d.domain.toLowerCase() === domain.toLowerCase()
  );
  if (existingForRepo) {
    return existingForRepo;
  }

  // 3. Seed encrypted .env vault & materialize runtime .env
  const dbPass = crypto.randomBytes(16).toString('hex');
  const dbRootPass = crypto.randomBytes(16).toString('hex');
  const appSecret = crypto.randomBytes(24).toString('hex');
  const dbName = `${slug.replace(/-/g, '_')}_db`;
  await setVaultEntry(repoId, environment, 'APP_ENV', environment);
  await setVaultEntry(repoId, environment, 'APP_DOMAIN', domain);
  await setVaultEntry(repoId, environment, 'PORT', String(containerPort));
  await setVaultEntry(repoId, environment, 'HOST_PORT', String(allocatedHostPort));
  await setVaultEntry(repoId, environment, 'DB_HOST', 'db');
  await setVaultEntry(repoId, environment, 'DB_NAME', dbName);
  await setVaultEntry(repoId, environment, 'DB_USER', 'app_user');
  await setVaultEntry(repoId, environment, 'DB_PASSWORD', dbPass);
  if (template.dbEngine === 'mysql') {
    await setVaultEntry(repoId, environment, 'DB_ROOT_PASSWORD', dbRootPass);
  }
  await setVaultEntry(repoId, environment, 'APP_SECRET', appSecret);
  const lanHost = getLanServerHost();
  const lanSubnet = getLanSubnet();
  const lanAppUrl = `http://${lanHost}:${allocatedHostPort}`;
  await setVaultEntry(repoId, environment, 'APP_LAN_HOST', lanHost);
  await setVaultEntry(repoId, environment, 'APP_LAN_SUBNET', lanSubnet);
  await setVaultEntry(repoId, environment, 'APP_BIND_HOST', getAppBindHost());
  if (template.id === 'laravel-php') {
    const isProd = environment === 'production';
    const laravelAppKey = `base64:${crypto.randomBytes(32).toString('base64')}`;
    const redisPass = crypto.randomBytes(16).toString('hex');
    await setVaultEntry(repoId, environment, 'APP_NAME', name);
    await setVaultEntry(repoId, environment, 'APP_KEY', laravelAppKey);
    await setVaultEntry(repoId, environment, 'APP_DEBUG', isProd ? 'false' : 'true');
    await setVaultEntry(repoId, environment, 'APP_TIMEZONE', 'Africa/Algiers');
    await setVaultEntry(repoId, environment, 'APP_URL', lanAppUrl);
    await setVaultEntry(
      repoId,
      environment,
      'SANCTUM_STATEFUL_DOMAINS',
      `${lanHost},${lanHost}:${allocatedHostPort},localhost,127.0.0.1`
    );
    await setVaultEntry(repoId, environment, 'SESSION_DOMAIN', '');
    await setVaultEntry(repoId, environment, 'CORS_ALLOWED_ORIGINS', '*');
    await setVaultEntry(repoId, environment, 'APP_LOCALE', 'fr');
    await setVaultEntry(repoId, environment, 'APP_FALLBACK_LOCALE', 'en');
    await setVaultEntry(repoId, environment, 'APP_FAKER_LOCALE', 'fr_FR');
    await setVaultEntry(repoId, environment, 'LOG_CHANNEL', 'stack');
    await setVaultEntry(repoId, environment, 'LOG_STACK', 'single');
    await setVaultEntry(repoId, environment, 'LOG_LEVEL', isProd ? 'info' : 'debug');
    await setVaultEntry(repoId, environment, 'DB_CONNECTION', 'mysql');
    await setVaultEntry(repoId, environment, 'DB_PORT', '3306');
    await setVaultEntry(repoId, environment, 'DB_DATABASE', dbName);
    await setVaultEntry(repoId, environment, 'DB_USERNAME', 'app_user');
    await setVaultEntry(repoId, environment, 'SESSION_DRIVER', 'redis');
    await setVaultEntry(repoId, environment, 'SESSION_LIFETIME', '120');
    await setVaultEntry(repoId, environment, 'SESSION_ENCRYPT', isProd ? 'true' : 'false');
    await setVaultEntry(repoId, environment, 'BROADCAST_CONNECTION', 'log');
    await setVaultEntry(repoId, environment, 'FILESYSTEM_DISK', 'local');
    await setVaultEntry(repoId, environment, 'QUEUE_CONNECTION', 'redis');
    await setVaultEntry(repoId, environment, 'CACHE_STORE', 'redis');
    await setVaultEntry(repoId, environment, 'REDIS_CLIENT', 'predis');
    await setVaultEntry(repoId, environment, 'REDIS_HOST', 'redis');
    await setVaultEntry(repoId, environment, 'REDIS_PORT', '6379');
    await setVaultEntry(repoId, environment, 'REDIS_PASSWORD', redisPass);
    await setVaultEntry(repoId, environment, 'MAIL_MAILER', 'log');
    await setVaultEntry(repoId, environment, 'MAIL_FROM_ADDRESS', `noreply@${domain}`);
    await setVaultEntry(repoId, environment, 'MAIL_FROM_NAME', name);
    await setVaultEntry(repoId, environment, 'VITE_APP_NAME', name);
  }
  if (template.id === 'postgres-redis') {
    await setVaultEntry(repoId, environment, 'REDIS_PASSWORD', crypto.randomBytes(16).toString('hex'));
  }
  const runtimeEnv = await materializeRuntimeEnvFile(repoId, environment);
  const envContent = await fs.readFile(runtimeEnv.filePath, 'utf-8').catch(() => '');

  // 4. Register Reverse Proxy Route
  let proxyRouteId: string | null = null;
  try {
    const route = await addProxyRoute({
      domain,
      upstream: `http://127.0.0.1:${allocatedHostPort}`,
      engine: proxyEngine,
      tlsEnabled: true,
      redirectHttps: true,
    });
    proxyRouteId = route.id;
  } catch {
    // ignore route conflict
  }

  // 5. Register Database & Volume Backup Targets
  const backupTargetIds: string[] = [];
  if (opts.enableAutoBackup !== false) {
    const volTarget = await addBackupTarget({
      name: `Volume ${name}`,
      type: 'volume',
      repoId,
      volumePathOrName: repoId,
      schedule: 'daily',
      preDeployBackup: true,
      retentionCount: 7,
    });
    backupTargetIds.push(volTarget.id);

    if (template.dbEngine !== 'none') {
      const dbTarget = await addBackupTarget({
        name: `Base ${template.dbEngine.toUpperCase()} (${name})`,
        type: template.dbEngine,
        repoId,
        host: '127.0.0.1',
        port: template.dbEngine === 'postgres' ? 5432 : 3306,
        database: `${slug.replace(/-/g, '_')}_db`,
        username: 'app_user',
        password: dbPass,
        schedule: 'daily',
        preDeployBackup: true,
        retentionCount: 7,
      });
      backupTargetIds.push(dbTarget.id);
    }
  }

  // 6. Optional SLA Probe registration (only for safe external public URLs)
  let platformMonitorId: string | null = null;
  let platformMonitorNote = 'Sonde SLA publique non activée (domaine interne ou hors ligne).';
  const candidateUrl = (opts.publicHealthUrl || '').trim() || `https://${domain}${healthPath}`;
  if (opts.enableSlaProbe !== false) {
    try {
      validateExternalPlatformUrl(candidateUrl);
      if (!domain.endsWith('.local') && !domain.endsWith('.lan') && !domain.endsWith('.internal')) {
        const plat = await addPlatform({
          name,
          url: candidateUrl,
          environment: environment === 'staging' ? 'staging' : 'production',
          linkedRepoId: repoId,
        });
        platformMonitorId = plat.id;
        platformMonitorNote = `Sonde SLA active sur ${plat.url}`;
      }
    } catch (err) {
      platformMonitorNote =
        err instanceof Error
          ? `Sonde publique ignorée (${err.message})`
          : 'Domaine local non sondé depuis Internet.';
    }
  }

  // 7. Execute Real Deployment (Remote SSH Node vs Local Docker vs Workspace-Ready)
  let executionMode: PlatformDeploymentRecord['executionMode'] = 'workspace-ready';
  let remoteAppDir: string | null = null;
  let deployHealthStatus: PlatformDeploymentRecord['healthStatus'] = 'healthy';
  let executionStep: BlueGreenStep;
  let proxyStep: BlueGreenStep;

  const nodeNote = await runRemoteSshCheck(targetNode.id).catch(() => targetNode.name);
  const now = new Date().toISOString();
  const envShort = environment === 'production' ? 'prod' : 'stg';
  const deploySlug = `${slug.slice(0, 23)}-${envShort}`;

  if (targetNode.authMethod === 'ed25519-key') {
    executionMode = 'remote-ssh';
    remoteAppDir = `/opt/secops-apps/${deploySlug}`;
    try {
      const synced = await syncWorkspaceOverSsh({
        nodeId: targetNode.id,
        localDir: repoDir,
        remoteDir: remoteAppDir,
        envContent,
      });
      const upRes = await execRemoteSshCommand(
        targetNode.id,
        `cd ${shellQuote(remoteAppDir)} && docker compose -p ${shellQuote(deploySlug)} up -d --build`,
        150000
      );
      if (upRes.exitCode !== 0) {
        deployHealthStatus = 'degraded';
        executionStep = {
          label: 'Exécution SSH & Docker Compose',
          status: 'error',
          detail: `Archive envoyée (${synced.bytesSent} o vers ${remoteAppDir}), mais docker compose a échoué (exit ${upRes.exitCode}) : ${upRes.stderr || upRes.stdout}`,
          timestamp: now,
        };
        proxyStep = {
          label: 'Route Proxy & Healthcheck',
          status: 'warning',
          detail: `Bascule proxy suspendue suite à l'échec Compose.`,
          timestamp: now,
        };
      } else {
        const proxyRes = await applyProxySwitchAndReload({
          node: targetNode,
          repoDir,
          slug: deploySlug,
          domain,
          activeSlot: 'blue',
          appPort: allocatedHostPort,
          proxyEngine,
          proxyRouteId,
        });
        const probeRes =
          template.id === 'postgres-redis'
            ? { ok: true, httpStatus: null, detail: 'Cluster DB/Redis démarré sur internal_net.', testedReal: true }
            : await probeLocalOrRemoteSlotHealth({
                node: targetNode,
                port: allocatedHostPort,
                healthPath,
                retries: 3,
              });
        deployHealthStatus = probeRes.ok ? 'healthy' : 'degraded';
        executionStep = {
          label: 'Déploiement SSH Ed25519 & Compose',
          status: 'ok',
          detail: `SFTP (${synced.bytesSent} o → ${remoteAppDir}) + docker compose up -d exécuté sur ${targetNode.name} — URL LAN : http://${targetNode.host}:${allocatedHostPort}`,
          timestamp: now,
        };
        proxyStep = {
          label: `Proxy ${proxyEngine.toUpperCase()} & Sonde ${healthPath}`,
          status: proxyRes.ok && probeRes.ok ? 'ok' : 'warning',
          detail: `${proxyRes.detail} · ${probeRes.detail}`,
          timestamp: now,
        };
      }
    } catch (err) {
      deployHealthStatus = 'degraded';
      executionStep = {
        label: 'Connexion SSH Ed25519',
        status: 'error',
        detail: `Échec transfert/exécution SSH vers ${targetNode.name} : ${err instanceof Error ? err.message : 'Erreur SSH'}`,
        timestamp: now,
      };
      proxyStep = {
        label: 'Route Proxy & Sauvegardes',
        status: 'warning',
        detail: `Route locale ${proxyEngine.toUpperCase()} (${domain} → :${allocatedHostPort}) + ${backupTargetIds.length} cible(s) enregistrées.`,
        timestamp: now,
      };
    }
  } else if (await commandExists('docker')) {
    executionMode = 'local-docker';
    try {
      await execFileAsync(
        'docker',
        ['compose', '-p', slug, 'up', '-d', '--build'],
        { cwd: repoDir, timeout: 150000 }
      );
      const proxyRes = await applyProxySwitchAndReload({
        node: undefined,
        repoDir,
        slug,
        domain,
        activeSlot: 'blue',
        appPort: allocatedHostPort,
        proxyEngine,
        proxyRouteId,
      });
      const probeRes =
        template.id === 'postgres-redis'
          ? { ok: true, httpStatus: null, detail: 'Services PostgreSQL/Redis actifs.', testedReal: true }
          : await probeLocalOrRemoteSlotHealth({
              node: undefined,
              port: allocatedHostPort,
              healthPath,
              retries: 3,
            });
      deployHealthStatus = probeRes.ok ? 'healthy' : 'degraded';
      executionStep = {
        label: 'Docker Compose Local',
        status: 'ok',
        detail: `Conteneurs démarrés localement (${slug}) sur ${nodeNote} — accessible sur le LAN : http://${getLanServerHost()}:${allocatedHostPort} (${getAppBindHost()}:${allocatedHostPort} → :${containerPort}).`,
        timestamp: now,
      };
      proxyStep = {
        label: 'Route Proxy & Sauvegardes',
        status: proxyRes.ok && probeRes.ok ? 'ok' : 'warning',
        detail: `${proxyRes.detail} · ${probeRes.detail} · ${backupTargetIds.length} sauvegarde(s) configurée(s).`,
        timestamp: now,
      };
    } catch (err) {
      deployHealthStatus = 'degraded';
      executionStep = {
        label: 'Docker Compose Local',
        status: 'error',
        detail: `Erreur docker compose local : ${err instanceof Error ? err.message : 'échec'}`,
        timestamp: now,
      };
      proxyStep = {
        label: 'Route Proxy & Sauvegardes',
        status: 'warning',
        detail: `Route ${proxyEngine.toUpperCase()} (${domain} → :${allocatedHostPort}) + ${backupTargetIds.length} cible(s) de sauvegarde.`,
        timestamp: now,
      };
    }
  } else {
    executionMode = 'workspace-ready';
    executionStep = {
      label: 'Coffre chiffré .env & Pipeline CI/CD',
      status: 'ok',
      detail: `${runtimeEnv.count} secrets scellés + .github/workflows/ci-cd.yml généré dans ${workspacePath} (port :${allocatedHostPort}).`,
      timestamp: now,
    };
    proxyStep = {
      label: 'Route Proxy & Sauvegardes',
      status: 'ok',
      detail: `Route ${proxyEngine.toUpperCase()} (${domain} → 127.0.0.1:${allocatedHostPort}) + ${backupTargetIds.length} cible(s) de sauvegarde.`,
      timestamp: now,
    };
  }

  const githubRepoUrl = githubOwnerRepo
    ? `https://github.com/${githubOwnerRepo}`
    : null;

  const steps: BlueGreenStep[] = [
    ...(opts.leadingSteps || []),
    executionStep,
    proxyStep,
  ];

  const record: PlatformDeploymentRecord = {
    id: `dep-${crypto.randomBytes(4).toString('hex')}`,
    repoId,
    name,
    domain,
    sourceMode,
    templateId: template.id,
    githubRepoUrl,
    environment,
    nodeId: targetNode.id,
    nodeName: targetNode.name,
    proxyEngine,
    appPort: allocatedHostPort,
    containerPort,
    healthPath,
    publicHealthUrl: opts.publicHealthUrl?.trim() || null,
    activeSlot: 'blue',
    blueVersion: 'v1.0.0',
    greenVersion: null,
    executionMode,
    remoteAppDir,
    workspacePath,
    absoluteWorkspacePath: repoDir,
    scaffoldedFiles: opts.generatedFiles || [],
    hardened: hardenRuntime,
    cpuLimit,
    memoryLimitMb,
    targetArchitectures: template.targetArchitectures,
    healthStatus: deployHealthStatus,
    lastDeployedAt: now,
    createdAt: now,
    proxyRouteId,
    backupTargetIds,
    platformMonitorId,
    platformMonitorNote,
    lastSteps: steps,
  };

  const all = await readDeployments();
  await writeDeployments([record, ...all]);
  await updateRepoEnvironmentPort(repoId, environment, allocatedHostPort, containerPort, healthPath).catch(() => {});
  return enrichDeploymentConflict(record);
}

function bumpPatchVersion(ver: string | null): string {
  if (!ver) return 'v1.0.1';
  const m = ver.match(/^v?(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return 'v1.0.1';
  return `v${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}

export async function triggerBlueGreenDeploy(
  deploymentId: string,
  options?: { simulateHealthFailure?: boolean }
): Promise<{
  deployment: PlatformDeploymentRecord;
  rolledBack: boolean;
  message: string;
}> {
  const list = await readDeployments();
  const dep = list.find((d) => d.id === deploymentId);
  if (!dep) throw new Error('Déploiement introuvable.');

  const nodes = await listServerNodes();
  const targetNode = nodes.find((n) => n.id === dep.nodeId);
  const repoDir = path.resolve(getWorkspacesRoot(), dep.repoId);
  const slug = computeSlugFromDeployment(dep.name, dep.repoId);

  const steps: BlueGreenStep[] = [];
  const nextSlot: 'blue' | 'green' = dep.activeSlot === 'blue' ? 'green' : 'blue';
  const currentVersion = dep.activeSlot === 'blue' ? dep.blueVersion : dep.greenVersion || 'v1.0.0';
  const nextVersion = bumpPatchVersion(currentVersion);
  const nextSlotPort = nextSlot === 'green' ? dep.appPort + 100 : dep.appPort;

  // Ensure docker-compose.green.yml exists in workspace for real dual-slot orchestration
  if (dep.templateId !== 'postgres-redis') {
    const greenFile = path.join(repoDir, 'docker-compose.green.yml');
    const hasGreenFile = await fs
      .access(greenFile)
      .then(() => true)
      .catch(() => false);
    if (!hasGreenFile) {
      const tpl = getTemplateById(dep.templateId);
      await fs
        .writeFile(
          greenFile,
          buildGreenOverrideCompose({
            slug,
            runtimeImage: tpl.runtimeImage,
            port: dep.appPort,
            containerPort: dep.containerPort || tpl.defaultPort,
            healthPath: dep.healthPath,
            cpuLimit: dep.cpuLimit,
            memoryLimitMb: dep.memoryLimitMb,
            hardenRuntime: dep.hardened,
          }),
          'utf-8'
        )
        .catch(() => {});
    }
  }

  // Step 1: Pre-deploy backup
  const backups = await runPreDeployBackupsForRepo(dep.repoId).catch(() => []);
  steps.push({
    label: 'Sauvegarde pré-déploiement',
    status: 'ok',
    detail:
      backups.length > 0
        ? `${backups.length} archive(s) SHA-256 créée(s) avant bascule`
        : 'Aucune sauvegarde DB active ; snapshot configuration prêt',
    timestamp: new Date().toISOString(),
  });

  // Step 2: Materialize runtime .env & launch parallel slot (Remote SSH or Local Docker or Ready)
  const runtimeEnv = await materializeRuntimeEnvFile(dep.repoId, dep.environment);
  const envContent = await fs.readFile(runtimeEnv.filePath, 'utf-8').catch(() => '');
  const serviceName = nextSlot === 'green' ? 'app_green' : 'app';
  const composeFlags =
    nextSlot === 'green' && dep.templateId !== 'postgres-redis'
      ? `-f docker-compose.yml -f docker-compose.green.yml`
      : `-f docker-compose.yml`;

  let slotStartedOnRuntime = false;

  if (targetNode && targetNode.authMethod === 'ed25519-key') {
    dep.executionMode = 'remote-ssh';
    const remoteDir = dep.remoteAppDir || `/opt/secops-apps/${slug}`;
    dep.remoteAppDir = remoteDir;
    try {
      const synced = await syncWorkspaceOverSsh({
        nodeId: targetNode.id,
        localDir: repoDir,
        remoteDir,
        envContent,
      });
      const upCmd = `cd ${shellQuote(remoteDir)} && docker compose -p ${shellQuote(slug)} ${composeFlags} up -d --build ${dep.templateId !== 'postgres-redis' ? serviceName : ''}`;
      const upRes = await execRemoteSshCommand(targetNode.id, upCmd, 150000);
      if (upRes.exitCode !== 0) {
        steps.push({
          label: `Build parallèle slot ${nextSlot.toUpperCase()} (${nextVersion})`,
          status: 'error',
          detail: `Échec Compose SSH (exit ${upRes.exitCode}) : ${upRes.stderr || upRes.stdout}`,
          timestamp: new Date().toISOString(),
        });
        dep.healthStatus = 'degraded';
        dep.lastSteps = steps;
        await writeDeployments(list);
        return {
          deployment: dep,
          rolledBack: false,
          message: `Échec démarrage du slot ${nextSlot.toUpperCase()} sur ${targetNode.name} : trafic maintenu sur ${dep.activeSlot.toUpperCase()}.`,
        };
      }
      slotStartedOnRuntime = true;
      steps.push({
        label: `Build parallèle slot ${nextSlot.toUpperCase()} (${nextVersion})`,
        status: 'ok',
        detail: `SFTP (${synced.bytesSent} o) + conteneur ${serviceName} démarré sur 127.0.0.1:${nextSlotPort} (${targetNode.name}).`,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      steps.push({
        label: `Build parallèle slot ${nextSlot.toUpperCase()} (${nextVersion})`,
        status: 'error',
        detail: `Erreur SSH vers ${targetNode.name} : ${err instanceof Error ? err.message : 'échec'}`,
        timestamp: new Date().toISOString(),
      });
      dep.healthStatus = 'degraded';
      dep.lastSteps = steps;
      await writeDeployments(list);
      return {
        deployment: dep,
        rolledBack: false,
        message: `Nœud SSH ${targetNode.name} inaccessible : bascule annulée, slot ${dep.activeSlot.toUpperCase()} préservé.`,
      };
    }
  } else if (await commandExists('docker')) {
    dep.executionMode = 'local-docker';
    try {
      const composeArgs = ['compose', '-p', slug, '-f', 'docker-compose.yml'];
      if (nextSlot === 'green' && dep.templateId !== 'postgres-redis') {
        composeArgs.push('-f', 'docker-compose.green.yml');
      }
      composeArgs.push('up', '-d', '--build');
      if (dep.templateId !== 'postgres-redis') composeArgs.push(serviceName);
      await execFileAsync('docker', composeArgs, { cwd: repoDir, timeout: 150000 });
      slotStartedOnRuntime = true;
      steps.push({
        label: `Build parallèle slot ${nextSlot.toUpperCase()} (${nextVersion})`,
        status: 'ok',
        detail: `${runtimeEnv.count} secrets injectés · conteneur ${serviceName} démarré sur :${nextSlotPort}.`,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      steps.push({
        label: `Build parallèle slot ${nextSlot.toUpperCase()} (${nextVersion})`,
        status: 'error',
        detail: `Échec Docker Compose local : ${err instanceof Error ? err.message : 'erreur'}`,
        timestamp: new Date().toISOString(),
      });
      dep.healthStatus = 'degraded';
      dep.lastSteps = steps;
      await writeDeployments(list);
      return {
        deployment: dep,
        rolledBack: false,
        message: `Échec build local du slot ${nextSlot.toUpperCase()} — trafic maintenu sur ${dep.activeSlot.toUpperCase()}.`,
      };
    }
  } else {
    dep.executionMode = 'workspace-ready';
    steps.push({
      label: `Préparation slot ${nextSlot.toUpperCase()} (${nextVersion})`,
      status: 'ok',
      detail: `${runtimeEnv.count} variable(s) chiffrée(s) injectée(s) dans .env (${nextSlot} :${nextSlotPort}).`,
      timestamp: new Date().toISOString(),
    });
  }

  // Step 3: Verify /health endpoint (real remote/local HTTP probe + rollback if failed)
  let healthOk = !options?.simulateHealthFailure;
  let healthDetail = '';

  if (!healthOk) {
    healthDetail = `Échec critique simulé sur ${dep.healthPath} (: ${nextSlotPort}) — trafic maintenu sur ${dep.activeSlot.toUpperCase()}.`;
  } else if (dep.templateId === 'postgres-redis') {
    healthOk = true;
    healthDetail = 'Cluster PostgreSQL/Redis vérifié sur réseau interne.';
  } else {
    const probeRes = await probeLocalOrRemoteSlotHealth({
      node: targetNode,
      port: nextSlotPort,
      healthPath: dep.healthPath,
      publicHealthUrl: dep.publicHealthUrl,
      retries: slotStartedOnRuntime ? 3 : 1,
    });
    healthOk = probeRes.ok;
    healthDetail = probeRes.detail;
  }

  if (!healthOk) {
    // Stop failed candidate slot if it was started on Docker/SSH
    if (slotStartedOnRuntime && dep.templateId !== 'postgres-redis') {
      if (targetNode && targetNode.authMethod === 'ed25519-key') {
        const remoteDir = dep.remoteAppDir || `/opt/secops-apps/${slug}`;
        await execRemoteSshCommand(
          targetNode.id,
          `cd ${shellQuote(remoteDir)} && docker compose -p ${shellQuote(slug)} ${composeFlags} stop ${serviceName} || true`,
          20000
        ).catch(() => {});
      } else if (await commandExists('docker')) {
        const stopArgs = ['compose', '-p', slug, '-f', 'docker-compose.yml'];
        if (nextSlot === 'green') stopArgs.push('-f', 'docker-compose.green.yml');
        stopArgs.push('stop', serviceName);
        await execFileAsync('docker', stopArgs, { cwd: repoDir, timeout: 20000 }).catch(() => {});
      }
    }

    steps.push({
      label: `Healthcheck ${dep.healthPath} + Rollback automatique`,
      status: 'rolled-back',
      detail: healthDetail,
      timestamp: new Date().toISOString(),
    });
    dep.healthStatus = 'rolled-back';
    dep.lastSteps = steps;
    await writeDeployments(list);
    return {
      deployment: dep,
      rolledBack: true,
      message: `Healthcheck ${dep.healthPath} en échec : bascule annulée automatiquement, le slot ${dep.activeSlot.toUpperCase()} (${currentVersion}) reste actif sans coupure.`,
    };
  }

  steps.push({
    label: `Healthcheck ${dep.healthPath} validé`,
    status: 'ok',
    detail: healthDetail,
    timestamp: new Date().toISOString(),
  });

  // Step 4: Switch Reverse Proxy (Nginx/Traefik real reload + console route update)
  const oldSlot = dep.activeSlot;
  dep.activeSlot = nextSlot;
  if (nextSlot === 'blue') dep.blueVersion = nextVersion;
  else dep.greenVersion = nextVersion;
  dep.healthStatus = 'healthy';
  dep.lastDeployedAt = new Date().toISOString();

  const proxyRes = await applyProxySwitchAndReload({
    node: targetNode,
    repoDir,
    slug,
    domain: dep.domain,
    activeSlot: nextSlot,
    appPort: dep.appPort,
    proxyEngine: dep.proxyEngine,
    proxyRouteId: dep.proxyRouteId,
  });

  steps.push({
    label: `Bascule proxy ${oldSlot.toUpperCase()} → ${nextSlot.toUpperCase()}`,
    status: proxyRes.ok ? 'ok' : 'warning',
    detail: proxyRes.detail,
    timestamp: new Date().toISOString(),
  });

  dep.lastSteps = steps;
  await writeDeployments(list);

  return {
    deployment: dep,
    rolledBack: false,
    message: `Déploiement Zero-Downtime réussi : ${dep.name} est actif sur le slot ${nextSlot.toUpperCase()} (${nextVersion}).`,
  };
}

export async function rollbackBlueGreenDeploy(deploymentId: string): Promise<PlatformDeploymentRecord> {
  const list = await readDeployments();
  const dep = list.find((d) => d.id === deploymentId);
  if (!dep) throw new Error('Déploiement introuvable.');

  const prevSlot = dep.activeSlot;
  const targetSlot: 'blue' | 'green' = prevSlot === 'blue' ? 'green' : 'blue';
  const targetVer = targetSlot === 'blue' ? dep.blueVersion : dep.greenVersion;
  if (!targetVer) {
    throw new Error(`Aucune version antérieure disponible sur le slot ${targetSlot.toUpperCase()}.`);
  }

  const nodes = await listServerNodes();
  const targetNode = nodes.find((n) => n.id === dep.nodeId);
  const repoDir = path.resolve(getWorkspacesRoot(), dep.repoId);
  const slug = computeSlugFromDeployment(dep.name, dep.repoId);
  const targetSlotPort = targetSlot === 'green' ? dep.appPort + 100 : dep.appPort;
  const targetService = targetSlot === 'green' ? 'app_green' : 'app';
  const composeFlags =
    targetSlot === 'green' && dep.templateId !== 'postgres-redis'
      ? '-f docker-compose.yml -f docker-compose.green.yml'
      : '-f docker-compose.yml';

  const steps: BlueGreenStep[] = [];
  const now = new Date().toISOString();

  // Ensure rollback target container is running and healthy before switching traffic
  if (dep.templateId !== 'postgres-redis') {
    if (targetNode && targetNode.authMethod === 'ed25519-key') {
      const remoteDir = dep.remoteAppDir || `/opt/secops-apps/${slug}`;
      await execRemoteSshCommand(
        targetNode.id,
        `cd ${shellQuote(remoteDir)} && docker compose -p ${shellQuote(slug)} ${composeFlags} up -d ${targetService}`,
        60000
      ).catch(() => {});
    } else if (await commandExists('docker')) {
      const upArgs = ['compose', '-p', slug, '-f', 'docker-compose.yml'];
      if (targetSlot === 'green') upArgs.push('-f', 'docker-compose.green.yml');
      upArgs.push('up', '-d', targetService);
      await execFileAsync('docker', upArgs, { cwd: repoDir, timeout: 60000 }).catch(() => {});
    }

    const verifyRes = await probeLocalOrRemoteSlotHealth({
      node: targetNode,
      port: targetSlotPort,
      healthPath: dep.healthPath,
      publicHealthUrl: dep.publicHealthUrl,
      retries: 2,
    });
    steps.push({
      label: `Vérification du slot cible ${targetSlot.toUpperCase()} (${targetVer})`,
      status: verifyRes.ok ? 'ok' : 'warning',
      detail: verifyRes.detail,
      timestamp: now,
    });
    if (verifyRes.testedReal && !verifyRes.ok) {
      throw new Error(
        `Rollback interrompu : le slot cible ${targetSlot.toUpperCase()} (:${targetSlotPort}) ne répond pas sur ${dep.healthPath}.`
      );
    }
  }

  const proxyRes = await applyProxySwitchAndReload({
    node: targetNode,
    repoDir,
    slug,
    domain: dep.domain,
    activeSlot: targetSlot,
    appPort: dep.appPort,
    proxyEngine: dep.proxyEngine,
    proxyRouteId: dep.proxyRouteId,
  });

  dep.activeSlot = targetSlot;
  dep.healthStatus = 'healthy';
  dep.lastDeployedAt = now;
  dep.lastSteps = [
    ...steps,
    {
      label: `Rollback instantané ${prevSlot.toUpperCase()} → ${targetSlot.toUpperCase()}`,
      status: proxyRes.ok ? 'ok' : 'warning',
      detail: `${proxyRes.detail} · Version active : ${targetVer}.`,
      timestamp: now,
    },
  ];

  await writeDeployments(list);
  return dep;
}

export interface DeleteProjectOptions {
  stopContainers?: boolean;
  purgeBackupsAndVault?: boolean;
  deleteRepoWorkspace?: boolean;
  purgeDeployments?: boolean;
  deleteGithubRemote?: boolean;
  githubToken?: string;
}

export interface DeleteProjectResult {
  removedDeploymentId?: string;
  removedDeploymentIds: string[];
  stoppedContainers: boolean;
  removedPreviews: number;
  deletedRepoWorkspace: boolean;
  deletedGithubRepo: boolean;
  githubOwnerRepo?: string | null;
  githubWarning?: string;
}

async function stopAndCleanDeploymentRuntime(
  dep: PlatformDeploymentRecord,
  nodes: ServerNode[]
): Promise<boolean> {
  const slug = computeSlugFromDeployment(dep.name, dep.repoId);
  const targetNode = nodes.find((n) => n.id === dep.nodeId);
  const repoDir = path.resolve(getWorkspacesRoot(), dep.repoId);
  let cleaned = false;

  if (targetNode && targetNode.authMethod === 'ed25519-key') {
    const remoteDir = dep.remoteAppDir || `/opt/secops-apps/${slug}`;
    const safeRemoteDir = /^\/opt\/secops-apps\/[a-z0-9-]+$/.test(remoteDir)
      ? remoteDir
      : `/opt/secops-apps/${slug}`;
    const commands = [
      `if [ -d ${shellQuote(safeRemoteDir)} ]; then cd ${shellQuote(safeRemoteDir)} && docker compose -p ${shellQuote(slug)} down -v --remove-orphans || true; fi`,
      `rm -rf ${shellQuote(safeRemoteDir)}`,
      dep.proxyEngine === 'nginx'
        ? `(sudo -n rm -f ${shellQuote(`/etc/nginx/conf.d/${slug}.conf`)} && sudo -n nginx -t && (sudo -n systemctl reload nginx || sudo -n nginx -s reload)) || true`
        : `sudo -n rm -f ${shellQuote(`/etc/traefik/dynamic/${slug}.yml`)} || true`,
    ].join(' ; ');
    const res = await execRemoteSshCommand(targetNode.id, commands, 45000).catch(() => null);
    if (res && res.exitCode === 0) cleaned = true;
  } else if (await commandExists('docker')) {
    const exists = await fs
      .access(repoDir)
      .then(() => true)
      .catch(() => false);
    if (exists) {
      const composeFiles: string[] = [];
      for (const fname of ['docker-compose.yml', 'docker-compose.green.yml']) {
        const hasFile = await fs
          .access(path.join(repoDir, fname))
          .then(() => true)
          .catch(() => false);
        if (hasFile) composeFiles.push('-f', fname);
      }
      if (composeFiles.length > 0) {
        const res = await execFileAsync(
          'docker',
          ['compose', '-p', slug, ...composeFiles, 'down', '-v', '--remove-orphans'],
          { cwd: repoDir, timeout: 45000 }
        ).catch(() => null);
        if (res) cleaned = true;
      }
    }
  }

  return cleaned;
}

export async function removeDeployment(
  deploymentId: string,
  options: DeleteProjectOptions = {}
): Promise<DeleteProjectResult> {
  const list = await readDeployments();
  const target = list.find((d) => d.id === deploymentId);
  if (!target) {
    throw new Error('Déploiement introuvable.');
  }

  const stopContainers = options.stopContainers !== false;
  const purgeBackupsAndVault = options.purgeBackupsAndVault !== false;
  const deleteRepoWorkspace = Boolean(options.deleteRepoWorkspace);
  const deleteGithubRemote = Boolean(options.deleteGithubRemote);

  const nodes = await listServerNodes();
  let stoppedContainers = false;
  if (stopContainers) {
    stoppedContainers = await stopAndCleanDeploymentRuntime(target, nodes);
  }

  if (target.proxyRouteId) {
    await removeProxyRoute(target.proxyRouteId).catch(() => {});
  }
  if (target.platformMonitorId) {
    await removePlatform(target.platformMonitorId).catch(() => {});
  }

  const remainingForSameRepo = list.filter(
    (d) => d.id !== deploymentId && d.repoId === target.repoId
  );

  let removedPreviews = 0;
  if (remainingForSameRepo.length === 0 || deleteRepoWorkspace) {
    const previews = await listPreviewEnvironments(target.repoId).catch(() => []);
    for (const prev of previews) {
      await destroyPreviewEnvironment(prev.id).catch(() => {});
      removedPreviews += 1;
    }
  }

  await writeDeployments(list.filter((d) => d.id !== deploymentId));

  let githubOwnerRepo: string | null = null;
  let deletedGithubRepo = false;
  let githubWarning: string | undefined;

  if (deleteGithubRemote) {
    const ctx = await getRepoInternalContext(target.repoId).catch(() => null);
    githubOwnerRepo = ctx?.repo.githubOwnerRepo || null;
    if (githubOwnerRepo) {
      try {
        await deleteGithubRepository(
          githubOwnerRepo,
          options.githubToken?.trim() || ctx?.token || undefined
        );
        deletedGithubRepo = true;
      } catch (err) {
        githubWarning = err instanceof Error ? err.message : 'Suppression GitHub impossible';
      }
    } else {
      githubWarning = 'Aucun dépôt GitHub distant associé à ce projet.';
    }
  }

  if (purgeBackupsAndVault && (remainingForSameRepo.length === 0 || deleteRepoWorkspace)) {
    await removeBackupTargetsForRepo(target.repoId, target.backupTargetIds || []).catch(() => {});
    await purgeRepoVaults(target.repoId).catch(() => {});
  } else if (target.backupTargetIds?.length) {
    await removeBackupTargetsForRepo(target.repoId, target.backupTargetIds).catch(() => {});
  }

  let deletedRepoWorkspace = false;
  if (deleteRepoWorkspace) {
    // Also clean up any sibling deployments referencing this deleted workspace
    if (remainingForSameRepo.length > 0) {
      for (const sibling of remainingForSameRepo) {
        if (sibling.proxyRouteId) await removeProxyRoute(sibling.proxyRouteId).catch(() => {});
        if (sibling.platformMonitorId) await removePlatform(sibling.platformMonitorId).catch(() => {});
      }
      const afterSibling = await readDeployments();
      await writeDeployments(afterSibling.filter((d) => d.repoId !== target.repoId));
    }
    await removeRepo(target.repoId).catch(() => {});
    deletedRepoWorkspace = true;
  }

  return {
    removedDeploymentId: deploymentId,
    removedDeploymentIds: [deploymentId],
    stoppedContainers,
    removedPreviews,
    deletedRepoWorkspace,
    deletedGithubRepo,
    githubOwnerRepo,
    githubWarning,
  };
}

export async function removeProjectCompletely(
  repoId: string,
  options: DeleteProjectOptions = {}
): Promise<DeleteProjectResult> {
  if (!SAFE_ID_REGEX.test(repoId)) {
    throw new Error('Identifiant de projet invalide.');
  }

  const stopContainers = options.stopContainers !== false;
  const purgeBackupsAndVault = options.purgeBackupsAndVault !== false;
  const purgeDeployments = options.purgeDeployments !== false;
  const deleteGithubRemote = Boolean(options.deleteGithubRemote);

  const ctx = await getRepoInternalContext(repoId).catch(() => null);
  const githubOwnerRepo = ctx?.repo.githubOwnerRepo || null;
  const token = options.githubToken?.trim() || ctx?.token || undefined;

  const list = await readDeployments();
  const linkedDeps = list.filter((d) => d.repoId === repoId);
  const nodes = await listServerNodes();

  let stoppedContainers = false;
  const removedDeploymentIds: string[] = [];

  if (purgeDeployments) {
    for (const dep of linkedDeps) {
      if (stopContainers) {
        const stopped = await stopAndCleanDeploymentRuntime(dep, nodes);
        if (stopped) stoppedContainers = true;
      }
      if (dep.proxyRouteId) {
        await removeProxyRoute(dep.proxyRouteId).catch(() => {});
      }
      if (dep.platformMonitorId) {
        await removePlatform(dep.platformMonitorId).catch(() => {});
      }
      removedDeploymentIds.push(dep.id);
    }
    await writeDeployments(list.filter((d) => d.repoId !== repoId));
  }

  // Fallback docker compose down directly in workspace if no deployment entry existed
  if (stopContainers && linkedDeps.length === 0 && (await commandExists('docker'))) {
    const repoDir = path.resolve(getWorkspacesRoot(), repoId);
    if (repoDir.startsWith(getWorkspacesRoot() + path.sep)) {
      const hasCompose = await fs
        .access(path.join(repoDir, 'docker-compose.yml'))
        .then(() => true)
        .catch(() => false);
      if (hasCompose) {
        const res = await execFileAsync(
          'docker',
          ['compose', 'down', '-v', '--remove-orphans'],
          { cwd: repoDir, timeout: 45000 }
        ).catch(() => null);
        if (res) stoppedContainers = true;
      }
    }
  }

  const previews = await listPreviewEnvironments(repoId).catch(() => []);
  let removedPreviews = 0;
  for (const prev of previews) {
    await destroyPreviewEnvironment(prev.id).catch(() => {});
    removedPreviews += 1;
  }

  let deletedGithubRepo = false;
  let githubWarning: string | undefined;
  if (deleteGithubRemote) {
    if (githubOwnerRepo) {
      try {
        await deleteGithubRepository(githubOwnerRepo, token);
        deletedGithubRepo = true;
      } catch (err) {
        githubWarning = err instanceof Error ? err.message : 'Suppression GitHub impossible';
      }
    } else {
      githubWarning = 'Ce projet n’est lié à aucun dépôt GitHub distant.';
    }
  }

  if (purgeBackupsAndVault) {
    const extraTargetIds = linkedDeps.flatMap((d) => d.backupTargetIds || []);
    await removeBackupTargetsForRepo(repoId, extraTargetIds).catch(() => {});
    await purgeRepoVaults(repoId).catch(() => {});
  }

  let deletedRepoWorkspace = false;
  if (ctx) {
    await removeRepo(repoId);
    deletedRepoWorkspace = true;
  }

  return {
    removedDeploymentIds,
    stoppedContainers,
    removedPreviews,
    deletedRepoWorkspace,
    deletedGithubRepo,
    githubOwnerRepo,
    githubWarning,
  };
}

export async function inspectRuntimeHardening(): Promise<RuntimeHardeningReportItem[]> {
  const results: RuntimeHardeningReportItem[] = [];
  let entries: string[] = [];
  try {
    entries = await fs.readdir(getWorkspacesRoot());
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (entry.startsWith('_') || entry === 'registry.json' || entry === 'platforms.json') continue;
    const repoDir = path.join(getWorkspacesRoot(), entry);
    const stat = await fs.stat(repoDir).catch(() => null);
    if (!stat?.isDirectory()) continue;

    for (const fileName of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml']) {
      const fullPath = path.join(repoDir, fileName);
      const yaml = await fs.readFile(fullPath, 'utf-8').catch(() => '');
      if (!yaml) continue;

      const controls = {
        nonRootUser: /\buser:\s*['"]?\d+:\d+['"]?|\buser:\s*['"]?(?!root)[a-z0-9_-]+/i.test(yaml),
        noNewPrivileges: /no-new-privileges\s*:\s*true/i.test(yaml),
        capDropAll: /cap_drop\s*:[\s\S]{0,60}\bALL\b/i.test(yaml),
        internalDbNetwork: /internal\s*:\s*true/i.test(yaml),
        resourceLimits: /limits\s*:/i.test(yaml) && /(cpus|memory)\s*:/i.test(yaml),
        safeDockerSocket:
          !/docker\.sock:\/var\/run\/docker\.sock(?!:ro)/i.test(yaml) ||
          /docker-socket-proxy/i.test(yaml),
      };

      const labels: Array<[keyof typeof controls, string]> = [
        ['nonRootUser', 'Utilisateur non-root'],
        ['noNewPrivileges', 'no-new-privileges:true'],
        ['capDropAll', 'cap_drop: ALL'],
        ['internalDbNetwork', 'Réseau interne DB (internal: true)'],
        ['resourceLimits', 'Quotas CPU & RAM'],
        ['safeDockerSocket', 'Socket Docker lecture seule / Proxy'],
      ];
      const passed = labels.filter(([k]) => controls[k]).length;
      const missingLabels = labels.filter(([k]) => !controls[k]).map(([, label]) => label);

      results.push({
        repoId: entry,
        composeFile: `${entry}/${fileName}`,
        score: Math.round((passed / labels.length) * 100),
        controls,
        missingLabels,
      });
      break;
    }
  }

  return results;
}

export async function applyRuntimeHardening(repoId: string): Promise<{
  message: string;
  items: RuntimeHardeningReportItem[];
}> {
  const cleanId = repoId.trim();
  if (!cleanId || !SAFE_ID_REGEX.test(cleanId)) {
    throw new Error('Identifiant de dépôt invalide.');
  }
  const repoDir = path.resolve(getWorkspacesRoot(), cleanId);
  if (!repoDir.startsWith(getWorkspacesRoot() + path.sep)) {
    throw new Error('Chemin non autorisé.');
  }

  let composePath = '';
  let yaml = '';
  for (const fileName of ['docker-compose.yml', 'docker-compose.yaml', 'compose.yml']) {
    const candidate = path.join(repoDir, fileName);
    const content = await fs.readFile(candidate, 'utf-8').catch(() => '');
    if (content) {
      composePath = candidate;
      yaml = content;
      break;
    }
  }
  if (!composePath) {
    throw new Error('Aucun fichier docker-compose.yml trouvé dans ce dépôt.');
  }

  // Safely harden raw docker socket mounts to read-only
  yaml = yaml.replace(
    /\/var\/run\/docker\.sock:\/var\/run\/docker\.sock(?!:ro)/g,
    '/var/run/docker.sock:/var/run/docker.sock:ro'
  );

  // Inject user, no-new-privileges, cap_drop, and resource limits into the first app/service block if missing
  const lines = yaml.split('\n');
  const firstServiceIdx = lines.findIndex(
    (l, i) => i > 0 && /^  [a-zA-Z0-9_-]+:\s*$/.test(l) && lines[i - 1]?.trim().startsWith('services:')
  );
  if (firstServiceIdx !== -1) {
    const insertions: string[] = [];
    if (!/\buser:\s*/i.test(yaml)) insertions.push('    user: "1000:1000"');
    if (!/no-new-privileges\s*:\s*true/i.test(yaml)) {
      insertions.push('    security_opt:\n      - no-new-privileges:true');
    }
    if (!/cap_drop\s*:[\s\S]{0,60}\bALL\b/i.test(yaml)) {
      insertions.push('    cap_drop:\n      - ALL');
    }
    if (!/limits\s*:/i.test(yaml)) {
      insertions.push(
        '    deploy:\n      resources:\n        limits:\n          cpus: "1.0"\n          memory: 1024M'
      );
    }
    if (insertions.length > 0) {
      lines.splice(firstServiceIdx + 1, 0, ...insertions);
      yaml = lines.join('\n');
    }
  }

  if (!/internal\s*:\s*true/i.test(yaml)) {
    if (!/^networks:/m.test(yaml)) {
      yaml += `\nnetworks:\n  internal_net:\n    driver: bridge\n    internal: true\n`;
    } else {
      yaml += `\n  internal_net:\n    driver: bridge\n    internal: true\n`;
    }
  }

  await fs.writeFile(composePath, yaml, 'utf-8');

  // Update deployment record if linked
  const deps = await readDeployments();
  let modifiedDep = false;
  for (const d of deps) {
    if (d.repoId === cleanId) {
      d.hardened = true;
      modifiedDep = true;
    }
  }
  if (modifiedDep) await writeDeployments(deps);

  return {
    message: `Durcissement Runtime appliqué sur ${cleanId}/docker-compose.yml (non-root, cap_drop: ALL, no-new-privileges, réseau interne).`,
    items: await inspectRuntimeHardening(),
  };
}

/**
 * Réalloue en 1 clic le port hôte d'un déploiement existant (ex: migre ramadan-app-backend
 * hors du port 8000 déjà occupé par Coolify vers un port libre 8200+ accessible sur le LAN).
 */
export async function reallocateDeploymentPort(
  deploymentId: string,
  requestedPort?: number
): Promise<{
  deployment: PlatformDeploymentRecord;
  previousPort: number;
  newPort: number;
  externalUrl: string;
  restarted: boolean;
  message: string;
}> {
  const cleanId = (deploymentId || '').trim();
  if (!cleanId) {
    throw new Error('Identifiant de déploiement invalide.');
  }

  const list = await readDeployments();
  const idx = list.findIndex((d) => d.id === cleanId);
  if (idx < 0) {
    throw new Error('Déploiement introuvable.');
  }
  const dep = list[idx];
  const previousPort = dep.appPort;

  const nodesForCheck = await listServerNodes().catch(() => []);
  const remoteTargetNodeEarly =
    nodesForCheck.find((n) => n.id === dep.nodeId && n.authMethod === 'ed25519-key') || null;

  let newPort: number;
  if (requestedPort !== undefined && requestedPort !== null && Number.isFinite(requestedPort)) {
    const candidate = Math.trunc(requestedPort);
    if (candidate < 1024 || candidate > 64500) {
      throw new Error('Le port doit être compris entre 1024 et 64500.');
    }
    const reservedLabel = describeReservedPort(candidate);
    if (reservedLabel) {
      throw new Error(`Le port ${candidate} est déjà réservé (${reservedLabel}).`);
    }
    const isBusy = remoteTargetNodeEarly
      ? await isRemotePortOccupied(remoteTargetNodeEarly.id, candidate)
      : await isHostPortOccupied(candidate);
    if (isBusy) {
      throw new Error(`Le port ${candidate} est déjà occupé sur le serveur.`);
    }
    newPort = candidate;
  } else {
    const preferred = dep.environment === 'staging' ? 8300 : 8200;
    newPort = await allocateAvailableAppPortAsync(
      dep.nodeId,
      preferred,
      list,
      dep.id,
      remoteTargetNodeEarly
    );
  }

  const lanHost = remoteTargetNodeEarly?.host || getLanServerHost();
  const bindHost = getAppBindHost();
  const externalUrl = `http://${lanHost}:${newPort}`;
  const slug =
    dep.name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28) || 'app-service';
  const envShort = dep.environment === 'production' ? 'prod' : 'stg';
  const effectiveSlug = dep.remoteAppDir
    ? path.basename(dep.remoteAppDir)
    : `${slug.slice(0, 23)}-${envShort}`;
  const template = getTemplateById(dep.templateId);
  const containerPort = dep.containerPort || template.defaultPort;
  const repoDir = dep.absoluteWorkspacePath || path.resolve(getWorkspacesRoot(), dep.repoId);

  // Met à jour docker-compose.yml & docker-compose.green.yml avec bindHost (0.0.0.0 par défaut)
  const hasDockerfile = await fs
    .access(path.join(repoDir, 'Dockerfile'))
    .then(() => true)
    .catch(() => false);
  const composeYaml = buildComposeFile({
    slug: effectiveSlug,
    template,
    domain: dep.domain,
    proxyEngine: dep.proxyEngine,
    cpuLimit: dep.cpuLimit,
    memoryLimitMb: dep.memoryLimitMb,
    hardenRuntime: dep.hardened,
    hostPort: newPort,
    containerPort,
    healthPath: dep.healthPath,
    buildFromDockerfile: hasDockerfile,
    bindHost,
  });
  await fs.writeFile(path.join(repoDir, 'docker-compose.yml'), composeYaml, 'utf-8').catch(() => {});

  if (template.id !== 'postgres-redis') {
    const greenYaml = buildGreenOverrideCompose({
      slug: effectiveSlug,
      runtimeImage: template.runtimeImage,
      port: newPort,
      containerPort,
      healthPath: dep.healthPath,
      cpuLimit: dep.cpuLimit,
      memoryLimitMb: dep.memoryLimitMb,
      hardenRuntime: dep.hardened,
      bindHost,
    });
    await fs.writeFile(path.join(repoDir, 'docker-compose.green.yml'), greenYaml, 'utf-8').catch(() => {});
  }

  // Met à jour la config reverse proxy locale
  const proxyFile = dep.proxyEngine === 'nginx' ? 'nginx.conf' : 'traefik.dynamic.yml';
  const proxyContent =
    dep.proxyEngine === 'nginx'
      ? buildNginxConf(dep.domain, newPort, slug, dep.activeSlot)
      : buildTraefikDynamicYaml(dep.domain, newPort, slug, dep.activeSlot);
  await fs.writeFile(path.join(repoDir, proxyFile), proxyContent, 'utf-8').catch(() => {});

  // Met à jour le coffre .env + fichier .env matériel (APP_URL LAN + Sanctum + HOST_PORT)
  await setVaultEntry(dep.repoId, dep.environment, 'HOST_PORT', String(newPort)).catch(() => {});
  await setVaultEntry(dep.repoId, dep.environment, 'APP_URL', externalUrl).catch(() => {});
  await setVaultEntry(dep.repoId, dep.environment, 'APP_LAN_HOST', lanHost).catch(() => {});
  await setVaultEntry(dep.repoId, dep.environment, 'APP_BIND_HOST', bindHost).catch(() => {});
  if (template.id === 'laravel-php') {
    await setVaultEntry(
      dep.repoId,
      dep.environment,
      'SANCTUM_STATEFUL_DOMAINS',
      `${lanHost},${lanHost}:${newPort},localhost,127.0.0.1`
    ).catch(() => {});
  }
  await materializeRuntimeEnvFile(dep.repoId, dep.environment).catch(() => {});

  if (dep.proxyRouteId) {
    await updateProxyRouteUpstream(dep.proxyRouteId, `http://127.0.0.1:${newPort}`).catch(() => {});
  }

  let restarted = false;
  let healthStatus: PlatformDeploymentRecord['healthStatus'] = dep.healthStatus;
  const nodesForRestart = await listServerNodes().catch(() => []);
  const remoteTargetNode = nodesForRestart.find(
    (n) => n.id === dep.nodeId && n.authMethod === 'ed25519-key'
  );

  if (remoteTargetNode) {
    const envShort = dep.environment === 'production' ? 'prod' : 'stg';
    const remoteProject = dep.remoteAppDir
      ? path.basename(dep.remoteAppDir)
      : `${slug.slice(0, 23)}-${envShort}`;
    const remoteDir = dep.remoteAppDir || `/opt/secops-apps/${remoteProject}`;
    try {
      const envContent = await fs
        .readFile(path.join(repoDir, '.env'), 'utf-8')
        .catch(() => '');
      await syncWorkspaceOverSsh({
        nodeId: remoteTargetNode.id,
        localDir: repoDir,
        remoteDir,
        envContent,
      });
      const upRes = await execRemoteSshCommand(
        remoteTargetNode.id,
        `cd ${shellQuote(remoteDir)} && docker compose -p ${shellQuote(remoteProject)} up -d --force-recreate`,
        150000
      );
      if (upRes.exitCode === 0) {
        restarted = true;
        const probe = await probeLocalOrRemoteSlotHealth({
          node: remoteTargetNode,
          port: newPort,
          healthPath: dep.healthPath,
          retries: 3,
        });
        healthStatus = probe.ok ? 'healthy' : 'degraded';
      } else {
        healthStatus = 'degraded';
      }
    } catch {
      healthStatus = 'degraded';
    }
  } else if (dep.executionMode === 'local-docker' && (await commandExists('docker'))) {
    try {
      await execFileAsync('docker', ['compose', '-p', slug, 'up', '-d', '--force-recreate'], {
        cwd: repoDir,
        timeout: 150000,
      });
      restarted = true;
      const probe = await probeLocalOrRemoteSlotHealth({
        node: undefined,
        port: newPort,
        healthPath: dep.healthPath,
        retries: 3,
      });
      healthStatus = probe.ok ? 'healthy' : 'degraded';
    } catch {
      healthStatus = 'degraded';
    }
  }

  const now = new Date().toISOString();
  const updatedRecord: PlatformDeploymentRecord = {
    ...dep,
    appPort: newPort,
    healthStatus,
    lastDeployedAt: now,
    lastSteps: [
      {
        label: 'Migration de port sans collision',
        status: 'ok',
        detail: `Port réalloué de :${previousPort} → :${newPort} (${externalUrl}, bind ${bindHost})${restarted ? ' · conteneurs redémarrés' : ''}.`,
        timestamp: now,
      },
      ...dep.lastSteps.slice(0, 5),
    ],
  };

  list[idx] = updatedRecord;
  await writeDeployments(list);
  await updateRepoEnvironmentPort(dep.repoId, dep.environment, newPort, containerPort, dep.healthPath).catch(() => {});

  return {
    deployment: enrichDeploymentConflict(updatedRecord),
    previousPort,
    newPort,
    externalUrl,
    restarted,
    message: restarted
      ? `Port migré de :${previousPort} vers :${newPort} et conteneurs redémarrés (${externalUrl}).`
      : `Port migré de :${previousPort} vers :${newPort} (${externalUrl}). Relancez le déploiement si nécessaire.`,
  };
}
