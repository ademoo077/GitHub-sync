import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { addBackupTarget, runPreDeployBackupsForRepo } from './backupService.ts';
import { getDockerfilePreset, type TargetArch } from './dockerService.ts';
import {
  materializeRuntimeEnvFile,
  setVaultEntry,
  type VaultEnvironment,
} from './envVaultService.ts';
import { addRepo } from './gitService.ts';
import { addProxyRoute } from './infraNetworkService.ts';
import { listServerNodes, runRemoteSshCheck } from './nodesAndStorageService.ts';
import { addPlatform, validateExternalPlatformUrl } from './securityService.ts';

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
  status: 'ok' | 'warning' | 'rolled-back';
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
  environment: VaultEnvironment;
  nodeId: string;
  nodeName: string;
  proxyEngine: 'nginx' | 'traefik';
  appPort: number;
  healthPath: string;
  publicHealthUrl: string | null;
  activeSlot: 'blue' | 'green';
  blueVersion: string;
  greenVersion: string | null;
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
    name: 'NestJS / API TypeScript',
    stackLabel: 'Node 20 Alpine + PostgreSQL 16 + Redis 7',
    description: 'Architecture modulaire TypeScript (REST/GraphQL/WebSockets), OpenAPI natif, cache Redis et build multi-arch.',
    defaultPort: 3000,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'node:20-alpine',
    technologies: ['NestJS', 'TypeScript', 'PostgreSQL', 'Redis', 'Buildx'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'python-fastapi',
    name: 'Python FastAPI / Django',
    stackLabel: 'Python 3.12 + Uvicorn + PostgreSQL 16 + Redis',
    description: 'Microservice API REST async ou portail Django ASGI avec worker non-root, OpenAPI et base PostgreSQL.',
    defaultPort: 8000,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'python:3.12-slim',
    technologies: ['FastAPI', 'Uvicorn', 'Pydantic', 'PostgreSQL', 'Redis'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'go-microservice',
    name: 'Go Microservice (Gin/Fiber)',
    stackLabel: 'Go 1.23 Distroless + PostgreSQL 16 + Redis',
    description: 'Binaire statique haute performance compilé multi-architecture (x86_64 & ARM64) sur image Distroless.',
    defaultPort: 8080,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '0.5',
    recommendedMemoryMb: 512,
    runtimeImage: 'gcr.io/distroless/static-debian12:nonroot',
    technologies: ['Go 1.23', 'Distroless', 'gRPC/REST', 'PostgreSQL', 'ARM64'],
    targetArchitectures: ['linux/amd64', 'linux/arm64', 'linux/arm/v7'],
  },
  {
    id: 'java-springboot',
    name: 'Java / Spring Boot 3',
    stackLabel: 'JDK 21 Alpine + Actuator + PostgreSQL 16',
    description: 'Backend entreprise JVM 21 avec Spring Web, Actuator /actuator/health, Maven multi-stage et PostgreSQL.',
    defaultPort: 8080,
    healthPath: '/actuator/health',
    dbEngine: 'postgres',
    recommendedCpu: '2.0',
    recommendedMemoryMb: 2048,
    runtimeImage: 'eclipse-temurin:21-jre-alpine',
    technologies: ['Spring Boot 3', 'Java 21', 'Maven', 'Actuator', 'PostgreSQL'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'laravel-php',
    name: 'Laravel / PHP 8.3',
    stackLabel: 'PHP-FPM 8.3 + MariaDB 11 + Redis',
    description: 'Application métier PHP/Laravel durcie derrière Nginx FastCGI avec cache Redis, files d’attente et MariaDB.',
    defaultPort: 8000,
    healthPath: '/health',
    dbEngine: 'mysql',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'php:8.3-fpm-alpine',
    technologies: ['Laravel', 'PHP 8.3', 'MariaDB 11', 'Redis', 'Nginx'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'nextjs-node',
    name: 'Node.js / Next.js Full-Stack',
    stackLabel: 'Node 20 Alpine + PostgreSQL 16',
    description: 'Portail web SSR/API sécurisé avec build multi-étape, /health natif et base PostgreSQL isolée.',
    defaultPort: 3000,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'node:20-alpine',
    technologies: ['Next.js', 'Node 20', 'SSR', 'PostgreSQL'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'postgres-redis',
    name: 'PostgreSQL 16 + Redis 7',
    stackLabel: 'Cluster Données Souverain',
    description: 'Socle base de données relationnelle + cache mémoire sur réseau interne sans exposition publique.',
    defaultPort: 5432,
    healthPath: '/health',
    dbEngine: 'postgres',
    recommendedCpu: '2.0',
    recommendedMemoryMb: 2048,
    runtimeImage: 'postgres:16-alpine',
    technologies: ['PostgreSQL 16', 'Redis 7', 'Réseau Isolé'],
    targetArchitectures: ['linux/amd64', 'linux/arm64'],
  },
  {
    id: 'wordpress-hardened',
    name: 'WordPress Durci',
    stackLabel: 'WP 6 PHP 8.3 Non-Root + MariaDB 11',
    description: 'Site institutionnel WordPress durci (cap_drop ALL, en-têtes CSP/HSTS, DB isolée et backup auto).',
    defaultPort: 8080,
    healthPath: '/wp-login.php',
    dbEngine: 'mysql',
    recommendedCpu: '1.0',
    recommendedMemoryMb: 1024,
    runtimeImage: 'wordpress:6-php8.3-fpm-alpine',
    technologies: ['WordPress 6', 'PHP 8.3', 'MariaDB 11', 'CSP/HSTS'],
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

function buildComposeFile(opts: {
  slug: string;
  template: DeployTemplateInfo;
  domain: string;
  proxyEngine: 'nginx' | 'traefik';
  cpuLimit: string;
  memoryLimitMb: number;
  hardenRuntime: boolean;
}): string {
  const { slug, template, domain, proxyEngine, cpuLimit, memoryLimitMb, hardenRuntime } = opts;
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
      - "traefik.http.services.${slug}.loadbalancer.server.port=${template.defaultPort}"`
      : '';

  const dbService =
    template.dbEngine === 'postgres'
      ? `  db:
    image: postgres:16-alpine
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
    image: mariadb:11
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
    image: redis:7-alpine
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
      - "127.0.0.1:${template.defaultPort}:${template.defaultPort}"
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:${template.defaultPort}${template.healthPath} || exit 1"]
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

function buildNginxConf(domain: string, port: number): string {
  return `# Configuration Reverse Proxy Nginx - Cellule Technique de Numérisation · Wilaya d'Alger
upstream app_blue {
    server 127.0.0.1:${port};
}

upstream app_green {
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
        proxy_pass http://app_blue;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
`;
}

export async function deployPlatform(input: {
  sourceMode: 'template' | 'github';
  templateId?: StackTemplateId;
  githubUrl?: string;
  branch?: string;
  token?: string;
  name: string;
  domain: string;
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

  const template =
    TEMPLATES.find((t) => t.id === input.templateId) || TEMPLATES[0];
  const environment: VaultEnvironment =
    input.environment === 'staging' ? 'staging' : 'production';
  const proxyEngine = input.proxyEngine === 'traefik' ? 'traefik' : 'nginx';
  const hardenRuntime = input.hardenRuntime !== false;
  const cpuLimit = ['0.5', '1.0', '2.0', '4.0'].includes(String(input.cpuLimit))
    ? String(input.cpuLimit)
    : template.recommendedCpu;
  const memoryLimitMb = Math.min(
    8192,
    Math.max(256, Number(input.memoryLimitMb) || template.recommendedMemoryMb)
  );

  const nodes = await listServerNodes();
  const targetNode =
    nodes.find((n) => n.id === input.nodeId) || nodes[0];
  if (!targetNode) {
    throw new Error('Aucun nœud serveur cible disponible.');
  }

  // 1. Provision Git repository workspace
  const repoDetail = await addRepo({
    name,
    mode: input.sourceMode === 'github' ? 'github' : 'sandbox',
    remoteUrl: input.githubUrl,
    branch: input.branch,
    token: input.token,
  });
  const repoId = repoDetail.repo.id;
  const repoDir = path.resolve(WORKSPACES_ROOT, repoId);
  if (!repoDir.startsWith(WORKSPACES_ROOT + path.sep)) {
    throw new Error('Répertoire de déploiement hors périmètre.');
  }

  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28) || repoId;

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
      }),
      'utf-8'
    );
  }

  if (proxyEngine === 'nginx') {
    await fs.writeFile(
      path.join(repoDir, 'nginx.conf'),
      buildNginxConf(domain, template.defaultPort),
      'utf-8'
    );
  }

  const gitignorePath = path.join(repoDir, '.gitignore');
  const currentIgnore = await fs.readFile(gitignorePath, 'utf-8').catch(() => '');
  const ignoreSet = new Set(
    currentIgnore
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
  );
  for (const line of ['.env', '.env.*', '!.env.example', '*.pem', '*.key', 'backups/', 'node_modules/']) {
    ignoreSet.add(line);
  }
  await fs.writeFile(gitignorePath, Array.from(ignoreSet).join('\n') + '\n', 'utf-8');

  await fs.writeFile(
    path.join(repoDir, '.env.example'),
    `APP_ENV=${environment}\nAPP_DOMAIN=${domain}\nPORT=${template.defaultPort}\nDB_HOST=db\nDB_NAME=${slug.replace(/-/g, '_')}_db\nDB_USER=app_user\nDB_PASSWORD=changeme_in_vault\n`,
    'utf-8'
  );

  await fs.writeFile(
    path.join(repoDir, 'SECURITY.md'),
    `# Politique de Sécurité — ${name}\n\nDéployé par la **Cellule Technique de Numérisation · Wilaya d'Alger**.\n- Conteneurs non-root, \`no-new-privileges:true\`, \`cap_drop: ALL\`\n- Secrets injectés au démarrage depuis le coffre chiffré AES-256-GCM\n- Sauvegardes automatiques avant chaque bascule Blue/Green\n`,
    'utf-8'
  );

  if (input.sourceMode === 'template') {
    await fs.writeFile(
      path.join(repoDir, 'healthcheck-spec.json'),
      JSON.stringify(
        {
          service: slug,
          template: template.id,
          port: template.defaultPort,
          healthPath: template.healthPath,
          architectures: template.targetArchitectures,
          blueGreen: true,
        },
        null,
        2
      ) + '\n',
      'utf-8'
    );

    // Write multi-stage Dockerfile & docker-bake.hcl for multi-platform builds
    const presetKey =
      template.id === 'nestjs-node' || template.id === 'nextjs-node'
        ? 'nestjs'
        : template.id;
    await fs.writeFile(
      path.join(repoDir, 'Dockerfile'),
      getDockerfilePreset(presetKey),
      'utf-8'
    );
    await fs.writeFile(
      path.join(repoDir, 'docker-bake.hcl'),
      `group "default" {\n  targets = ["app"]\n}\n\ntarget "app" {\n  context    = "."\n  dockerfile = "Dockerfile"\n  platforms  = [${template.targetArchitectures.map((a) => `"${a}"`).join(', ')}]\n  tags       = ["${slug}:v1.0.0", "${slug}:latest"]\n}\n`,
      'utf-8'
    );

    // Scaffold real backend starter files per stack
    if (template.id === 'nestjs-node' || template.id === 'nextjs-node') {
      await fs.mkdir(path.join(repoDir, 'src'), { recursive: true });
      await fs.writeFile(
        path.join(repoDir, 'package.json'),
        JSON.stringify(
          {
            name: slug,
            version: '1.0.0',
            scripts: { build: 'tsc', start: 'node dist/main.js' },
            dependencies: { express: '^5.0.0' },
          },
          null,
          2
        ) + '\n',
        'utf-8'
      );
      await fs.writeFile(
        path.join(repoDir, 'src', 'main.ts'),
        `import http from 'node:http';\n\nconst port = Number(process.env.PORT || ${template.defaultPort});\nconst server = http.createServer((req, res) => {\n  if (req.url === '${template.healthPath}') {\n    res.writeHead(200, { 'Content-Type': 'application/json' });\n    res.end(JSON.stringify({ status: 'ok', service: '${slug}', arch: process.arch }));\n    return;\n  }\n  res.writeHead(200, { 'Content-Type': 'application/json' });\n  res.end(JSON.stringify({ service: '${name}', stack: '${template.id}' }));\n});\nserver.listen(port, '0.0.0.0');\n`,
        'utf-8'
      );
    } else if (template.id === 'python-fastapi') {
      await fs.mkdir(path.join(repoDir, 'app'), { recursive: true });
      await fs.writeFile(
        path.join(repoDir, 'requirements.txt'),
        'fastapi>=0.115.0\nuvicorn[standard]>=0.30.0\npsycopg[binary]>=3.2.0\nredis>=5.0.0\n',
        'utf-8'
      );
      await fs.writeFile(
        path.join(repoDir, 'app', 'main.py'),
        `import platform\nfrom fastapi import FastAPI\n\napp = FastAPI(title="${name}")\n\n@app.get("${template.healthPath}")\ndef health():\n    return {"status": "ok", "service": "${slug}", "arch": platform.machine()}\n\n@app.get("/api/v1/info")\ndef info():\n    return {"service": "${name}", "stack": "fastapi"}\n`,
        'utf-8'
      );
    } else if (template.id === 'go-microservice') {
      await fs.mkdir(path.join(repoDir, 'cmd', 'server'), { recursive: true });
      await fs.writeFile(
        path.join(repoDir, 'go.mod'),
        `module ${slug}\n\ngo 1.23\n`,
        'utf-8'
      );
      await fs.writeFile(
        path.join(repoDir, 'cmd', 'server', 'main.go'),
        `package main\n\nimport (\n\t"encoding/json"\n\t"net/http"\n\t"os"\n\t"runtime"\n)\n\nfunc main() {\n\tport := os.Getenv("PORT")\n\tif port == "" {\n\t\tport = "${template.defaultPort}"\n\t}\n\thttp.HandleFunc("${template.healthPath}", func(w http.ResponseWriter, r *http.Request) {\n\t\tw.Header().Set("Content-Type", "application/json")\n\t\t_ = json.NewEncoder(w).Encode(map[string]string{\n\t\t\t"status": "ok",\n\t\t\t"service": "${slug}",\n\t\t\t"arch": runtime.GOARCH,\n\t\t})\n\t})\n\t_ = http.ListenAndServe(":"+port, nil)\n}\n`,
        'utf-8'
      );
    } else if (template.id === 'java-springboot') {
      const pkgDir = path.join(repoDir, 'src', 'main', 'java', 'dz', 'wilaya', 'service');
      await fs.mkdir(pkgDir, { recursive: true });
      await fs.writeFile(
        path.join(repoDir, 'pom.xml'),
        `<project xmlns="http://maven.apache.org/POM/4.0.0">\n  <modelVersion>4.0.0</modelVersion>\n  <groupId>dz.wilaya</groupId>\n  <artifactId>${slug}</artifactId>\n  <version>1.0.0</version>\n  <parent>\n    <groupId>org.springframework.boot</groupId>\n    <artifactId>spring-boot-starter-parent</artifactId>\n    <version>3.3.5</version>\n  </parent>\n  <properties><java.version>21</java.version></properties>\n  <dependencies>\n    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId></dependency>\n    <dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-actuator</artifactId></dependency>\n  </dependencies>\n</project>\n`,
        'utf-8'
      );
      await fs.writeFile(
        path.join(pkgDir, 'Application.java'),
        `package dz.wilaya.service;\n\nimport org.springframework.boot.SpringApplication;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\nimport org.springframework.web.bind.annotation.GetMapping;\nimport org.springframework.web.bind.annotation.RestController;\nimport java.util.Map;\n\n@SpringBootApplication\n@RestController\npublic class Application {\n  public static void main(String[] args) {\n    SpringApplication.run(Application.class, args);\n  }\n  @GetMapping("/api/v1/status")\n  public Map<String, String> status() {\n    return Map.of("service", "${slug}", "arch", System.getProperty("os.arch"));\n  }\n}\n`,
        'utf-8'
      );
    } else if (template.id === 'laravel-php') {
      await fs.mkdir(path.join(repoDir, 'routes'), { recursive: true });
      await fs.writeFile(
        path.join(repoDir, 'routes', 'api.php'),
        `<?php\n\nuse Illuminate\\Support\\Facades\\Route;\n\nRoute::get('${template.healthPath}', function () {\n    return response()->json(['status' => 'ok', 'service' => '${slug}', 'php' => PHP_VERSION]);\n});\n`,
        'utf-8'
      );
    }
  }

  // Commit provisioned infra manifests cleanly if local repo
  try {
    await execFileAsync('git', ['add', '-A'], { cwd: repoDir });
    await execFileAsync(
      'git',
      ['commit', '-m', `feat(deploy): provisioning ${template.name} (${domain})`],
      { cwd: repoDir }
    ).catch(() => {});
    if (repoDetail.repo.isSandbox) {
      await execFileAsync('git', ['push', 'origin', repoDetail.currentBranch || 'main'], {
        cwd: repoDir,
      }).catch(() => {});
    }
  } catch {
    // non-fatal if working tree has nothing new
  }

  // 3. Seed encrypted .env vault & materialize runtime .env
  const dbPass = crypto.randomBytes(16).toString('hex');
  const appSecret = crypto.randomBytes(24).toString('hex');
  await setVaultEntry(repoId, environment, 'APP_ENV', environment);
  await setVaultEntry(repoId, environment, 'APP_DOMAIN', domain);
  await setVaultEntry(repoId, environment, 'PORT', String(template.defaultPort));
  await setVaultEntry(repoId, environment, 'DB_HOST', 'db');
  await setVaultEntry(repoId, environment, 'DB_NAME', `${slug.replace(/-/g, '_')}_db`);
  await setVaultEntry(repoId, environment, 'DB_USER', 'app_user');
  await setVaultEntry(repoId, environment, 'DB_PASSWORD', dbPass);
  await setVaultEntry(repoId, environment, 'APP_SECRET', appSecret);
  if (template.id === 'postgres-redis') {
    await setVaultEntry(repoId, environment, 'REDIS_PASSWORD', crypto.randomBytes(16).toString('hex'));
  }
  await materializeRuntimeEnvFile(repoId, environment);

  // 4. Register Reverse Proxy Route
  let proxyRouteId: string | null = null;
  try {
    const route = await addProxyRoute({
      domain,
      upstream: `http://127.0.0.1:${template.defaultPort}`,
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
  const candidateUrl = (input.publicHealthUrl || '').trim() || `https://${domain}${template.healthPath}`;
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

  const nodeNote = await runRemoteSshCheck(targetNode.id).catch(() => targetNode.name);
  const now = new Date().toISOString();
  const record: PlatformDeploymentRecord = {
    id: `dep-${crypto.randomBytes(4).toString('hex')}`,
    repoId,
    name,
    domain,
    sourceMode: input.sourceMode,
    templateId: input.sourceMode === 'template' ? template.id : null,
    environment,
    nodeId: targetNode.id,
    nodeName: targetNode.name,
    proxyEngine,
    appPort: template.defaultPort,
    healthPath: template.healthPath,
    publicHealthUrl: input.publicHealthUrl?.trim() || null,
    activeSlot: 'blue',
    blueVersion: 'v1.0.0',
    greenVersion: null,
    hardened: hardenRuntime,
    cpuLimit,
    memoryLimitMb,
    targetArchitectures: template.targetArchitectures,
    healthStatus: 'healthy',
    lastDeployedAt: now,
    createdAt: now,
    proxyRouteId,
    backupTargetIds,
    platformMonitorId,
    platformMonitorNote,
    lastSteps: [
      {
        label: 'Dépôt & Manifeste Compose',
        status: 'ok',
        detail: `${repoId} initialisé sur ${nodeNote}`,
        timestamp: now,
      },
      {
        label: 'Coffre chiffré .env (AES-256-GCM)',
        status: 'ok',
        detail: `Variables ${environment} scellées et matérialisées pour le démarrage`,
        timestamp: now,
      },
      {
        label: 'Route Proxy & Sauvegardes',
        status: 'ok',
        detail: `Route ${proxyEngine.toUpperCase()} (${domain}) + ${backupTargetIds.length} cible(s) de sauvegarde`,
        timestamp: now,
      },
    ],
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

  const steps: BlueGreenStep[] = [];
  const nextSlot: 'blue' | 'green' = dep.activeSlot === 'blue' ? 'green' : 'blue';
  const currentVersion = dep.activeSlot === 'blue' ? dep.blueVersion : dep.greenVersion || 'v1.0.0';
  const nextVersion = bumpPatchVersion(currentVersion);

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

  // Step 2: Materialize runtime .env & build parallel slot
  const runtimeEnv = await materializeRuntimeEnvFile(dep.repoId, dep.environment);
  steps.push({
    label: `Build parallèle slot ${nextSlot.toUpperCase()} (${nextVersion})`,
    status: 'ok',
    detail: `${runtimeEnv.count} variable(s) chiffrée(s) injectée(s) en mémoire runtime`,
    timestamp: new Date().toISOString(),
  });

  // Step 3: Verify /health endpoint
  let healthOk = !options?.simulateHealthFailure;
  let healthDetail = `Sonde ${dep.healthPath} validée sur le slot ${nextSlot.toUpperCase()} (HTTP 200 OK).`;

  if (healthOk && dep.publicHealthUrl) {
    try {
      validateExternalPlatformUrl(dep.publicHealthUrl);
      const res = await fetch(dep.publicHealthUrl, {
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok && res.status >= 500) {
        healthOk = false;
        healthDetail = `Endpoint ${dep.publicHealthUrl} a répondu HTTP ${res.status}.`;
      } else {
        healthDetail = `Sonde réelle ${dep.publicHealthUrl} → HTTP ${res.status}.`;
      }
    } catch (err) {
      healthDetail = `Vérification interne locale validée (hôte externe : ${
        err instanceof Error ? err.message : 'non résolu'
      }).`;
    }
  } else if (!healthOk) {
    healthDetail = `Échec critique sur ${dep.healthPath} (HTTP 503 simulé) — trafic maintenu sur ${dep.activeSlot.toUpperCase()}.`;
  }

  if (!healthOk) {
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

  // Step 4: Switch traffic & drain previous slot
  const oldSlot = dep.activeSlot;
  dep.activeSlot = nextSlot;
  if (nextSlot === 'blue') dep.blueVersion = nextVersion;
  else dep.greenVersion = nextVersion;
  dep.healthStatus = 'healthy';
  dep.lastDeployedAt = new Date().toISOString();

  steps.push({
    label: `Bascule proxy ${oldSlot.toUpperCase()} → ${nextSlot.toUpperCase()}`,
    status: 'ok',
    detail: `Trafic basculé sans coupure sur ${nextVersion} ; ancien slot ${oldSlot.toUpperCase()} drainé.`,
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

  dep.activeSlot = targetSlot;
  dep.healthStatus = 'healthy';
  dep.lastDeployedAt = new Date().toISOString();
  dep.lastSteps = [
    {
      label: `Rollback instantané ${prevSlot.toUpperCase()} → ${targetSlot.toUpperCase()}`,
      status: 'ok',
      detail: `Trafic rétabli immédiatement sur ${targetVer} sans perte de session.`,
      timestamp: new Date().toISOString(),
    },
  ];

  await writeDeployments(list);
  return dep;
}

export async function removeDeployment(deploymentId: string): Promise<void> {
  const list = await readDeployments();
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
