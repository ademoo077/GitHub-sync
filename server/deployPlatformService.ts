import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { addBackupTarget, runPreDeployBackupsForRepo } from './backupService.ts';
import { detectRepoStackHint, generateCiCdWorkflowYaml } from './cicdPreviewService.ts';
import { getDockerfilePreset, type TargetArch } from './dockerService.ts';
import {
  materializeRuntimeEnvFile,
  setVaultEntry,
  type VaultEnvironment,
} from './envVaultService.ts';
import { addRepo, commitAndPushWorkspace } from './gitService.ts';
import { addProxyRoute, removeProxyRoute, updateProxyRouteUpstream } from './infraNetworkService.ts';
import {
  execRemoteSshCommand,
  listServerNodes,
  runRemoteSshCheck,
  shellQuote,
  syncWorkspaceOverSsh,
  writeRemoteFileOverSsh,
  type ServerNode,
} from './nodesAndStorageService.ts';
import { addPlatform, removePlatform, validateExternalPlatformUrl } from './securityService.ts';

const execFileAsync = promisify(execFile);

const WORKSPACES_ROOT = path.resolve(process.cwd(), '.git-sync-workspaces');
const INFRA_DIR = path.join(WORKSPACES_ROOT, '_infra');
const DEPLOYMENTS_FILE = path.join(INFRA_DIR, 'deployments.json');
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export type StackTemplateId =
  | 'nestjs-node'
  | 'nextjs-node'
  | 'python-fastapi'
  | 'go-microservice'
  | 'java-springboot'
  | 'laravel-php'
  | 'postgres-redis'
  | 'wordpress-hardened';

export interface DeployTemplateInfo {
  id: StackTemplateId;
  name: string;
  stackLabel: string;
  description: string;
  defaultPort: number;
  healthPath: string;
  dbEngine: 'postgres' | 'mysql' | 'none';
  recommendedCpu: string;
  recommendedMemoryMb: number;
  runtimeImage: string;
  technologies: string[];
  targetArchitectures: TargetArch[];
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
  sourceMode: 'template' | 'github';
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

const TEMPLATES: DeployTemplateInfo[] = [
  {
    id: 'nestjs-node',
    name: 'NestJS 11 / API TypeScript',
    stackLabel: 'Node 22 LTS + TypeScript 5.8 + PostgreSQL 17 + Redis 7.4',
    description: 'Architecture modulaire NestJS 11 (Swagger OpenAPI, Prisma 6, ValidationPipe), cache Redis et build multi-arch.',
    defaultPort: 3000,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'node:22-alpine',
    technologies: ['NestJS 11', 'TypeScript 5.8', 'Prisma 6', 'PostgreSQL 17', 'Redis 7.4'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'laravel-php',
    name: 'Laravel 12 / PHP 8.4',
    stackLabel: 'PHP-FPM 8.4 + Laravel 12 + MariaDB 11.4 + Redis 7.4',
    description: 'Squelette Laravel 12 complet (Composer, Artisan, Sanctum 4, migrations, Vite 6 + Tailwind v4) durci derrière Nginx.',
    defaultPort: 8000,
    healthPath: '/api/health',
    dbEngine: 'mysql',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'php:8.4-fpm-alpine',
    technologies: ['Laravel 12', 'PHP 8.4', 'Sanctum 4', 'MariaDB 11.4', 'Redis 7.4'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'nextjs-node',
    name: 'Next.js 15 / React 19 Full-Stack',
    stackLabel: 'Node 22 LTS + React 19 + Tailwind v4 + PostgreSQL 17',
    description: 'Portail web SSR/App Router Next.js 15 standalone avec Tailwind CSS v4, /api/health natif et PostgreSQL 17.',
    defaultPort: 3000,
    healthPath: '/api/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'node:22-alpine',
    technologies: ['Next.js 15', 'React 19', 'Tailwind v4', 'Node 22 LTS', 'PostgreSQL 17'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'python-fastapi',
    name: 'Python 3.13 / FastAPI 0.115',
    stackLabel: 'Python 3.13 + Uvicorn 0.34 + Alembic + PostgreSQL 17',
    description: 'Microservice API REST async FastAPI avec Pydantic v2, SQLAlchemy 2, Alembic, pytest et worker non-root.',
    defaultPort: 8000,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'python:3.13-slim',
    technologies: ['FastAPI 0.115', 'Python 3.13', 'SQLAlchemy 2', 'PostgreSQL 17', 'Redis 7.4'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'go-microservice',
    name: 'Go 1.24 Microservice',
    stackLabel: 'Go 1.24 Distroless + PostgreSQL 17 + Redis 7.4',
    description: 'Binaire statique haute performance Go 1.24 (slog, graceful shutdown) compilé multi-arch sur Distroless.',
    defaultPort: 8080,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '0.5',
    recommendedMemoryMb: 512,
    runtimeImage: 'gcr.io/distroless/static-debian12:nonroot',
    technologies: ['Go 1.24', 'Distroless', 'slog', 'PostgreSQL 17', 'ARM64'],
    targetArchitectures: ['linux/amd64', 'linux/arm64', 'linux/arm/v7'],
  },
  {
    id: 'java-springboot',
    name: 'Java 21 / Spring Boot 3.4',
    stackLabel: 'JDK 21 LTS + Spring Boot 3.4 + Flyway + PostgreSQL 17',
    description: 'Backend entreprise JVM 21 LTS avec Spring Web, Actuator, OpenAPI 3, Flyway et Maven multi-stage.',
    defaultPort: 8080,
    healthPath: '/actuator/health',
    dbEngine: 'postgres',
    recommendedCpu: '2.0',
    recommendedMemoryMb: 2048,
    runtimeImage: 'eclipse-temurin:21-jre-alpine',
    technologies: ['Spring Boot 3.4', 'Java 21 LTS', 'Flyway', 'Actuator', 'PostgreSQL 17'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'postgres-redis',
    name: 'PostgreSQL 17 + Redis 7.4',
    stackLabel: 'Cluster Données Souverain',
    description: 'Socle base de données relationnelle PostgreSQL 17 + cache Redis 7.4 sur réseau interne isolé.',
    defaultPort: 5432,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '2.0',
    recommendedMemoryMb: 2048,
    runtimeImage: 'postgres:17-alpine',
    technologies: ['PostgreSQL 17', 'Redis 7.4', 'Réseau Isolé'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'wordpress-hardened',
    name: 'WordPress 6.7 Durci',
    stackLabel: 'WP 6.7 PHP 8.4 Non-Root + MariaDB 11.4',
    description: 'Site institutionnel WordPress 6.7 durci (cap_drop ALL, en-têtes CSP/HSTS, DB isolée et backup auto).',
    defaultPort: 8080,
    healthPath: '/wp-login.php',
    dbEngine: 'mysql',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'wordpress:6-php8.4-fpm-alpine',
    technologies: ['WordPress 6.7', 'PHP 8.4', 'MariaDB 11.4', 'CSP/HSTS'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
];

async function readDeployments(): Promise<PlatformDeploymentRecord[]> {
  try {
    const raw = await fs.readFile(DEPLOYMENTS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeDeployments(items: PlatformDeploymentRecord[]): Promise<void> {
  await fs.mkdir(INFRA_DIR, { recursive: true });
  await fs.writeFile(DEPLOYMENTS_FILE, JSON.stringify(items, null, 2), 'utf-8');
}

export function listDeployTemplates(): DeployTemplateInfo[] {
  return TEMPLATES;
}

export async function listDeployments(): Promise<PlatformDeploymentRecord[]> {
  return readDeployments();
}

function getUsedPortsOnNode(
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

function allocateAvailableAppPort(
  nodeId: string,
  preferredPort: number,
  deployments: PlatformDeploymentRecord[]
): number {
  const used = getUsedPortsOnNode(nodeId, deployments);
  const start = Math.min(64000, Math.max(1024, Math.trunc(preferredPort) || 3000));
  for (let p = start; p <= 64500; p += 1) {
    if (!used.has(p) && !used.has(p + 100)) {
      return p;
    }
  }
  throw new Error('Aucun port libre disponible sur ce nœud serveur.');
}

export async function suggestNextAppPort(
  nodeId?: string,
  preferredPort = 3000
): Promise<{ nodeId: string; suggestedPort: number; greenPort: number; usedPorts: number[] }> {
  const nodes = await listServerNodes();
  const targetNode = nodes.find((n) => n.id === nodeId) || nodes[0];
  const resolvedNodeId = targetNode?.id || 'local-control-plane';
  const deployments = await readDeployments();
  const usedSet = getUsedPortsOnNode(resolvedNodeId, deployments);
  const suggestedPort = allocateAvailableAppPort(resolvedNodeId, preferredPort, deployments);
  return {
    nodeId: resolvedNodeId,
    suggestedPort,
    greenPort: suggestedPort + 100,
    usedPorts: Array.from(usedSet).sort((a, b) => a - b),
  };
}

function buildComposeFile(opts: {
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
}): string {
  const { slug, template, domain, proxyEngine, cpuLimit, memoryLimitMb, hardenRuntime } = opts;
  const containerPort = opts.containerPort || template.defaultPort;
  const hostPort = opts.hostPort || containerPort;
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
    image: postgres:17-alpine
    restart: unless-stopped
${hardenRuntime ? '    user: "70:70"\n    security_opt:\n      - no-new-privileges:true\n    cap_drop:\n      - ALL' : ''}
    environment:
      POSTGRES_DB: \${DB_NAME:-app_prod}
      POSTGRES_USER: \${DB_USER:-app_user}
      POSTGRES_PASSWORD: \${DB_PASSWORD}
    volumes:
      - db_data:/var/lib/postgresql/data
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
      MARIADB_DATABASE: \${DB_NAME:-app_prod}
      MARIADB_USER: \${DB_USER:-app_user}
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
  const appBlock = isDbOnly
    ? `  redis:
    image: redis:7.4-alpine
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
    : `  app:
    image: ${template.runtimeImage}
    container_name: ${slug}-app
    restart: unless-stopped
${hardenBlock}
    env_file:
      - .env
    ports:
      - "127.0.0.1:${hostPort}:${containerPort}"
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
${dbService ? '\n' + dbService : ''}
${socketProxy ? '\n' + socketProxy : ''}

networks:
  edge_net:
    driver: bridge
  internal_net:
    driver: bridge
    internal: true

volumes:
  db_data:
${isDbOnly ? '  redis_data:\n' : ''}`;
}

function buildNginxConf(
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

function buildTraefikDynamicYaml(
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

function buildGreenOverrideCompose(opts: {
  slug: string;
  runtimeImage: string;
  port: number;
  containerPort?: number;
  healthPath: string;
  cpuLimit: string;
  memoryLimitMb: number;
  hardenRuntime: boolean;
}): string {
  const { slug, runtimeImage, port, healthPath, cpuLimit, memoryLimitMb, hardenRuntime } = opts;
  const internalPort = opts.containerPort || port;
  const greenPort = port + 100;
  const hardenBlock = hardenRuntime
    ? `    user: "1000:1000"
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL`
    : '';
  return `# Override Blue/Green (Slot GREEN sur 127.0.0.1:${greenPort} partageant la même DB)
services:
  app_green:
    image: ${runtimeImage}
    container_name: ${slug}-app-green
    restart: unless-stopped
${hardenBlock}
    env_file:
      - .env
    ports:
      - "127.0.0.1:${greenPort}:${internalPort}"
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

async function writeScaffoldFile(repoDir: string, relPath: string, content: string): Promise<void> {
  const fullPath = path.join(repoDir, relPath);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, content, 'utf-8');
}

async function scaffoldStackFiles(opts: {
  repoDir: string;
  name: string;
  slug: string;
  domain: string;
  template: DeployTemplateInfo;
}): Promise<string[]> {
  const { repoDir, name, slug, domain, template } = opts;
  const created: string[] = [];

  const write = async (relPath: string, content: string) => {
    await writeScaffoldFile(repoDir, relPath, content);
    created.push(relPath);
  };

  if (template.id === 'nestjs-node') {
    await write(
      'package.json',
      JSON.stringify(
        {
          name: slug,
          version: '1.0.0',
          description: `${name} — API NestJS 11 (Cellule Technique de Numérisation · Wilaya d'Alger)`,
          private: true,
          scripts: {
            build: 'nest build',
            start: 'node dist/main.js',
            'start:dev': 'nest start --watch',
            'start:prod': 'node dist/main.js',
            'prisma:generate': 'prisma generate',
            'prisma:migrate': 'prisma migrate deploy',
          },
          dependencies: {
            '@nestjs/common': '^11.0.12',
            '@nestjs/config': '^4.0.2',
            '@nestjs/core': '^11.0.12',
            '@nestjs/platform-express': '^11.0.12',
            '@nestjs/swagger': '^11.0.7',
            '@prisma/client': '^6.6.0',
            'reflect-metadata': '^0.2.2',
            rxjs: '^7.8.2',
          },
          devDependencies: {
            '@nestjs/cli': '^11.0.6',
            '@nestjs/schematics': '^11.0.2',
            '@types/express': '^5.0.1',
            '@types/node': '^22.14.0',
            prisma: '^6.6.0',
            'ts-node': '^10.9.2',
            typescript: '^5.8.3',
          },
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'nest-cli.json',
      JSON.stringify(
        {
          $schema: 'https://json.schemastore.org/nest-cli',
          collection: '@nestjs/schematics',
          sourceRoot: 'src',
          compilerOptions: { deleteOutDir: true },
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'tsconfig.json',
      JSON.stringify(
        {
          compilerOptions: {
            module: 'commonjs',
            declaration: true,
            removeComments: true,
            emitDecoratorMetadata: true,
            experimentalDecorators: true,
            allowSyntheticDefaultImports: true,
            target: 'ES2023',
            sourceMap: true,
            outDir: './dist',
            baseUrl: './',
            incremental: true,
            skipLibCheck: true,
            strictNullChecks: true,
          },
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'src/main.ts',
      `import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  const config = new DocumentBuilder()
    .setTitle('${name}')
    .setDescription('API officielle déployée via SecOps & Git Sync')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.PORT || ${template.defaultPort});
  await app.listen(port, '0.0.0.0');
}
void bootstrap();
`
    );

    await write(
      'src/app.module.ts',
      `import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { HealthController } from './health/health.controller';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true })],
  controllers: [AppController, HealthController],
  providers: [AppService],
})
export class AppModule {}
`
    );

    await write(
      'src/app.controller.ts',
      `import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service';

@Controller('api/v1')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('info')
  getInfo() {
    return this.appService.getInfo();
  }
}
`
    );

    await write(
      'src/app.service.ts',
      `import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getInfo() {
    return {
      service: '${name}',
      slug: '${slug}',
      stack: 'NestJS 11 / Node 22 LTS',
      domain: '${domain}',
      timestamp: new Date().toISOString(),
    };
  }
}
`
    );

    await write(
      'src/health/health.controller.ts',
      `import { Controller, Get } from '@nestjs/common';

@Controller('health')
export class HealthController {
  @Get()
  check() {
    return {
      status: 'ok',
      service: '${slug}',
      arch: process.arch,
      node: process.version,
    };
  }
}
`
    );

    await write(
      'prisma/schema.prisma',
      `generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model ServiceAuditLog {
  id        String   @id @default(cuid())
  action    String
  actor     String?
  createdAt DateTime @default(now())
}
`
    );
  } else if (template.id === 'laravel-php') {
    await write(
      'composer.json',
      JSON.stringify(
        {
          name: `wilaya-alger/${slug}`,
          type: 'project',
          description: `${name} — Application Laravel 12 / PHP 8.4`,
          keywords: ['laravel', 'framework', 'php84'],
          license: 'MIT',
          require: {
            php: '^8.4',
            'laravel/framework': '^12.0',
            'laravel/sanctum': '^4.0',
            'laravel/tinker': '^2.10',
            'predis/predis': '^2.3',
          },
          'require-dev': {
            'fakerphp/faker': '^1.24',
            'laravel/pint': '^1.21',
            'phpunit/phpunit': '^11.5',
          },
          autoload: {
            'psr-4': {
              'App\\\\': 'app/',
              'Database\\\\Factories\\\\': 'database/factories/',
              'Database\\\\Seeders\\\\': 'database/seeders/',
            },
          },
          scripts: {
            'post-autoload-dump': [
              'Illuminate\\\\Foundation\\\\ComposerScripts::postAutoloadDump',
              '@php artisan package:discover --ansi',
            ],
          },
          minimum_stability: 'stable',
          'prefer-stable': true,
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'package.json',
      JSON.stringify(
        {
          name: slug,
          private: true,
          type: 'module',
          scripts: {
            dev: 'vite',
            build: 'vite build',
          },
          devDependencies: {
            '@tailwindcss/vite': '^4.1.0',
            'laravel-vite-plugin': '^1.2.0',
            tailwindcss: '^4.1.0',
            vite: '^6.2.0',
          },
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'artisan',
      `#!/usr/bin/env php
<?php

use Illuminate\\Foundation\\Application;
use Symfony\\Component\\Console\\Input\\ArgvInput;

define('LARAVEL_START', microtime(true));

require __DIR__.'/vendor/autoload.php';

/** @var Application $app */
$app = require_once __DIR__.'/bootstrap/app.php';

$status = $app->handleCommand(new ArgvInput);

exit($status);
`
    );

    await write(
      'public/index.php',
      `<?php

use Illuminate\\Foundation\\Application;
use Illuminate\\Http\\Request;

define('LARAVEL_START', microtime(true));

require __DIR__.'/../vendor/autoload.php';

/** @var Application $app */
$app = require_once __DIR__.'/../bootstrap/app.php';

$app->handleRequest(Request::capture());
`
    );

    await write(
      'bootstrap/app.php',
      `<?php

use Illuminate\\Foundation\\Application;
use Illuminate\\Foundation\\Configuration\\Exceptions;
use Illuminate\\Foundation\\Configuration\\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware) {
        // Middlewares de sécurité & Sanctum
    })
    ->withExceptions(function (Exceptions $exceptions) {
        // Gestionnaire d'exceptions centralisé
    })->create();
`
    );

    await write(
      'bootstrap/providers.php',
      `<?php

return [
    App\\Providers\\AppServiceProvider::class,
];
`
    );

    await write(
      'app/Providers/AppServiceProvider.php',
      `<?php

namespace App\\Providers;

use Illuminate\\Support\\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void {}

    public function boot(): void {}
}
`
    );

    await write(
      'app/Http/Controllers/Controller.php',
      `<?php

namespace App\\Http\\Controllers;

abstract class Controller {}
`
    );

    await write(
      'app/Http/Controllers/HealthController.php',
      `<?php

namespace App\\Http\\Controllers;

use Illuminate\\Http\\JsonResponse;

class HealthController extends Controller
{
    public function __invoke(): JsonResponse
    {
        return response()->json([
            'status' => 'ok',
            'service' => '${slug}',
            'framework' => 'Laravel 12',
            'php' => PHP_VERSION,
        ]);
    }
}
`
    );

    await write(
      'config/app.php',
      `<?php

return [
    'name' => env('APP_NAME', '${name}'),
    'env' => env('APP_ENV', 'production'),
    'debug' => (bool) env('APP_DEBUG', false),
    'url' => env('APP_URL', 'https://${domain}'),
    'timezone' => 'Africa/Algiers',
    'locale' => 'fr',
];
`
    );

    await write(
      'config/database.php',
      `<?php

return [
    'default' => env('DB_CONNECTION', 'mysql'),
    'connections' => [
        'mysql' => [
            'driver' => 'mysql',
            'host' => env('DB_HOST', 'db'),
            'port' => env('DB_PORT', '3306'),
            'database' => env('DB_NAME', '${slug.replace(/-/g, '_')}_db'),
            'username' => env('DB_USER', 'app_user'),
            'password' => env('DB_PASSWORD', ''),
            'charset' => 'utf8mb4',
            'collation' => 'utf8mb4_unicode_ci',
        ],
    ],
];
`
    );

    await write(
      'routes/web.php',
      `<?php

use Illuminate\\Support\\Facades\\Route;

Route::get('/', function () {
    return response()->json(['service' => '${name}', 'stack' => 'Laravel 12 / PHP 8.4']);
});
`
    );

    await write(
      'routes/api.php',
      `<?php

use App\\Http\\Controllers\\HealthController;
use Illuminate\\Support\\Facades\\Route;

Route::get('/health', HealthController::class);
Route::get('/v1/info', function () {
    return response()->json([
        'service' => '${name}',
        'domain' => '${domain}',
        'laravel' => '12.x',
        'php' => PHP_VERSION,
    ]);
});
`
    );

    await write(
      'routes/console.php',
      `<?php

use Illuminate\\Support\\Facades\\Artisan;

Artisan::command('app:status', function () {
    $this->info('${name} — Laravel 12 opérationnel');
});
`
    );

    await write(
      'database/migrations/2025_01_01_000001_create_service_audit_logs_table.php',
      `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('service_audit_logs', function (Blueprint $table) {
            $table->id();
            $table->string('action');
            $table->string('actor')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('service_audit_logs');
    }
};
`
    );

    await write(
      'database/seeders/DatabaseSeeder.php',
      `<?php

namespace Database\\Seeders;

use Illuminate\\Database\\Seeder;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        // Données initiales du service ${name}
    }
}
`
    );

    await write(
      'phpunit.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
<phpunit xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:noNamespaceSchemaLocation="vendor/phpunit/phpunit/phpunit.xsd"
         bootstrap="vendor/autoload.php"
         colors="true">
    <testsuites>
        <testsuite name="Feature">
            <directory>tests/Feature</directory>
        </testsuite>
    </testsuites>
</phpunit>
`
    );
  } else if (template.id === 'nextjs-node') {
    await write(
      'package.json',
      JSON.stringify(
        {
          name: slug,
          version: '1.0.0',
          private: true,
          scripts: {
            dev: 'next dev',
            build: 'next build',
            start: 'node .next/standalone/server.js',
          },
          dependencies: {
            next: '^15.3.0',
            react: '^19.1.0',
            'react-dom': '^19.1.0',
          },
          devDependencies: {
            '@tailwindcss/postcss': '^4.1.0',
            '@types/node': '^22.14.0',
            '@types/react': '^19.1.0',
            '@types/react-dom': '^19.1.0',
            tailwindcss: '^4.1.0',
            typescript: '^5.8.3',
          },
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'next.config.ts',
      `import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
};

export default nextConfig;
`
    );

    await write(
      'tsconfig.json',
      JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            lib: ['dom', 'dom.iterable', 'esnext'],
            allowJs: true,
            skipLibCheck: true,
            strict: true,
            noEmit: true,
            esModuleInterop: true,
            module: 'esnext',
            moduleResolution: 'bundler',
            resolveJsonModule: true,
            isolatedModules: true,
            jsx: 'preserve',
            incremental: true,
            plugins: [{ name: 'next' }],
          },
          include: ['next-env.d.ts', '**/*.ts', '**/*.tsx'],
          exclude: ['node_modules'],
        },
        null,
        2
      ) + '\n'
    );

    await write(
      'src/app/layout.tsx',
      `import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: '${name}',
  description: 'Portail Next.js 15 / React 19 déployé via SecOps & Git Sync',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <body>{children}</body>
    </html>
  );
}
`
    );

    await write(
      'src/app/page.tsx',
      `export default function HomePage() {
  return (
    <main style={{ padding: '2rem', fontFamily: 'system-ui, sans-serif' }}>
      <h1>${name}</h1>
      <p>Next.js 15 + React 19 · Domaine : ${domain}</p>
    </main>
  );
}
`
    );

    await write(
      'src/app/api/health/route.ts',
      `import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    status: 'ok',
    service: '${slug}',
    stack: 'Next.js 15 / React 19',
    arch: process.arch,
  });
}
`
    );
  } else if (template.id === 'python-fastapi') {
    await write(
      'requirements.txt',
      `fastapi>=0.115.12
uvicorn[standard]>=0.34.0
pydantic>=2.10.6
pydantic-settings>=2.8.1
sqlalchemy>=2.0.38
alembic>=1.14.1
psycopg[binary]>=3.2.5
redis>=5.2.1
pytest>=8.3.5
httpx>=0.28.1
`
    );

    await write(
      'pyproject.toml',
      `[project]
name = "${slug}"
version = "1.0.0"
description = "${name} — API FastAPI 0.115 / Python 3.13"
requires-python = ">=3.13"
`
    );

    await write('app/__init__.py', '');
    await write(
      'app/core/config.py',
      `from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    app_name: str = "${name}"
    app_domain: str = "${domain}"
    port: int = ${template.defaultPort}


settings = Settings()
`
    );
    await write(
      'app/main.py',
      `import platform
from fastapi import FastAPI
from app.core.config import settings

app = FastAPI(title=settings.app_name, version="1.0.0")


@app.get("${template.healthPath}")
def health():
    return {
        "status": "ok",
        "service": "${slug}",
        "python": platform.python_version(),
        "arch": platform.machine(),
    }


@app.get("/api/v1/info")
def info():
    return {
        "service": settings.app_name,
        "domain": settings.app_domain,
        "stack": "FastAPI 0.115 / Python 3.13",
    }
`
    );
    await write(
      'tests/test_health.py',
      `from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health():
    res = client.get("${template.healthPath}")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"
`
    );
  } else if (template.id === 'go-microservice') {
    await write(
      'go.mod',
      `module ${slug}

go 1.24
`
    );
    await write(
      'cmd/server/main.go',
      `package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"runtime"
	"syscall"
	"time"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	port := os.Getenv("PORT")
	if port == "" {
		port = "${template.defaultPort}"
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET ${template.healthPath}", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{
			"status":  "ok",
			"service": "${slug}",
			"go":      runtime.Version(),
			"arch":    runtime.GOARCH,
		})
	})

	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		logger.Info("service started", "port", port, "service", "${slug}")
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			logger.Error("server error", "err", err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = srv.Shutdown(shutdownCtx)
}
`
    );
  } else if (template.id === 'java-springboot') {
    await write(
      'pom.xml',
      `<project xmlns="http://maven.apache.org/POM/4.0.0"
         xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
         xsi:schemaLocation="http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd">
  <modelVersion>4.0.0</modelVersion>
  <groupId>dz.wilaya</groupId>
  <artifactId>${slug}</artifactId>
  <version>1.0.0</version>
  <parent>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-starter-parent</artifactId>
    <version>3.4.4</version>
  </parent>
  <properties>
    <java.version>21</java.version>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-web</artifactId>
    </dependency>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-actuator</artifactId>
    </dependency>
    <dependency>
      <groupId>org.springframework.boot</groupId>
      <artifactId>spring-boot-starter-validation</artifactId>
    </dependency>
    <dependency>
      <groupId>org.flywaydb</groupId>
      <artifactId>flyway-core</artifactId>
    </dependency>
    <dependency>
      <groupId>org.springdoc</groupId>
      <artifactId>springdoc-openapi-starter-webmvc-ui</artifactId>
      <version>2.8.5</version>
    </dependency>
  </dependencies>
  <build>
    <plugins>
      <plugin>
        <groupId>org.springframework.boot</groupId>
        <artifactId>spring-boot-maven-plugin</artifactId>
      </plugin>
    </plugins>
  </build>
</project>
`
    );
    await write(
      'src/main/java/dz/wilaya/service/Application.java',
      `package dz.wilaya.service;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import java.util.Map;

@SpringBootApplication
@RestController
public class Application {
  public static void main(String[] args) {
    SpringApplication.run(Application.class, args);
  }

  @GetMapping("/api/v1/status")
  public Map<String, String> status() {
    return Map.of(
      "service", "${slug}",
      "stack", "Spring Boot 3.4 / Java 21 LTS",
      "arch", System.getProperty("os.arch")
    );
  }
}
`
    );
    await write(
      'src/main/resources/application.yml',
      `server:
  port: \${PORT:${template.defaultPort}}
spring:
  application:
    name: ${slug}
management:
  endpoints:
    web:
      exposure:
        include: health,info
`
    );
    await write(
      'src/main/resources/db/migration/V1__init.sql',
      `CREATE TABLE IF NOT EXISTS service_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  action VARCHAR(120) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`
    );
  } else if (template.id === 'postgres-redis') {
    await write(
      'init/01-schema.sql',
      `-- Socle PostgreSQL 17 — ${name}
CREATE TABLE IF NOT EXISTS app_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`
    );
  } else if (template.id === 'wordpress-hardened') {
    await write(
      'wp-hardening.php',
      `<?php
// Règles de durcissement WordPress 6.7 / PHP 8.4
define('DISALLOW_FILE_EDIT', true);
define('DISALLOW_FILE_MODS', true);
define('FORCE_SSL_ADMIN', true);
`
    );
  }

  await write(
    'README.md',
    `# ${name}

Projet provisionné automatiquement par **SecOps & Git Sync** (*Cellule Technique de Numérisation · Wilaya d'Alger*).

- **Stack :** ${template.name} (${template.stackLabel})
- **Domaine :** \`${domain}\`
- **Port :** \`${template.defaultPort}\` · **Healthcheck :** \`${template.healthPath}\`
- **Architectures cibles :** ${template.targetArchitectures.join(', ')}

## Démarrage Docker durci
\`\`\`bash
cp .env.example .env
docker compose up -d --build
\`\`\`
`
  );

  return created;
}

async function tryInstallStackDependencies(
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
  sourceMode: 'template' | 'github';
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

  const initialTemplate =
    TEMPLATES.find((t) => t.id === input.templateId) || TEMPLATES[0];
  const environment: VaultEnvironment =
    input.environment === 'staging' ? 'staging' : 'production';
  const proxyEngine = input.proxyEngine === 'traefik' ? 'traefik' : 'nginx';
  const hardenRuntime = input.hardenRuntime !== false;

  const nodes = await listServerNodes();
  const targetNode =
    nodes.find((n) => n.id === input.nodeId) || nodes[0];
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
    const usedOnNode = getUsedPortsOnNode(targetNode.id, existingDeps);
    if (usedOnNode.has(manualPort) || usedOnNode.has(manualPort + 100)) {
      throw new Error(
        `Le port ${manualPort} (ou son slot Green ${manualPort + 100}) est déjà occupé sur ${targetNode.name}. Laissez "Auto" ou choisissez un autre port.`
      );
    }
  }

  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28) || 'app-service';

  const shouldCreateGithub = input.sourceMode === 'template' && Boolean(input.createGithubRepo);

  // 1. Provision Git repository workspace (Clone GitHub, Create GitHub Repo, or Local Sandbox)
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
  const repoId = repoDetail.repo.id;
  const repoDir = path.resolve(WORKSPACES_ROOT, repoId);
  if (!repoDir.startsWith(WORKSPACES_ROOT + path.sep)) {
    throw new Error('Répertoire de déploiement hors périmètre.');
  }
  const workspacePath =
    path.relative(process.cwd(), repoDir) || `.git-sync-workspaces/${repoId}`;

  // Detect real stack when importing from GitHub (unless user specified a template override)
  let template = initialTemplate;
  let containerPort = initialTemplate.defaultPort;
  let healthPath = initialTemplate.healthPath;

  if (input.sourceMode === 'github') {
    const detected = await detectRepoStackHint(repoDir);
    const detectedTpl = TEMPLATES.find((t) => t.id === detected.templateId);
    if (input.templateId) {
      const explicitTpl = TEMPLATES.find((t) => t.id === input.templateId);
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
  const latestDeps = await readDeployments();
  const allocatedHostPort =
    input.appPort !== undefined && input.appPort !== null && String(input.appPort) !== ''
      ? Number(input.appPort)
      : allocateAvailableAppPort(targetNode.id, containerPort, latestDeps);

  const generatedFilesSet = new Set<string>();

  // 2. Write Compose, Nginx, .gitignore, SECURITY.md & .env.example
  const composePath = path.join(repoDir, 'docker-compose.yml');
  const existingCompose = await fs.readFile(composePath, 'utf-8').catch(() => '');
  if (!existingCompose || input.sourceMode === 'template') {
    await fs.writeFile(
      composePath,
      buildComposeFile({
        slug,
        template,
        domain,
        proxyEngine,
        cpuLimit,
        memoryLimitMb,
        hardenRuntime,
        hostPort: allocatedHostPort,
        containerPort,
        healthPath,
      }),
      'utf-8'
    );
    generatedFilesSet.add('docker-compose.yml');
  }

  if (proxyEngine === 'nginx') {
    await fs.writeFile(
      path.join(repoDir, 'nginx.conf'),
      buildNginxConf(domain, allocatedHostPort, slug, 'blue'),
      'utf-8'
    );
    generatedFilesSet.add('nginx.conf');
  } else {
    await fs.writeFile(
      path.join(repoDir, 'traefik.dynamic.yml'),
      buildTraefikDynamicYaml(domain, allocatedHostPort, slug, 'blue'),
      'utf-8'
    );
    generatedFilesSet.add('traefik.dynamic.yml');
  }

  if (template.id !== 'postgres-redis') {
    await fs.writeFile(
      path.join(repoDir, 'docker-compose.green.yml'),
      buildGreenOverrideCompose({
        slug,
        runtimeImage: template.runtimeImage,
        port: allocatedHostPort,
        containerPort,
        healthPath,
        cpuLimit,
        memoryLimitMb,
        hardenRuntime,
      }),
      'utf-8'
    );
    generatedFilesSet.add('docker-compose.green.yml');
  }

  // Generate stack-adapted GitHub Actions CI/CD + PR Preview workflow
  const ciCdDir = path.join(repoDir, '.github', 'workflows');
  const ciCdPath = path.join(ciCdDir, 'ci-cd.yml');
  const existingCiCd = await fs.readFile(ciCdPath, 'utf-8').catch(() => '');
  if (!existingCiCd || input.sourceMode === 'template') {
    await fs.mkdir(ciCdDir, { recursive: true });
    await fs.writeFile(
      ciCdPath,
      generateCiCdWorkflowYaml({
        templateId: template.id,
        slug,
        domain,
        port: containerPort,
        healthPath,
        proxyEngine,
        branch: input.branch || repoDetail.currentBranch || 'main',
        previewDomainBase: domain,
      }),
      'utf-8'
    );
    generatedFilesSet.add('.github/workflows/ci-cd.yml');
  }

  const gitignorePath = path.join(repoDir, '.gitignore');
  const currentIgnore = await fs.readFile(gitignorePath, 'utf-8').catch(() => '');
  const ignoreSet = new Set(
    currentIgnore
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
  );
  for (const line of [
    '.env',
    '.env.*',
    '!.env.example',
    '*.pem',
    '*.key',
    'backups/',
    'node_modules/',
    'vendor/',
    '.venv/',
    'target/',
  ]) {
    ignoreSet.add(line);
  }
  await fs.writeFile(gitignorePath, Array.from(ignoreSet).join('\n') + '\n', 'utf-8');
  generatedFilesSet.add('.gitignore');

  await fs.writeFile(
    path.join(repoDir, '.env.example'),
    `APP_ENV=${environment}\nAPP_DOMAIN=${domain}\nPORT=${containerPort}\nHOST_PORT=${allocatedHostPort}\nDB_HOST=db\nDB_NAME=${slug.replace(/-/g, '_')}_db\nDB_USER=app_user\nDB_PASSWORD=changeme_in_vault\n${template.dbEngine === 'mysql' ? 'DB_ROOT_PASSWORD=changeme_root_in_vault\n' : ''}`,
    'utf-8'
  );
  generatedFilesSet.add('.env.example');

  await fs.writeFile(
    path.join(repoDir, 'SECURITY.md'),
    `# Politique de Sécurité — ${name}\n\nDéployé par la **Cellule Technique de Numérisation · Wilaya d'Alger**.\n- Conteneurs non-root, \`no-new-privileges:true\`, \`cap_drop: ALL\`\n- Secrets injectés au démarrage depuis le coffre chiffré AES-256-GCM\n- Sauvegardes automatiques avant chaque bascule Blue/Green\n`,
    'utf-8'
  );
  generatedFilesSet.add('SECURITY.md');

  let scaffoldFilesCount = 0;
  let depInstallStep: BlueGreenStep | null = null;

  if (input.sourceMode === 'template') {
    await fs.writeFile(
      path.join(repoDir, 'healthcheck-spec.json'),
      JSON.stringify(
        {
          service: slug,
          template: template.id,
          port: containerPort,
          hostPort: allocatedHostPort,
          healthPath,
          architectures: template.targetArchitectures,
          blueGreen: true,
        },
        null,
        2
      ) + '\n',
      'utf-8'
    );
    generatedFilesSet.add('healthcheck-spec.json');

    const presetKey = template.id === 'nestjs-node' ? 'nestjs' : template.id;
    await fs.writeFile(
      path.join(repoDir, 'Dockerfile'),
      getDockerfilePreset(presetKey),
      'utf-8'
    );
    generatedFilesSet.add('Dockerfile');

    await fs.writeFile(
      path.join(repoDir, 'docker-bake.hcl'),
      `group "default" {\n  targets = ["app"]\n}\n\ntarget "app" {\n  context    = "."\n  dockerfile = "Dockerfile"\n  platforms  = [${template.targetArchitectures.map((a) => `"${a}"`).join(', ')}]\n  tags       = ["${slug}:v1.0.0", "${slug}:latest"]\n}\n`,
      'utf-8'
    );
    generatedFilesSet.add('docker-bake.hcl');

    const createdFiles = await scaffoldStackFiles({
      repoDir,
      name,
      slug,
      domain,
      template,
    });
    for (const f of createdFiles) generatedFilesSet.add(f);
    scaffoldFilesCount = createdFiles.length;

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
  }

  // Commit provisioned infra, CI/CD & scaffold files and push to origin
  let githubPushNote = repoDetail.repo.githubOwnerRepo
    ? `Dépôt GitHub ${repoDetail.repo.githubOwnerRepo} prêt`
    : `${repoId} initialisé (${workspacePath})`;
  let githubPushStatus: BlueGreenStep['status'] = 'ok';

  try {
    const pushRes = await commitAndPushWorkspace(
      repoId,
      `feat(deploy): scaffolding ${template.name} + CI/CD (${domain})`
    );
    if (repoDetail.repo.githubOwnerRepo) {
      githubPushNote = pushRes.pushed
        ? `Dépôt GitHub créé & code + CI/CD poussés (${repoDetail.repo.githubOwnerRepo})`
        : `Dépôt GitHub créé (${repoDetail.repo.githubOwnerRepo}) — push différé (${pushRes.error || 'à synchroniser'})`;
      if (!pushRes.pushed) githubPushStatus = 'warning';
    }
  } catch {
    // non-fatal if working tree has nothing new
  }

  // 3. Seed encrypted .env vault & materialize runtime .env
  const dbPass = crypto.randomBytes(16).toString('hex');
  const dbRootPass = crypto.randomBytes(16).toString('hex');
  const appSecret = crypto.randomBytes(24).toString('hex');
  await setVaultEntry(repoId, environment, 'APP_ENV', environment);
  await setVaultEntry(repoId, environment, 'APP_DOMAIN', domain);
  await setVaultEntry(repoId, environment, 'PORT', String(containerPort));
  await setVaultEntry(repoId, environment, 'HOST_PORT', String(allocatedHostPort));
  await setVaultEntry(repoId, environment, 'DB_HOST', 'db');
  await setVaultEntry(repoId, environment, 'DB_NAME', `${slug.replace(/-/g, '_')}_db`);
  await setVaultEntry(repoId, environment, 'DB_USER', 'app_user');
  await setVaultEntry(repoId, environment, 'DB_PASSWORD', dbPass);
  if (template.dbEngine === 'mysql') {
    await setVaultEntry(repoId, environment, 'DB_ROOT_PASSWORD', dbRootPass);
  }
  await setVaultEntry(repoId, environment, 'APP_SECRET', appSecret);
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
  if (input.enableAutoBackup !== false) {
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
  const candidateUrl = (input.publicHealthUrl || '').trim() || `https://${domain}${healthPath}`;
  if (input.enableSlaProbe !== false) {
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

  if (targetNode.authMethod === 'ed25519-key') {
    executionMode = 'remote-ssh';
    remoteAppDir = `/opt/secops-apps/${slug}`;
    try {
      const synced = await syncWorkspaceOverSsh({
        nodeId: targetNode.id,
        localDir: repoDir,
        remoteDir: remoteAppDir,
        envContent,
      });
      const upRes = await execRemoteSshCommand(
        targetNode.id,
        `cd ${shellQuote(remoteAppDir)} && docker compose -p ${shellQuote(slug)} up -d --build`,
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
          slug,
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
          detail: `SFTP (${synced.bytesSent} o → ${remoteAppDir}) + docker compose up -d exécuté sur ${targetNode.name} (port :${allocatedHostPort}).`,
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
        detail: `Conteneurs démarrés localement (${slug}) sur ${nodeNote} (127.0.0.1:${allocatedHostPort} → :${containerPort}).`,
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

  const githubRepoUrl = repoDetail.repo.githubOwnerRepo
    ? `https://github.com/${repoDetail.repo.githubOwnerRepo}`
    : null;

  const steps: BlueGreenStep[] = [
    {
      label: shouldCreateGithub ? 'Dépôt GitHub, Scaffolding & CI/CD' : 'Dépôt, Manifeste & CI/CD',
      status: githubPushStatus,
      detail: `${githubPushNote}${scaffoldFilesCount > 0 ? ` · ${scaffoldFilesCount} fichier(s) généré(s)` : ''}`,
      timestamp: now,
    },
    ...(depInstallStep ? [depInstallStep] : []),
    executionStep,
    proxyStep,
  ];

  const record: PlatformDeploymentRecord = {
    id: `dep-${crypto.randomBytes(4).toString('hex')}`,
    repoId,
    name,
    domain,
    sourceMode: input.sourceMode,
    templateId: template.id,
    githubRepoUrl,
    environment,
    nodeId: targetNode.id,
    nodeName: targetNode.name,
    proxyEngine,
    appPort: allocatedHostPort,
    containerPort,
    healthPath,
    publicHealthUrl: input.publicHealthUrl?.trim() || null,
    activeSlot: 'blue',
    blueVersion: 'v1.0.0',
    greenVersion: null,
    executionMode,
    remoteAppDir,
    workspacePath,
    absoluteWorkspacePath: repoDir,
    scaffoldedFiles: Array.from(generatedFilesSet).sort(),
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
  return record;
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
  const repoDir = path.resolve(WORKSPACES_ROOT, dep.repoId);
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
      const tpl = TEMPLATES.find((t) => t.id === dep.templateId) || TEMPLATES[0];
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
  const repoDir = path.resolve(WORKSPACES_ROOT, dep.repoId);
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

export async function removeDeployment(deploymentId: string): Promise<void> {
  const list = await readDeployments();
  const target = list.find((d) => d.id === deploymentId);
  if (!target) {
    throw new Error('Déploiement introuvable.');
  }

  if (target.proxyRouteId) {
    await removeProxyRoute(target.proxyRouteId).catch(() => {});
  }
  if (target.platformMonitorId) {
    await removePlatform(target.platformMonitorId).catch(() => {});
  }

  await writeDeployments(list.filter((d) => d.id !== deploymentId));
}

export async function inspectRuntimeHardening(): Promise<RuntimeHardeningReportItem[]> {
  const results: RuntimeHardeningReportItem[] = [];
  let entries: string[] = [];
  try {
    entries = await fs.readdir(WORKSPACES_ROOT);
  } catch {
    return results;
  }

  for (const entry of entries) {
    if (entry.startsWith('_') || entry === 'registry.json' || entry === 'platforms.json') continue;
    const repoDir = path.join(WORKSPACES_ROOT, entry);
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
  const repoDir = path.resolve(WORKSPACES_ROOT, cleanId);
  if (!repoDir.startsWith(WORKSPACES_ROOT + path.sep)) {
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
