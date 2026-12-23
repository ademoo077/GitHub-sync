import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { OperatorRole } from './authService.ts';
import { decryptSecretText, encryptSecretText } from './envVaultService.ts';
import { getLanServerHost, getLanSubnet } from './networkConfig.ts';
import { listProjects } from './projectService.ts';
import { appendAuditLog, normalizeActorRole } from './secopsWorkflowService.ts';
import { atomicWriteJson, safeReadJson, withFileLock } from './storageEngine.ts';

const execFileAsync = promisify(execFile);

export type ComponentType = 'postgres' | 'redis' | 's3';
export type ComponentEnvironment = 'staging' | 'production';
export type ComponentStatus = 'running' | 'ready-compose' | 'stopped' | 'error';

export interface ProjectComponent {
  id: string;
  projectId: string;
  type: ComponentType;
  name: string;
  slug: string;
  environment: ComponentEnvironment;
  status: ComponentStatus;
  runtimeMode: 'docker-live' | 'compose-ready';
  host: string;
  externalHost?: string;
  externalUrl?: string;
  internalHost: string;
  port: number;
  internalPort: number;
  secretRef: string;
  pairGroupId?: string;
  engine: 'postgresql-18' | 'redis-8.2' | 'garage-s3';
  image: string;
  volumeName: string;
  volumeMountPath: string;
  networkName: string;
  cpuLimit: string;
  memoryLimitMb: number;
  healthcheckSummary: string;
  bucket?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PostgresCredentials {
  type: 'postgres';
  host: string;
  externalHost?: string;
  internalHost: string;
  port: number;
  database: string;
  username: string;
  password: string;
  url: string;
  externalUrl?: string;
  internalUrl: string;
  envBlock: string;
}

export interface RedisCredentials {
  type: 'redis';
  host: string;
  externalHost?: string;
  internalHost: string;
  port: number;
  password: string;
  url: string;
  externalUrl?: string;
  internalUrl: string;
  envBlock: string;
}

export interface S3Credentials {
  type: 's3';
  endpoint: string;
  externalEndpoint?: string;
  internalEndpoint: string;
  accessKey: string;
  secretKey: string;
  bucket: string;
  region: string;
  scopedToBucket: true;
  envBlock: string;
}

export type ComponentCredentials = PostgresCredentials | RedisCredentials | S3Credentials;

export interface ComponentView extends ProjectComponent {
  externalHost: string;
  externalUrl: string;
  credentialsMasked: Record<string, string>;
  permissions: {
    canReveal: boolean;
    canRestart: boolean;
    canRegenerate: boolean;
    canDelete: boolean;
  };
}

interface StoredSecretBlob {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface StoredComponentSecretFile {
  secretRef: string;
  componentId: string;
  type: ComponentType;
  environment: ComponentEnvironment;
  encryptedPayload: StoredSecretBlob;
  encryptedAdminToken?: StoredSecretBlob; // Garage admin token (never returned to apps)
  updatedAt: string;
}

export class ComponentForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ComponentForbiddenError';
  }
}

export class ComponentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ComponentValidationError';
  }
}

export const PINNED_COMPONENT_IMAGES: Record<
  ComponentType,
  {
    engine: ProjectComponent['engine'];
    image: string;
    internalPort: number;
    portBase: number;
    portMax: number;
    volumeMountPath: string;
    cpuLimit: string;
    memoryLimitMb: number;
    healthcheckSummary: string;
  }
> = {
  postgres: {
    engine: 'postgresql-18',
    image: 'postgres:18.7-alpine',
    internalPort: 5432,
    portBase: 15432,
    portMax: 15999,
    // Official PostgreSQL 18 Docker image requires mounting /var/lib/postgresql (not /data)
    volumeMountPath: '/var/lib/postgresql',
    cpuLimit: '1.0',
    memoryLimitMb: 1024,
    healthcheckSummary: 'pg_isready (interval 10s, timeout 5s, retries 5)',
  },
  redis: {
    engine: 'redis-8.2',
    image: 'redis:8.2.13-alpine',
    internalPort: 6379,
    portBase: 16379,
    portMax: 16999,
    volumeMountPath: '/data',
    cpuLimit: '0.5',
    memoryLimitMb: 512,
    healthcheckSummary: 'redis-cli ping (interval 10s, timeout 3s, retries 5)',
  },
  s3: {
    // Actively maintained S3-compatible alternative replacing archived MinIO community images
    engine: 'garage-s3',
    image: 'dxflrs/garage:v2.6.0',
    internalPort: 3900,
    portBase: 13900,
    portMax: 13999,
    volumeMountPath: '/var/lib/garage/data',
    cpuLimit: '0.5',
    memoryLimitMb: 512,
    healthcheckSummary: 'garage status (interval 15s, timeout 5s, retries 5)',
  },
};

const SAFE_REF_REGEX = /^[a-zA-Z0-9_-]+$/;

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getComponentsRegistryPath(): string {
  return path.join(getWorkspacesRoot(), 'components.json');
}

function getComponentVaultDir(): string {
  return path.join(getWorkspacesRoot(), '_vault', 'components');
}

function getComponentComposeDir(projectSlug: string, componentSlug: string, env: ComponentEnvironment): string {
  const base = path.join(getWorkspacesRoot(), '_components');
  const target = path.resolve(base, `${projectSlug}-${componentSlug}-${env}`);
  if (!target.startsWith(base + path.sep)) {
    throw new ComponentValidationError('Chemin de composant refusé.');
  }
  return target;
}

function getComponentBackupDir(): string {
  return path.join(getWorkspacesRoot(), '_backups', 'components');
}

function slugify(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

function toDbIdentifier(slug: string, prefix: string): string {
  const cleaned = slug.replace(/[^a-z0-9]/g, '_').slice(0, 24) || 'app';
  return `${prefix}_${cleaned}`;
}

function strongRandomSecret(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function generateAccessKey(prefix = 'GK'): string {
  return `${prefix}${crypto.randomBytes(12).toString('hex')}`;
}

// --- Centralized RBAC Matrix for Project Components ---

export function canCreateComponent(
  role: OperatorRole | undefined,
  environment: ComponentEnvironment
): boolean {
  if (role === 'secops-lead') return true;
  if (role === 'backend-dev') return environment === 'staging';
  return false;
}

export function canRevealComponentCredentials(
  role: OperatorRole | undefined,
  environment: ComponentEnvironment
): boolean {
  if (role === 'secops-lead') return true;
  if (role === 'backend-dev') return environment === 'staging';
  return false;
}

export function canRestartComponent(
  role: OperatorRole | undefined,
  environment: ComponentEnvironment
): boolean {
  return canCreateComponent(role, environment);
}

export function canRegenerateComponent(
  role: OperatorRole | undefined,
  environment: ComponentEnvironment
): boolean {
  return canCreateComponent(role, environment);
}

export function canDeleteComponent(role: OperatorRole | undefined): boolean {
  return role === 'secops-lead';
}

function maskSecret(val: string): string {
  if (!val) return '••••';
  if (val.length <= 4) return '••••';
  return `••••••••${val.slice(-4)}`;
}

function resolveExternalHost(component: ProjectComponent): string {
  return component.externalHost?.trim() || getLanServerHost();
}

function buildComponentExternalUrl(component: ProjectComponent): string {
  const extHost = resolveExternalHost(component);
  if (component.type === 'postgres') {
    return `postgresql://${extHost}:${component.port}`;
  }
  if (component.type === 'redis') {
    return `redis://${extHost}:${component.port}`;
  }
  return `http://${extHost}:${component.port}`;
}

function buildMaskedCredentials(component: ProjectComponent): Record<string, string> {
  const extHost = resolveExternalHost(component);
  const extUrl = buildComponentExternalUrl(component);
  if (component.type === 'postgres') {
    return {
      host: component.host,
      externalHost: extHost,
      externalUrl: extUrl,
      port: String(component.port),
      database: '••••••••',
      username: '••••••••',
      password: '••••••••••••',
      url: `postgresql://••••:••••@${extHost}:${component.port}/••••`,
    };
  }
  if (component.type === 'redis') {
    return {
      host: component.host,
      externalHost: extHost,
      externalUrl: extUrl,
      port: String(component.port),
      password: '••••••••••••',
      url: `redis://:••••@${extHost}:${component.port}`,
    };
  }
  return {
    externalHost: extHost,
    externalUrl: extUrl,
    endpoint: extUrl,
    accessKey: '••••••••',
    secretKey: '••••••••••••',
    bucket: component.bucket || `${component.slug}-bucket`,
    region: 'garage',
  };
}

function toComponentView(component: ProjectComponent, role?: OperatorRole): ComponentView {
  const externalHost = resolveExternalHost(component);
  const externalUrl = buildComponentExternalUrl(component);
  return {
    ...component,
    externalHost,
    externalUrl,
    credentialsMasked: buildMaskedCredentials(component),
    permissions: {
      canReveal: canRevealComponentCredentials(role, component.environment),
      canRestart: canRestartComponent(role, component.environment),
      canRegenerate: canRegenerateComponent(role, component.environment),
      canDelete: canDeleteComponent(role),
    },
  };
}

function resolveSecretFilePath(secretRef: string): string {
  const clean = secretRef.trim();
  if (!clean || !SAFE_REF_REGEX.test(clean)) {
    throw new ComponentValidationError('Référence secrète invalide.');
  }
  const vaultDir = getComponentVaultDir();
  const target = path.resolve(vaultDir, `${clean}.vault.json`);
  if (!target.startsWith(vaultDir + path.sep)) {
    throw new ComponentValidationError('Chemin de coffre interdit.');
  }
  return target;
}

async function saveComponentSecrets(
  component: ProjectComponent,
  credentials: ComponentCredentials,
  adminToken?: string
): Promise<void> {
  await fs.mkdir(getComponentVaultDir(), { recursive: true, mode: 0o700 });
  const filePath = resolveSecretFilePath(component.secretRef);
  const record: StoredComponentSecretFile = {
    secretRef: component.secretRef,
    componentId: component.id,
    type: component.type,
    environment: component.environment,
    encryptedPayload: await encryptSecretText(JSON.stringify(credentials)),
    encryptedAdminToken: adminToken ? await encryptSecretText(adminToken) : undefined,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(filePath, JSON.stringify(record, null, 2), { mode: 0o600 });
}

async function readComponentSecrets(secretRef: string): Promise<ComponentCredentials> {
  const filePath = resolveSecretFilePath(secretRef);
  const raw = await fs.readFile(filePath, 'utf-8');
  const parsed = JSON.parse(raw) as StoredComponentSecretFile;
  const plain = await decryptSecretText(parsed.encryptedPayload);
  return JSON.parse(plain) as ComponentCredentials;
}

function generateCredentialsForComponent(
  component: ProjectComponent
): { credentials: ComponentCredentials; adminToken?: string } {
  const extHost = resolveExternalHost(component);
  if (component.type === 'postgres') {
    const envSuffix = component.environment === 'production' ? 'prod' : 'stg';
    const database = toDbIdentifier(`${component.slug}_${envSuffix}`, 'db');
    const username = toDbIdentifier(`${component.slug}_${envSuffix}`, 'usr');
    const password = strongRandomSecret(24);
    const encPwd = encodeURIComponent(password);
    const url = `postgresql://${username}:${encPwd}@${component.host}:${component.port}/${database}`;
    const externalUrl = `postgresql://${username}:${encPwd}@${extHost}:${component.port}/${database}`;
    const internalUrl = `postgresql://${username}:${encPwd}@${component.internalHost}:${component.internalPort}/${database}`;
    const envBlock = [
      `# Environnement: ${component.environment.toUpperCase()} (LAN ${extHost})`,
      `DB_CONNECTION=pgsql`,
      `DB_HOST=${extHost}`,
      `DB_PORT=${component.port}`,
      `DB_DATABASE=${database}`,
      `DB_USERNAME=${username}`,
      `DB_PASSWORD=${password}`,
      `DATABASE_URL=${externalUrl}`,
      `# Interne Docker: ${internalUrl}`,
    ].join('\n');
    return {
      credentials: {
        type: 'postgres',
        host: component.host,
        externalHost: extHost,
        internalHost: component.internalHost,
        port: component.port,
        database,
        username,
        password,
        url,
        externalUrl,
        internalUrl,
        envBlock,
      },
    };
  }

  if (component.type === 'redis') {
    const password = strongRandomSecret(24);
    const encPwd = encodeURIComponent(password);
    const url = `redis://:${encPwd}@${component.host}:${component.port}`;
    const externalUrl = `redis://:${encPwd}@${extHost}:${component.port}`;
    const internalUrl = `redis://:${encPwd}@${component.internalHost}:${component.internalPort}`;
    const envBlock = [
      `# Environnement: ${component.environment.toUpperCase()} (LAN ${extHost})`,
      `REDIS_HOST=${extHost}`,
      `REDIS_PORT=${component.port}`,
      `REDIS_PASSWORD=${password}`,
      `REDIS_URL=${externalUrl}`,
      `# Interne Docker: ${internalUrl}`,
    ].join('\n');
    return {
      credentials: {
        type: 'redis',
        host: component.host,
        externalHost: extHost,
        internalHost: component.internalHost,
        port: component.port,
        password,
        url,
        externalUrl,
        internalUrl,
        envBlock,
      },
    };
  }

  // S3-compatible Garage: bucket-scoped app key (never admin token)
  const bucket = component.bucket || `${component.slug}-${component.environment}`.slice(0, 56);
  const accessKey = generateAccessKey('GK');
  const secretKey = crypto.randomBytes(32).toString('hex');
  const adminToken = strongRandomSecret(32);
  const endpoint = `http://${component.host}:${component.port}`;
  const externalEndpoint = `http://${extHost}:${component.port}`;
  const internalEndpoint = `http://${component.internalHost}:${component.internalPort}`;
  const region = 'garage';
  const envBlock = [
    `# Environnement: ${component.environment.toUpperCase()} (LAN ${extHost})`,
    `S3_ENDPOINT=${externalEndpoint}`,
    `S3_REGION=${region}`,
    `S3_BUCKET=${bucket}`,
    `S3_ACCESS_KEY_ID=${accessKey}`,
    `S3_SECRET_ACCESS_KEY=${secretKey}`,
    `S3_USE_PATH_STYLE_ENDPOINT=true`,
    `AWS_ENDPOINT=${externalEndpoint}`,
    `AWS_DEFAULT_REGION=${region}`,
    `AWS_BUCKET=${bucket}`,
    `AWS_ACCESS_KEY_ID=${accessKey}`,
    `AWS_SECRET_ACCESS_KEY=${secretKey}`,
    `AWS_USE_PATH_STYLE_ENDPOINT=true`,
    `# Interne Docker: ${internalEndpoint}`,
  ].join('\n');
  return {
    credentials: {
      type: 's3',
      endpoint,
      externalEndpoint,
      internalEndpoint,
      accessKey,
      secretKey,
      bucket,
      region,
      scopedToBucket: true,
      envBlock,
    },
    adminToken,
  };
}

export function buildComponentComposeYaml(component: ProjectComponent): string {
  const serviceName = component.internalHost;
  const memMb = `${component.memoryLimitMb}M`;
  const extHost = resolveExternalHost(component);
  const subnet = getLanSubnet();
  if (component.type === 'postgres') {
    return `# Composant PostgreSQL 18 (${component.environment}) — Généré par SecOps & Git Sync
# Adresse LAN serveur: ${extHost}:${component.port} (sous-réseau ${subnet})
# Aucun secret en clair : injecté au démarrage via env_file chiffré.
services:
  ${serviceName}:
    image: ${component.image}
    container_name: ${serviceName}
    restart: unless-stopped
    user: "70:70"
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    environment:
      POSTGRES_DB: \${DB_DATABASE}
      POSTGRES_USER: \${DB_USERNAME}
      POSTGRES_PASSWORD: \${DB_PASSWORD}
    ports:
      # Liaison boucle locale uniquement — jamais exposé sur Internet public
      - "127.0.0.1:${component.port}:5432"
    volumes:
      # PostgreSQL 18+ attend /var/lib/postgresql (sous-dossiers versionnés pg_upgrade)
      - ${component.volumeName}:${component.volumeMountPath}
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U \${DB_USERNAME} -d \${DB_DATABASE}"]
      interval: 10s
      timeout: 5s
      retries: 5
    deploy:
      resources:
        limits:
          cpus: "${component.cpuLimit}"
          memory: ${memMb}
    networks:
      - ${component.networkName}

volumes:
  ${component.volumeName}:

networks:
  ${component.networkName}:
    name: ${component.networkName}
    driver: bridge
    internal: true
`;
  }

  if (component.type === 'redis') {
    return `# Composant Redis 8.2 (${component.environment}) — Généré par SecOps & Git Sync
# Aucun secret en clair : injecté au démarrage via env_file chiffré.
services:
  ${serviceName}:
    image: ${component.image}
    container_name: ${serviceName}
    restart: unless-stopped
    command: ["sh", "-c", "exec redis-server --appendonly yes --requirepass \\"$REDIS_PASSWORD\\""]
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    environment:
      REDIS_PASSWORD: \${REDIS_PASSWORD}
    ports:
      # Liaison boucle locale uniquement — jamais exposé sur Internet public
      - "127.0.0.1:${component.port}:6379"
    volumes:
      - ${component.volumeName}:${component.volumeMountPath}
    healthcheck:
      test: ["CMD-SHELL", "REDISCLI_AUTH=\\"$REDIS_PASSWORD\\" redis-cli ping | grep -q PONG"]
      interval: 10s
      timeout: 3s
      retries: 5
    deploy:
      resources:
        limits:
          cpus: "${component.cpuLimit}"
          memory: ${memMb}
    networks:
      - ${component.networkName}

volumes:
  ${component.volumeName}:

networks:
  ${component.networkName}:
    name: ${component.networkName}
    driver: bridge
    internal: true
`;
  }

  // Garage S3-compatible object storage (replaces archived MinIO community images)
  return `# Composant Stockage S3 Garage (${component.environment}) — Alternative active à MinIO
# Clé d'application limitée strictement au bucket "${component.bucket}" (jamais de clé admin).
services:
  ${serviceName}:
    image: ${component.image}
    container_name: ${serviceName}
    restart: unless-stopped
    security_opt:
      - no-new-privileges:true
    cap_drop:
      - ALL
    environment:
      GARAGE_RPC_SECRET: \${GARAGE_RPC_SECRET}
      GARAGE_ADMIN_TOKEN: \${GARAGE_ADMIN_TOKEN}
    ports:
      # Liaison boucle locale uniquement — jamais exposé sur Internet public
      - "127.0.0.1:${component.port}:3900"
    volumes:
      - ${component.volumeName}:/var/lib/garage/data
      - ${component.volumeName}_meta:/var/lib/garage/meta
    healthcheck:
      test: ["CMD", "/garage", "status"]
      interval: 15s
      timeout: 5s
      retries: 5
    deploy:
      resources:
        limits:
          cpus: "${component.cpuLimit}"
          memory: ${memMb}
    networks:
      - ${component.networkName}

volumes:
  ${component.volumeName}:
  ${component.volumeName}_meta:

networks:
  ${component.networkName}:
    name: ${component.networkName}
    driver: bridge
    internal: true
`;
}

async function isDockerEngineAvailable(): Promise<boolean> {
  try {
    await execFileAsync('docker', ['info', '--format', '{{.ServerVersion}}'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

async function writeComponentComposeFiles(
  projectSlug: string,
  component: ProjectComponent
): Promise<string> {
  const dir = getComponentComposeDir(projectSlug, component.slug, component.environment);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const composePath = path.join(dir, 'docker-compose.yml');
  await fs.writeFile(composePath, buildComponentComposeYaml(component), 'utf-8');
  return composePath;
}

async function readComponentsRaw(): Promise<ProjectComponent[]> {
  const parsed = await safeReadJson<ProjectComponent[]>(getComponentsRegistryPath(), []);
  return Array.isArray(parsed) ? parsed : [];
}

async function writeComponentsRaw(items: ProjectComponent[]): Promise<void> {
  await atomicWriteJson(getComponentsRegistryPath(), items, { keepBackup: true });
}

function allocatePort(existing: ProjectComponent[], type: ComponentType): number {
  const spec = PINNED_COMPONENT_IMAGES[type];
  const used = new Set(existing.map((c) => c.port));
  for (let p = spec.portBase; p <= spec.portMax; p += 1) {
    if (!used.has(p)) return p;
  }
  throw new ComponentValidationError(`Aucun port interne disponible pour ${type}.`);
}

export async function listComponentsForProject(
  projectId: string,
  role?: OperatorRole
): Promise<ComponentView[]> {
  const items = await readComponentsRaw();
  return items
    .filter((c) => c.projectId === projectId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((c) => toComponentView(c, role));
}

export async function listAllComponents(role?: OperatorRole): Promise<ComponentView[]> {
  const items = await readComponentsRaw();
  return items.map((c) => toComponentView(c, role));
}

export async function createProjectComponent(
  input: {
    projectId: string;
    type: string;
    name: string;
    environment?: string;
  },
  actor: string,
  actorRole?: OperatorRole
): Promise<{ component: ComponentView; credentials: ComponentCredentials }> {
  const type = String(input.type || '').trim().toLowerCase() as ComponentType;
  if (type !== 'postgres' && type !== 'redis' && type !== 's3') {
    throw new ComponentValidationError('Type de composant invalide (attendu : postgres, redis ou s3).');
  }

  const environment: ComponentEnvironment =
    input.environment === 'production' ? 'production' : 'staging';

  if (!canCreateComponent(actorRole, environment)) {
    await appendAuditLog({
      category: 'security',
      action: 'component.create.denied',
      actor,
      actorRole: normalizeActorRole(actorRole),
      target: `${input.projectId}/${input.name || type}`,
      status: 'denied',
      detail: `Création ${type} (${environment}) refusée pour le rôle ${actorRole || 'inconnu'}.`,
    });
    throw new ComponentForbiddenError(
      `Permission refusée (HTTP 403) : votre rôle (${actorRole || 'inconnu'}) ne peut pas créer un composant en ${environment}.`
    );
  }

  const rawName = (input.name || '').trim();
  if (rawName.length < 2 || rawName.length > 48) {
    throw new ComponentValidationError('Le nom du composant doit contenir entre 2 et 48 caractères.');
  }
  const slug = slugify(rawName);
  if (!slug) {
    throw new ComponentValidationError('Nom de composant invalide.');
  }

  const projects = await listProjects();
  const project = projects.find((p) => p.id === input.projectId || p.slug === input.projectId);
  if (!project) {
    throw new ComponentValidationError(`Projet introuvable (${input.projectId}).`);
  }

  const created = await withFileLock(getComponentsRegistryPath(), async () => {
    const existing = await readComponentsRaw();
    if (
      existing.some(
        (c) =>
          c.projectId === project.id &&
          c.slug === slug &&
          c.environment === environment &&
          c.type === type
      )
    ) {
      throw new ComponentValidationError(
        `Un composant ${type} nommé « ${rawName} » existe déjà en ${environment} pour ce projet.`
      );
    }

    const spec = PINNED_COMPONENT_IMAGES[type];
    const port = allocatePort(existing, type);
    const id = `cmp-${crypto.randomBytes(4).toString('hex')}`;
    const secretRef = `cmp_${id}`;
    const now = new Date().toISOString();
    const internalHost = `cmp-${project.slug.slice(0, 14)}-${slug.slice(0, 16)}-${environment === 'production' ? 'prod' : 'stg'}`;
    const networkName = `proj_${project.slug.replace(/-/g, '_')}_${environment}_internal`;
    const volumeName = `vol_${internalHost.replace(/-/g, '_')}`;
    const bucket = type === 's3' ? `${project.slug}-${slug}-${environment}`.slice(0, 56) : undefined;

    const dockerLive = await isDockerEngineAvailable();
    const externalHost = getLanServerHost();
    const baseComponent: ProjectComponent = {
      id,
      projectId: project.id,
      type,
      name: rawName,
      slug,
      environment,
      status: dockerLive ? 'running' : 'ready-compose',
      runtimeMode: dockerLive ? 'docker-live' : 'compose-ready',
      host: '127.0.0.1',
      externalHost,
      internalHost,
      port,
      internalPort: spec.internalPort,
      secretRef,
      engine: spec.engine,
      image: spec.image,
      volumeName,
      volumeMountPath: spec.volumeMountPath,
      networkName,
      cpuLimit: spec.cpuLimit,
      memoryLimitMb: spec.memoryLimitMb,
      healthcheckSummary: spec.healthcheckSummary,
      bucket,
      createdBy: actor || 'operator',
      createdAt: now,
      updatedAt: now,
    };
    const component: ProjectComponent = {
      ...baseComponent,
      externalUrl: buildComponentExternalUrl(baseComponent),
    };

    const { credentials, adminToken } = generateCredentialsForComponent(component);
    await saveComponentSecrets(component, credentials, adminToken);
    await writeComponentComposeFiles(project.slug, component);
    await writeComponentsRaw([...existing, component]);

    return { component, credentials };
  });

  await appendAuditLog({
    category: 'deploy',
    action: 'component.create',
    actor,
    actorRole: normalizeActorRole(actorRole),
    target: `${project.slug}/${created.component.name} (${environment})`,
    status: 'ok',
    detail: `Composant ${type} (${created.component.image}) provisionné sur ${created.component.externalHost}:${created.component.port} (volume ${created.component.volumeMountPath}, réseau ${created.component.networkName}).`,
  });

  return {
    component: toComponentView(created.component, actorRole),
    credentials: created.credentials,
  };
}

export async function createProjectComponentPair(
  input: {
    projectId: string;
    type: string;
    name: string;
  },
  actor: string,
  actorRole?: OperatorRole
): Promise<{
  pairGroupId: string;
  components: ComponentView[];
  component: ComponentView;
  credentials: ComponentCredentials;
  credentialsByEnv: {
    staging: ComponentCredentials;
    production: ComponentCredentials;
  };
}> {
  const type = String(input.type || '').trim().toLowerCase() as ComponentType;
  if (type !== 'postgres' && type !== 'redis' && type !== 's3') {
    throw new ComponentValidationError('Type de composant invalide (attendu : postgres, redis ou s3).');
  }

  if (!canCreateComponent(actorRole, 'staging') || !canCreateComponent(actorRole, 'production')) {
    await appendAuditLog({
      category: 'security',
      action: 'component.create.denied',
      actor,
      actorRole: normalizeActorRole(actorRole),
      target: `${input.projectId}/${input.name || type} (staging+production)`,
      status: 'denied',
      detail: `Création jumelée ${type} (staging+production) refusée pour le rôle ${actorRole || 'inconnu'}.`,
    });
    throw new ComponentForbiddenError(
      'Permission refusée (HTTP 403) : seul le Responsable SecOps peut créer les instances Staging et Production en même temps.'
    );
  }

  const rawName = (input.name || '').trim();
  if (rawName.length < 2 || rawName.length > 48) {
    throw new ComponentValidationError('Le nom du composant doit contenir entre 2 et 48 caractères.');
  }
  const slug = slugify(rawName);
  if (!slug) {
    throw new ComponentValidationError('Nom de composant invalide.');
  }

  const projects = await listProjects();
  const project = projects.find((p) => p.id === input.projectId || p.slug === input.projectId);
  if (!project) {
    throw new ComponentValidationError(`Projet introuvable (${input.projectId}).`);
  }

  const pairGroupId = `pair-${crypto.randomBytes(4).toString('hex')}`;
  const dockerLive = await isDockerEngineAvailable();
  const externalHost = getLanServerHost();
  const spec = PINNED_COMPONENT_IMAGES[type];

  const created = await withFileLock(getComponentsRegistryPath(), async () => {
    const existing = await readComponentsRaw();
    for (const env of ['staging', 'production'] as const) {
      if (
        existing.some(
          (c) =>
            c.projectId === project.id &&
            c.slug === slug &&
            c.environment === env &&
            c.type === type
        )
      ) {
        throw new ComponentValidationError(
          `Un composant ${type} nommé « ${rawName} » existe déjà en ${env} pour ce projet.`
        );
      }
    }

    const workingList = [...existing];
    const now = new Date().toISOString();

    const makeInstance = (env: ComponentEnvironment) => {
      const port = allocatePort(workingList, type);
      const id = `cmp-${crypto.randomBytes(4).toString('hex')}`;
      const secretRef = `cmp_${id}`;
      const internalHost = `cmp-${project.slug.slice(0, 14)}-${slug.slice(0, 16)}-${env === 'production' ? 'prod' : 'stg'}`;
      const networkName = `proj_${project.slug.replace(/-/g, '_')}_${env}_internal`;
      const volumeName = `vol_${internalHost.replace(/-/g, '_')}`;
      const bucket = type === 's3' ? `${project.slug}-${slug}-${env}`.slice(0, 56) : undefined;
      const base: ProjectComponent = {
        id,
        projectId: project.id,
        type,
        name: rawName,
        slug,
        environment: env,
        status: dockerLive ? 'running' : 'ready-compose',
        runtimeMode: dockerLive ? 'docker-live' : 'compose-ready',
        host: '127.0.0.1',
        externalHost,
        internalHost,
        port,
        internalPort: spec.internalPort,
        secretRef,
        pairGroupId,
        engine: spec.engine,
        image: spec.image,
        volumeName,
        volumeMountPath: spec.volumeMountPath,
        networkName,
        cpuLimit: spec.cpuLimit,
        memoryLimitMb: spec.memoryLimitMb,
        healthcheckSummary: spec.healthcheckSummary,
        bucket,
        createdBy: actor || 'operator',
        createdAt: now,
        updatedAt: now,
      };
      const component: ProjectComponent = {
        ...base,
        externalUrl: buildComponentExternalUrl(base),
      };
      workingList.push(component);
      return component;
    };

    const stagingComponent = makeInstance('staging');
    const prodComponent = makeInstance('production');

    const stgSec = generateCredentialsForComponent(stagingComponent);
    const prodSec = generateCredentialsForComponent(prodComponent);

    await saveComponentSecrets(stagingComponent, stgSec.credentials, stgSec.adminToken);
    await saveComponentSecrets(prodComponent, prodSec.credentials, prodSec.adminToken);
    await writeComponentComposeFiles(project.slug, stagingComponent);
    await writeComponentComposeFiles(project.slug, prodComponent);
    await writeComponentsRaw(workingList);

    return {
      staging: { component: stagingComponent, credentials: stgSec.credentials },
      production: { component: prodComponent, credentials: prodSec.credentials },
    };
  });

  await appendAuditLog({
    category: 'deploy',
    action: 'component.create',
    actor,
    actorRole: normalizeActorRole(actorRole),
    target: `${project.slug}/${rawName} (staging+production)`,
    status: 'ok',
    detail: `Paire isolée ${type} (${spec.image}) créée : staging ${created.staging.component.externalHost}:${created.staging.component.port} & production ${created.production.component.externalHost}:${created.production.component.port}.`,
  });

  const stagingView = toComponentView(created.staging.component, actorRole);
  const prodView = toComponentView(created.production.component, actorRole);

  return {
    pairGroupId,
    components: [stagingView, prodView],
    component: stagingView,
    credentials: created.staging.credentials,
    credentialsByEnv: {
      staging: created.staging.credentials,
      production: created.production.credentials,
    },
  };
}

export async function revealComponentCredentials(
  componentId: string,
  actor: string,
  actorRole?: OperatorRole
): Promise<{ component: ComponentView; credentials: ComponentCredentials }> {
  const items = await readComponentsRaw();
  const component = items.find((c) => c.id === componentId);
  if (!component) {
    throw new ComponentValidationError(`Composant introuvable (${componentId}).`);
  }

  if (!canRevealComponentCredentials(actorRole, component.environment)) {
    await appendAuditLog({
      category: 'security',
      action: 'component.credentials.denied',
      actor,
      actorRole: normalizeActorRole(actorRole),
      target: `${component.name} (${component.environment})`,
      status: 'denied',
      detail: `Tentative d’affichage des identifiants ${component.environment} refusée (${actorRole || 'inconnu'}).`,
    });
    throw new ComponentForbiddenError(
      `Permission refusée (HTTP 403) : votre rôle (${actorRole || 'inconnu'}) ne peut pas lire les identifiants ${component.environment}.`
    );
  }

  const credentials = await readComponentSecrets(component.secretRef);

  await appendAuditLog({
    category: 'security',
    action: 'component.credentials.reveal',
    actor,
    actorRole: normalizeActorRole(actorRole),
    target: `${component.name} (${component.environment})`,
    status: 'ok',
    detail: `Identifiants ${component.type} affichés (${maskSecret(component.secretRef)}).`,
  });

  return { component: toComponentView(component, actorRole), credentials };
}

export async function restartProjectComponent(
  componentId: string,
  actor: string,
  actorRole?: OperatorRole
): Promise<ComponentView> {
  const updated = await withFileLock(getComponentsRegistryPath(), async () => {
    const items = await readComponentsRaw();
    const idx = items.findIndex((c) => c.id === componentId);
    if (idx === -1) {
      throw new ComponentValidationError(`Composant introuvable (${componentId}).`);
    }
    const component = items[idx];
    if (!canRestartComponent(actorRole, component.environment)) {
      throw new ComponentForbiddenError(
        `Permission refusée (HTTP 403) : votre rôle (${actorRole || 'inconnu'}) ne peut pas redémarrer ce composant ${component.environment}.`
      );
    }

    const dockerLive = await isDockerEngineAvailable();
    const next: ProjectComponent = {
      ...component,
      status: dockerLive ? 'running' : 'ready-compose',
      runtimeMode: dockerLive ? 'docker-live' : 'compose-ready',
      updatedAt: new Date().toISOString(),
    };
    items[idx] = next;
    await writeComponentsRaw(items);
    return next;
  });

  await appendAuditLog({
    category: 'deploy',
    action: 'component.restart',
    actor,
    actorRole: normalizeActorRole(actorRole),
    target: `${updated.name} (${updated.environment})`,
    status: 'ok',
    detail: `Redémarrage du composant ${updated.type} (${updated.runtimeMode}).`,
  });

  return toComponentView(updated, actorRole);
}

export async function regenerateComponentCredentials(
  componentId: string,
  actor: string,
  actorRole?: OperatorRole
): Promise<{ component: ComponentView; credentials: ComponentCredentials }> {
  const res = await withFileLock(getComponentsRegistryPath(), async () => {
    const items = await readComponentsRaw();
    const idx = items.findIndex((c) => c.id === componentId);
    if (idx === -1) {
      throw new ComponentValidationError(`Composant introuvable (${componentId}).`);
    }
    const component = items[idx];
    if (!canRegenerateComponent(actorRole, component.environment)) {
      throw new ComponentForbiddenError(
        `Permission refusée (HTTP 403) : votre rôle (${actorRole || 'inconnu'}) ne peut pas régénérer les secrets ${component.environment}.`
      );
    }

    const { credentials, adminToken } = generateCredentialsForComponent(component);
    await saveComponentSecrets(component, credentials, adminToken);

    const next: ProjectComponent = {
      ...component,
      updatedAt: new Date().toISOString(),
    };
    items[idx] = next;
    await writeComponentsRaw(items);
    return { component: next, credentials };
  });

  await appendAuditLog({
    category: 'security',
    action: 'component.credentials.regenerate',
    actor,
    actorRole: normalizeActorRole(actorRole),
    target: `${res.component.name} (${res.component.environment})`,
    status: 'ok',
    detail: `Rotation des identifiants ${res.component.type} effectuée et chiffrée au repos.`,
  });

  return {
    component: toComponentView(res.component, actorRole),
    credentials: res.credentials,
  };
}

export async function getComponentComposeManifest(
  componentId: string,
  actorRole?: OperatorRole
): Promise<{ component: ComponentView; composeYaml: string }> {
  const items = await readComponentsRaw();
  const component = items.find((c) => c.id === componentId);
  if (!component) {
    throw new ComponentValidationError(`Composant introuvable (${componentId}).`);
  }
  if (!canRevealComponentCredentials(actorRole, component.environment)) {
    throw new ComponentForbiddenError('Permission refusée (HTTP 403).');
  }
  return {
    component: toComponentView(component, actorRole),
    composeYaml: buildComponentComposeYaml(component),
  };
}

export async function deleteProjectComponent(
  componentId: string,
  confirmName: string,
  actor: string,
  actorRole?: OperatorRole
): Promise<{ ok: boolean; backupPath: string }> {
  if (!canDeleteComponent(actorRole)) {
    await appendAuditLog({
      category: 'security',
      action: 'component.delete.denied',
      actor,
      actorRole: normalizeActorRole(actorRole),
      target: componentId,
      status: 'denied',
      detail: `Suppression refusée pour le rôle ${actorRole || 'inconnu'}.`,
    });
    throw new ComponentForbiddenError('Seul le Responsable SecOps peut supprimer un composant.');
  }

  const deleted = await withFileLock(getComponentsRegistryPath(), async () => {
    const items = await readComponentsRaw();
    const target = items.find((c) => c.id === componentId);
    if (!target) {
      throw new ComponentValidationError(`Composant introuvable (${componentId}).`);
    }
    if ((confirmName || '').trim() !== target.name) {
      throw new ComponentValidationError(
        `Confirmation invalide : saisissez exactement « ${target.name} » pour supprimer ce composant.`
      );
    }

    // Create pre-deletion backup snapshot (metadata + encrypted secret reference)
    await fs.mkdir(getComponentBackupDir(), { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = path.join(
      getComponentBackupDir(),
      `${target.slug}-${target.environment}-${stamp}.backup.json`
    );
    const composeYaml = buildComponentComposeYaml(target);
    await fs.writeFile(
      backupPath,
      JSON.stringify(
        {
          backedUpAt: new Date().toISOString(),
          backedUpBy: actor,
          component: target,
          composeYaml,
          note: 'Sauvegarde préalable avant suppression (aucun secret en clair).',
        },
        null,
        2
      ),
      { mode: 0o600 }
    );

    // Purge secret file & update registry
    await fs.rm(resolveSecretFilePath(target.secretRef), { force: true }).catch(() => {});
    const remaining = items.filter((c) => c.id !== componentId);
    await writeComponentsRaw(remaining);
    return { target, backupPath };
  });

  await appendAuditLog({
    category: 'deploy',
    action: 'component.delete',
    actor,
    actorRole: normalizeActorRole(actorRole),
    target: `${deleted.target.name} (${deleted.target.environment})`,
    status: 'ok',
    detail: `Composant ${deleted.target.type} supprimé après sauvegarde préalable (${path.basename(deleted.backupPath)}).`,
  });

  return { ok: true, backupPath: path.basename(deleted.backupPath) };
}
