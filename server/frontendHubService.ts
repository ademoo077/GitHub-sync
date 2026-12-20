import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { OperatorRole } from './authService.ts';
import { listDeployments } from './deployPlatformService.ts';
import { getRepoInternalContext, listRepoFiles, readRepoFile } from './gitService.ts';
import { atomicWriteJson, safeReadJson, withFileLock } from './storageEngine.ts';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type BackendEndpointStatus = 'draft' | 'ready' | 'breaking' | 'deprecated';
export type FrontendIntegrationStatus = 'todo' | 'in-progress' | 'integrated' | 'blocked';
export type SyncNoteType =
  | 'missing-endpoint'
  | 'field-change'
  | 'bug-response'
  | 'cors-auth'
  | 'question';
export type SyncNoteStatus = 'open' | 'in-progress' | 'resolved';

export interface FrontendHubEndpoint {
  id: string;
  method: HttpMethod;
  path: string;
  summary: string;
  tag: string;
  source: 'code-scan' | 'openapi' | 'manual';
  sourceFile?: string;
  authRequired: boolean;
  authType?: 'bearer' | 'cookie' | 'api-key' | 'none';
  requestExample?: string;
  responseExample?: string;
  queryParams?: string[];
  pathParams?: string[];
  backendStatus: BackendEndpointStatus;
  frontendStatus: FrontendIntegrationStatus;
  frontendScreen?: string;
  frontendNote?: string;
  updatedAt: string;
  updatedBy?: string;
}

export interface FrontendHubModelSchema {
  name: string;
  kind: 'interface' | 'type' | 'dto' | 'model';
  sourceFile: string;
  snippet: string;
}

export interface FrontendHubEnvHint {
  key: string;
  valuePreview: string;
  scope: 'public-frontend' | 'api-config' | 'cors' | 'other';
  isSensitiveMasked: boolean;
}

export interface FrontendHubSyncNote {
  id: string;
  type: SyncNoteType;
  priority: 'low' | 'medium' | 'high';
  title: string;
  message: string;
  endpointRef?: string | null;
  status: SyncNoteStatus;
  authorUsername: string;
  authorDisplayName: string;
  authorRole: OperatorRole;
  resolutionNote?: string | null;
  resolvedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContractSnapshot {
  version: string;
  publishedAt: string;
  publishedBy: string;
  note?: string;
  endpoints: Array<{
    method: HttpMethod;
    path: string;
    backendStatus: BackendEndpointStatus;
  }>;
}

export interface ContractDriftReport {
  hasPublishedSnapshot: boolean;
  latestVersion: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
  added: Array<{ method: HttpMethod; path: string }>;
  removed: Array<{ method: HttpMethod; path: string }>;
  statusChanged: Array<{
    method: HttpMethod;
    path: string;
    from: BackendEndpointStatus;
    to: BackendEndpointStatus;
  }>;
  inSync: boolean;
}

export interface FrontendHubOverview {
  repoId: string;
  repoName: string;
  branch: string;
  githubOwnerRepo: string | null;
  detectedFramework: string;
  detectedPort: number | null;
  liveBaseUrl: string | null;
  corsDetected: boolean;
  corsSnippet: string | null;
  openApiFound: boolean;
  openApiFile: string | null;
  lastScannedAt: string;
  stats: {
    totalEndpoints: number;
    readyCount: number;
    draftCount: number;
    breakingCount: number;
    integratedCount: number;
    blockedCount: number;
    inProgressCount: number;
    progressPercent: number;
    openNotesCount: number;
  };
  endpoints: FrontendHubEndpoint[];
  models: FrontendHubModelSchema[];
  envHints: FrontendHubEnvHint[];
  notes: FrontendHubSyncNote[];
  drift: ContractDriftReport;
  snapshots: Array<Omit<ContractSnapshot, 'endpoints'> & { endpointCount: number }>;
}

interface StoredManualEndpoint {
  id: string;
  method: HttpMethod;
  path: string;
  summary: string;
  tag: string;
  authRequired: boolean;
  authType?: 'bearer' | 'cookie' | 'api-key' | 'none';
  requestExample?: string;
  responseExample?: string;
  queryParams?: string[];
  backendStatus: BackendEndpointStatus;
  updatedAt: string;
  updatedBy?: string;
}

interface StoredEndpointOverride {
  backendStatus?: BackendEndpointStatus;
  summary?: string;
  tag?: string;
  authRequired?: boolean;
  authType?: 'bearer' | 'cookie' | 'api-key' | 'none';
  requestExample?: string;
  responseExample?: string;
  queryParams?: string[];
  frontendStatus?: FrontendIntegrationStatus;
  frontendScreen?: string;
  frontendNote?: string;
  updatedAt: string;
  updatedBy?: string;
}

interface StoredFrontendHubFile {
  manualEndpoints: StoredManualEndpoint[];
  overrides: Record<string, StoredEndpointOverride>;
  notes: FrontendHubSyncNote[];
  snapshots: ContractSnapshot[];
}

const VALID_METHODS = new Set<HttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const VALID_BACKEND_STATUS = new Set<BackendEndpointStatus>([
  'draft',
  'ready',
  'breaking',
  'deprecated',
]);
const VALID_FRONTEND_STATUS = new Set<FrontendIntegrationStatus>([
  'todo',
  'in-progress',
  'integrated',
  'blocked',
]);
const VALID_NOTE_TYPES = new Set<SyncNoteType>([
  'missing-endpoint',
  'field-change',
  'bug-response',
  'cors-auth',
  'question',
]);
const VALID_NOTE_STATUSES = new Set<SyncNoteStatus>(['open', 'in-progress', 'resolved']);
const SAFE_REPO_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getHubFile(repoId: string): string {
  const safeId = repoId.trim();
  if (!safeId || !SAFE_REPO_ID_REGEX.test(safeId)) {
    throw new Error('Identifiant de projet invalide.');
  }
  const hubDir = path.join(getWorkspacesRoot(), '_frontend-hub');
  const resolved = path.resolve(hubDir, `${safeId}.json`);
  if (!resolved.startsWith(hubDir + path.sep)) {
    throw new Error('Chemin de stockage Frontend Hub invalide.');
  }
  return resolved;
}

function emptyStore(): StoredFrontendHubFile {
  return {
    manualEndpoints: [],
    overrides: {},
    notes: [],
    snapshots: [],
  };
}

async function readHubStore(repoId: string): Promise<StoredFrontendHubFile> {
  const parsed = await safeReadJson<Partial<StoredFrontendHubFile>>(getHubFile(repoId), {});
  return {
    manualEndpoints: Array.isArray(parsed.manualEndpoints) ? parsed.manualEndpoints : [],
    overrides:
      parsed.overrides && typeof parsed.overrides === 'object' ? parsed.overrides : {},
    notes: Array.isArray(parsed.notes) ? parsed.notes : [],
    snapshots: Array.isArray(parsed.snapshots) ? parsed.snapshots : [],
  };
}

async function writeHubStore(repoId: string, data: StoredFrontendHubFile): Promise<void> {
  await atomicWriteJson(getHubFile(repoId), data, { mode: 0o600, keepBackup: true });
}

function endpointKey(method: string, routePath: string): string {
  return `${method.toUpperCase()} ${normalizeRoutePath(routePath)}`;
}

function endpointIdFromKey(method: string, routePath: string): string {
  return crypto
    .createHash('sha1')
    .update(endpointKey(method, routePath))
    .digest('hex')
    .slice(0, 12);
}

function normalizeRoutePath(raw: string): string {
  let cleaned = (raw || '/').trim();
  if (!cleaned.startsWith('/')) cleaned = '/' + cleaned;
  cleaned = cleaned.replace(/\/{2,}/g, '/');
  if (cleaned.length > 1 && cleaned.endsWith('/')) cleaned = cleaned.slice(0, -1);
  return cleaned;
}

function extractPathParams(routePath: string): string[] {
  const params = new Set<string>();
  const colonMatches = routePath.matchAll(/:([a-zA-Z_][a-zA-Z0-9_]*)/g);
  for (const m of colonMatches) params.add(m[1]);
  const braceMatches = routePath.matchAll(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g);
  for (const m of braceMatches) params.add(m[1]);
  return Array.from(params);
}

function inferTagFromPath(routePath: string): string {
  const segments = routePath
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== 'api' && !/^v\d+$/i.test(s) && !s.startsWith(':') && !s.startsWith('{'));
  if (segments.length === 0) return 'Système';
  const raw = segments[0].replace(/[-_]+/g, ' ');
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function inferAuthRequired(lineWindow: string, routePath: string): {
  authRequired: boolean;
  authType: 'bearer' | 'cookie' | 'api-key' | 'none';
} {
  if (/requireAuth|authGuard|UseGuards|Depends\([^)]*user|middleware\(['"]auth|jwt|@PreAuthorize|authorize/i.test(lineWindow)) {
    if (/cookie/i.test(lineWindow)) return { authRequired: true, authType: 'cookie' };
    if (/api[-_]?key/i.test(lineWindow)) return { authRequired: true, authType: 'api-key' };
    return { authRequired: true, authType: 'bearer' };
  }
  if (/\/(login|signin|signup|register|health|ping|docs|swagger|webhook)\b/i.test(routePath)) {
    return { authRequired: false, authType: 'none' };
  }
  return { authRequired: false, authType: 'none' };
}

function buildDefaultSummary(method: HttpMethod, routePath: string): string {
  const tag = inferTagFromPath(routePath);
  const hasParam = /[:{]/.test(routePath);
  switch (method) {
    case 'GET':
      return hasParam ? `Récupérer un élément (${tag})` : `Lister / consulter (${tag})`;
    case 'POST':
      return `Créer / exécuter (${tag})`;
    case 'PUT':
      return `Remplacer (${tag})`;
    case 'PATCH':
      return `Mettre à jour partiellement (${tag})`;
    case 'DELETE':
      return `Supprimer (${tag})`;
  }
}

function isSensitiveEnvKey(key: string): boolean {
  return /(SECRET|PASSWORD|PASS|TOKEN|PRIVATE_KEY|API_KEY|DSN|CREDENTIAL|DATABASE_URL|MONGO_URI|REDIS_URL)/i.test(
    key
  );
}

function classifyEnvKey(key: string): FrontendHubEnvHint['scope'] {
  if (/^(VITE_|NEXT_PUBLIC_|NUXT_PUBLIC_|REACT_APP_|PUBLIC_)/i.test(key)) {
    return 'public-frontend';
  }
  if (/CORS|ORIGIN|ALLOWED_HOSTS/i.test(key)) return 'cors';
  if (/PORT|API_URL|API_BASE|HOST|BASE_URL/i.test(key)) return 'api-config';
  return 'other';
}

function sanitizeEnvPreview(key: string, value: string): { preview: string; masked: boolean } {
  const scope = classifyEnvKey(key);
  if (isSensitiveEnvKey(key) && scope !== 'public-frontend') {
    return { preview: '•••••• (secret backend)', masked: true };
  }
  if (!value) return { preview: '(non défini)', masked: false };
  return { preview: value.slice(0, 80), masked: false };
}

function detectFrameworkFromContent(files: string[], packageJsonText: string | null): string {
  if (packageJsonText) {
    if (/"@nestjs\/core"/.test(packageJsonText)) return 'NestJS';
    if (/"fastify"/.test(packageJsonText)) return 'Fastify';
    if (/"express"/.test(packageJsonText)) return 'Express / Node.js';
    if (/"next"/.test(packageJsonText)) return 'Next.js';
  }
  if (files.some((f) => f === 'artisan' || f.endsWith('/routes/api.php'))) return 'Laravel (PHP)';
  if (files.some((f) => f.endsWith('pom.xml') || f.endsWith('build.gradle'))) return 'Spring Boot (Java)';
  if (files.some((f) => f.endsWith('manage.py'))) return 'Django (Python)';
  if (files.some((f) => f.endsWith('requirements.txt') || f.endsWith('pyproject.toml'))) {
    return 'FastAPI / Python';
  }
  if (files.some((f) => f.endsWith('go.mod'))) return 'Go API';
  return 'API / Service Backend';
}

interface ScannedEndpoint {
  method: HttpMethod;
  path: string;
  summary: string;
  tag: string;
  source: 'code-scan' | 'openapi';
  sourceFile: string;
  authRequired: boolean;
  authType: 'bearer' | 'cookie' | 'api-key' | 'none';
  requestExample?: string;
  responseExample?: string;
}

function scanCodeForEndpoints(relPath: string, content: string): ScannedEndpoint[] {
  const found: ScannedEndpoint[] = [];
  const lower = relPath.toLowerCase();
  const lines = content.split('\n');

  // 1. Express / Fastify
  if (/\.(ts|tsx|js|mjs|cjs)$/.test(lower)) {
    const expressRe =
      /\b(?:app|router|fastify|server)\.(get|post|put|patch|delete)\s*\(\s*['"`]([^'"`]+)['"`]/g;
    for (const m of content.matchAll(expressRe)) {
      const method = m[1].toUpperCase() as HttpMethod;
      const routePath = normalizeRoutePath(m[2]);
      if (!routePath || routePath.includes('{*splat}') || routePath.includes('*')) continue;
      const idx = m.index ?? 0;
      const snippet = content.slice(Math.max(0, idx - 60), Math.min(content.length, idx + 220));
      const auth = inferAuthRequired(snippet, routePath);
      found.push({
        method,
        path: routePath,
        summary: buildDefaultSummary(method, routePath),
        tag: inferTagFromPath(routePath),
        source: 'code-scan',
        sourceFile: relPath,
        authRequired: auth.authRequired,
        authType: auth.authType,
      });
    }

    // 2. NestJS controllers
    const ctrlMatch = content.match(/@Controller\s*\(\s*['"`]?([^'"`)]*)['"`]?\s*\)/);
    if (ctrlMatch) {
      const prefix = ctrlMatch[1] ? normalizeRoutePath(ctrlMatch[1]) : '';
      const nestRe = /@(Get|Post|Put|Patch|Delete)\s*\(\s*(?:['"`]([^'"`]*)['"`])?\s*\)/g;
      for (const m of content.matchAll(nestRe)) {
        const method = m[1].toUpperCase() as HttpMethod;
        const sub = m[2] ? normalizeRoutePath(m[2]) : '';
        const full = normalizeRoutePath(`${prefix}${sub}`);
        const idx = m.index ?? 0;
        const snippet = content.slice(Math.max(0, idx - 140), Math.min(content.length, idx + 220));
        const auth = inferAuthRequired(snippet, full);
        found.push({
          method,
          path: full,
          summary: buildDefaultSummary(method, full),
          tag: inferTagFromPath(full),
          source: 'code-scan',
          sourceFile: relPath,
          authRequired: auth.authRequired,
          authType: auth.authType,
        });
      }
    }
  }

  // 3. Python FastAPI / Flask
  if (lower.endsWith('.py')) {
    const pyPrefixMatch = content.match(/APIRouter\s*\([^)]*prefix\s*=\s*['"]([^'"]+)['"]/);
    const prefix = pyPrefixMatch ? normalizeRoutePath(pyPrefixMatch[1]) : '';
    const fastApiRe = /@(?:app|router)\.(get|post|put|patch|delete)\s*\(\s*['"]([^'"]+)['"]/g;
    for (const m of content.matchAll(fastApiRe)) {
      const method = m[1].toUpperCase() as HttpMethod;
      const full = normalizeRoutePath(`${prefix}${m[2]}`);
      const idx = m.index ?? 0;
      const snippet = content.slice(idx, Math.min(content.length, idx + 260));
      const auth = inferAuthRequired(snippet, full);
      found.push({
        method,
        path: full,
        summary: buildDefaultSummary(method, full),
        tag: inferTagFromPath(full),
        source: 'code-scan',
        sourceFile: relPath,
        authRequired: auth.authRequired,
        authType: auth.authType,
      });
    }
  }

  // 4. Laravel PHP
  if (lower.endsWith('.php')) {
    const phpRe = /Route::(get|post|put|patch|delete)\s*\(\s*['"]([^'"]+)['"]/g;
    for (const m of content.matchAll(phpRe)) {
      const method = m[1].toUpperCase() as HttpMethod;
      const full = normalizeRoutePath(
        lower.includes('api.php') && !m[2].startsWith('/api') ? `/api/${m[2]}` : m[2]
      );
      const auth = inferAuthRequired(content.slice(Math.max(0, (m.index ?? 0) - 40), (m.index ?? 0) + 200), full);
      found.push({
        method,
        path: full,
        summary: buildDefaultSummary(method, full),
        tag: inferTagFromPath(full),
        source: 'code-scan',
        sourceFile: relPath,
        authRequired: auth.authRequired,
        authType: auth.authType,
      });
    }
  }

  // 5. Spring Boot Java
  if (lower.endsWith('.java') || lower.endsWith('.kt')) {
    const baseMatch = content.match(/@RequestMapping\s*\(\s*(?:value\s*=\s*)?['"]([^'"]+)['"]/);
    const prefix = baseMatch ? normalizeRoutePath(baseMatch[1]) : '';
    const springRe = /@(Get|Post|Put|Patch|Delete)Mapping\s*(?:\(\s*(?:value\s*=\s*)?['"]([^'"]*)['"]\s*\))?/g;
    for (const m of content.matchAll(springRe)) {
      const method = m[1].toUpperCase() as HttpMethod;
      const sub = m[2] ? normalizeRoutePath(m[2]) : '';
      const full = normalizeRoutePath(`${prefix}${sub}`);
      const snippet = content.slice(Math.max(0, (m.index ?? 0) - 100), (m.index ?? 0) + 200);
      const auth = inferAuthRequired(snippet, full);
      found.push({
        method,
        path: full,
        summary: buildDefaultSummary(method, full),
        tag: inferTagFromPath(full),
        source: 'code-scan',
        sourceFile: relPath,
        authRequired: auth.authRequired,
        authType: auth.authType,
      });
    }
  }

  void lines;
  return found;
}

function scanCodeForModels(relPath: string, content: string): FrontendHubModelSchema[] {
  const models: FrontendHubModelSchema[] = [];
  const lower = relPath.toLowerCase();

  // TypeScript interfaces & exported object types
  if (/\.(ts|tsx)$/.test(lower) && !lower.includes('.test.') && !lower.includes('.spec.')) {
    const ifaceRe = /export\s+interface\s+([A-Z][a-zA-Z0-9_]*)\s*(?:extends\s+[^{]+)?\{/g;
    for (const m of content.matchAll(ifaceRe)) {
      const name = m[1];
      if (/Props$/.test(name)) continue;
      const startIdx = m.index ?? 0;
      const snippet = extractBalancedBlock(content, startIdx, 900);
      if (snippet) {
        models.push({ name, kind: 'interface', sourceFile: relPath, snippet });
      }
      if (models.length >= 20) break;
    }

    const dtoRe = /export\s+class\s+([A-Z][a-zA-Z0-9_]*(?:Dto|DTO|Entity|Schema))\s*(?:extends\s+[^{]+)?\{/g;
    for (const m of content.matchAll(dtoRe)) {
      const startIdx = m.index ?? 0;
      const snippet = extractBalancedBlock(content, startIdx, 900);
      if (snippet) {
        models.push({ name: m[1], kind: 'dto', sourceFile: relPath, snippet });
      }
      if (models.length >= 24) break;
    }
  }

  // Python Pydantic models
  if (lower.endsWith('.py')) {
    const pyRe = /class\s+([A-Z][a-zA-Z0-9_]*)\s*\((?:BaseModel|SQLModel|Schema)[^)]*\):/g;
    for (const m of content.matchAll(pyRe)) {
      const startIdx = m.index ?? 0;
      const snippet = content.slice(startIdx, startIdx + 700).split('\n\n')[0].trim();
      models.push({ name: m[1], kind: 'model', sourceFile: relPath, snippet });
      if (models.length >= 20) break;
    }
  }

  return models;
}

function extractBalancedBlock(content: string, startIdx: number, maxLen: number): string | null {
  const openIdx = content.indexOf('{', startIdx);
  if (openIdx === -1 || openIdx - startIdx > 160) return null;
  let depth = 0;
  for (let i = openIdx; i < Math.min(content.length, startIdx + maxLen); i++) {
    if (content[i] === '{') depth++;
    if (content[i] === '}') {
      depth--;
      if (depth === 0) {
        return content.slice(startIdx, i + 1).trim();
      }
    }
  }
  return content.slice(startIdx, Math.min(content.length, startIdx + maxLen)).trim() + '\n  // ...';
}

function parseOpenApiDocument(
  relPath: string,
  raw: string
): { endpoints: ScannedEndpoint[]; port: number | null } {
  const parsed = JSON.parse(raw) as {
    servers?: Array<{ url?: string }>;
    paths?: Record<
      string,
      Record<
        string,
        {
          summary?: string;
          tags?: string[];
          security?: unknown[];
          requestBody?: { content?: Record<string, { example?: unknown }> };
          responses?: Record<string, { content?: Record<string, { example?: unknown }> }>;
        }
      >
    >;
  };

  let port: number | null = null;
  const serverUrl = parsed.servers?.[0]?.url || '';
  const portMatch = serverUrl.match(/:(\d{2,5})(?:\/|$)/);
  if (portMatch) port = Number(portMatch[1]);

  const endpoints: ScannedEndpoint[] = [];
  for (const [p, methods] of Object.entries(parsed.paths || {})) {
    for (const [m, meta] of Object.entries(methods || {})) {
      const upper = m.toUpperCase() as HttpMethod;
      if (!VALID_METHODS.has(upper)) continue;
      const reqEx = meta?.requestBody?.content?.['application/json']?.example;
      const respEx =
        meta?.responses?.['200']?.content?.['application/json']?.example ||
        meta?.responses?.['201']?.content?.['application/json']?.example;
      endpoints.push({
        method: upper,
        path: normalizeRoutePath(p),
        summary: meta?.summary || buildDefaultSummary(upper, p),
        tag: Array.isArray(meta?.tags) && meta.tags[0] ? String(meta.tags[0]) : inferTagFromPath(p),
        source: 'openapi',
        sourceFile: relPath,
        authRequired: Array.isArray(meta?.security) && meta.security.length > 0,
        authType: Array.isArray(meta?.security) && meta.security.length > 0 ? 'bearer' : 'none',
        requestExample: reqEx ? JSON.stringify(reqEx, null, 2) : undefined,
        responseExample: respEx ? JSON.stringify(respEx, null, 2) : undefined,
      });
    }
  }
  return { endpoints, port };
}

function buildContractDrift(
  endpoints: FrontendHubEndpoint[],
  snapshots: ContractSnapshot[]
): ContractDriftReport {
  const latest = snapshots[0];
  if (!latest) {
    return {
      hasPublishedSnapshot: false,
      latestVersion: null,
      publishedAt: null,
      publishedBy: null,
      added: [],
      removed: [],
      statusChanged: [],
      inSync: endpoints.length === 0,
    };
  }

  const prevMap = new Map<string, { method: HttpMethod; path: string; backendStatus: BackendEndpointStatus }>();
  for (const e of latest.endpoints) {
    prevMap.set(endpointKey(e.method, e.path), e);
  }

  const currMap = new Map<string, FrontendHubEndpoint>();
  for (const e of endpoints) {
    currMap.set(endpointKey(e.method, e.path), e);
  }

  const added: ContractDriftReport['added'] = [];
  const removed: ContractDriftReport['removed'] = [];
  const statusChanged: ContractDriftReport['statusChanged'] = [];

  for (const [k, curr] of currMap.entries()) {
    const prev = prevMap.get(k);
    if (!prev) {
      added.push({ method: curr.method, path: curr.path });
    } else if (prev.backendStatus !== curr.backendStatus) {
      statusChanged.push({
        method: curr.method,
        path: curr.path,
        from: prev.backendStatus,
        to: curr.backendStatus,
      });
    }
  }

  for (const [k, prev] of prevMap.entries()) {
    if (!currMap.has(k)) {
      removed.push({ method: prev.method, path: prev.path });
    }
  }

  return {
    hasPublishedSnapshot: true,
    latestVersion: latest.version,
    publishedAt: latest.publishedAt,
    publishedBy: latest.publishedBy,
    added,
    removed,
    statusChanged,
    inSync: added.length === 0 && removed.length === 0 && statusChanged.length === 0,
  };
}

export async function getFrontendHubOverview(repoId: string): Promise<FrontendHubOverview> {
  const { repo } = await getRepoInternalContext(repoId);
  const store = await readHubStore(repoId);

  const files = await listRepoFiles(repoId).catch(() => []);
  const filePaths = files.slice(0, 350).map((f) => f.path);

  const packageJsonText = filePaths.includes('package.json')
    ? await readRepoFile(repoId, 'package.json').catch(() => null)
    : null;
  const detectedFramework = detectFrameworkFromContent(filePaths, packageJsonText);

  let detectedPort: number | null = null;
  let corsDetected = false;
  let corsSnippet: string | null = null;
  let openApiFound = false;
  let openApiFile: string | null = null;
  const envHints: FrontendHubEnvHint[] = [];
  const models: FrontendHubModelSchema[] = [];
  const scannedMap = new Map<string, ScannedEndpoint>();

  // Check active deployment URL for this repo
  const deployments = await listDeployments().catch(() => []);
  const repoDeploy = deployments.find((d) => d.repoId === repoId);
  let liveBaseUrl: string | null = null;
  if (repoDeploy) {
    if (repoDeploy.publicHealthUrl) {
      try {
        liveBaseUrl = new URL(repoDeploy.publicHealthUrl).origin;
      } catch {
        liveBaseUrl = `https://${repoDeploy.domain}`;
      }
    } else {
      liveBaseUrl = `https://${repoDeploy.domain}`;
    }
  }
  if (repoDeploy?.appPort) detectedPort = repoDeploy.appPort;

  // Read OpenAPI spec first (highest auto-scan precision)
  for (const candidate of ['openapi.json', 'swagger.json', 'docs/openapi.json']) {
    if (!filePaths.includes(candidate)) continue;
    const raw = await readRepoFile(repoId, candidate).catch(() => null);
    if (!raw) continue;
    try {
      const parsed = parseOpenApiDocument(candidate, raw);
      openApiFound = true;
      openApiFile = candidate;
      if (!detectedPort && parsed.port) detectedPort = parsed.port;
      for (const ep of parsed.endpoints) {
        scannedMap.set(endpointKey(ep.method, ep.path), ep);
      }
      break;
    } catch {
      // ignore invalid json
    }
  }

  // Read ONLY .env.example / .env.sample (never real .env!)
  for (const envCandidate of ['.env.example', '.env.sample', 'env.example']) {
    if (!filePaths.includes(envCandidate)) continue;
    const raw = await readRepoFile(repoId, envCandidate).catch(() => null);
    if (!raw) continue;
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (!/^[A-Z0-9_]+$/i.test(key)) continue;
      const { preview, masked } = sanitizeEnvPreview(key, value);
      envHints.push({
        key,
        valuePreview: preview,
        scope: classifyEnvKey(key),
        isSensitiveMasked: masked,
      });
      if (!detectedPort && /^PORT$/i.test(key) && /^\d{2,5}$/.test(value)) {
        detectedPort = Number(value);
      }
    }
    break;
  }

  // Scan relevant source files (bounded to stay fast)
  const sourceCandidates = filePaths
    .filter(
      (p) =>
        /\.(ts|js|mjs|cjs|py|php|java|kt)$/.test(p) &&
        !p.includes('node_modules/') &&
        !p.includes('dist/') &&
        !p.includes('build/') &&
        !p.includes('.test.') &&
        !p.includes('.spec.') &&
        !p.includes('__tests__/')
    )
    .sort((a, b) => {
      const score = (x: string) =>
        /(route|controller|api|server|main|app|dto|schema|model|types)/i.test(x) ? 0 : 1;
      return score(a) - score(b);
    })
    .slice(0, 65);

  for (const relPath of sourceCandidates) {
    const content = await readRepoFile(repoId, relPath).catch(() => null);
    if (!content || content.length > 180_000) continue;

    if (!corsDetected) {
      const corsMatch = content.match(/(cors\s*\([^)]*\)|CORSMiddleware|EnableCors|@CrossOrigin|Access-Control-Allow-Origin[^\n]*)/i);
      if (corsMatch) {
        corsDetected = true;
        corsSnippet = `${relPath}: ${corsMatch[0].slice(0, 140).trim()}`;
      }
    }

    if (!detectedPort) {
      const listenMatch = content.match(/\.listen\s*\(\s*(\d{2,5})|PORT\)\s*\|\|\s*(\d{2,5})/);
      if (listenMatch) {
        detectedPort = Number(listenMatch[1] || listenMatch[2]);
      }
    }

    for (const ep of scanCodeForEndpoints(relPath, content)) {
      const key = endpointKey(ep.method, ep.path);
      if (!scannedMap.has(key)) {
        scannedMap.set(key, ep);
      }
    }

    if (models.length < 24) {
      for (const m of scanCodeForModels(relPath, content)) {
        if (!models.some((existing) => existing.name === m.name && existing.sourceFile === m.sourceFile)) {
          models.push(m);
        }
        if (models.length >= 24) break;
      }
    }
  }

  // Merge manual endpoints + overrides
  const merged = new Map<string, FrontendHubEndpoint>();

  for (const [key, ep] of scannedMap.entries()) {
    const ov = store.overrides[key];
    const id = endpointIdFromKey(ep.method, ep.path);
    merged.set(key, {
      id,
      method: ep.method,
      path: ep.path,
      summary: ov?.summary ?? ep.summary,
      tag: ov?.tag ?? ep.tag,
      source: ep.source,
      sourceFile: ep.sourceFile,
      authRequired: ov?.authRequired ?? ep.authRequired,
      authType: ov?.authType ?? ep.authType,
      requestExample: ov?.requestExample ?? ep.requestExample,
      responseExample: ov?.responseExample ?? ep.responseExample,
      queryParams: ov?.queryParams ?? [],
      pathParams: extractPathParams(ep.path),
      backendStatus: ov?.backendStatus ?? 'ready',
      frontendStatus: ov?.frontendStatus ?? 'todo',
      frontendScreen: ov?.frontendScreen ?? '',
      frontendNote: ov?.frontendNote ?? '',
      updatedAt: ov?.updatedAt ?? new Date().toISOString(),
      updatedBy: ov?.updatedBy,
    });
  }

  for (const m of store.manualEndpoints) {
    const key = endpointKey(m.method, m.path);
    const ov = store.overrides[key];
    merged.set(key, {
      id: m.id,
      method: m.method,
      path: normalizeRoutePath(m.path),
      summary: ov?.summary ?? m.summary,
      tag: ov?.tag ?? m.tag,
      source: 'manual',
      authRequired: ov?.authRequired ?? m.authRequired,
      authType: ov?.authType ?? m.authType ?? (m.authRequired ? 'bearer' : 'none'),
      requestExample: ov?.requestExample ?? m.requestExample,
      responseExample: ov?.responseExample ?? m.responseExample,
      queryParams: ov?.queryParams ?? m.queryParams ?? [],
      pathParams: extractPathParams(m.path),
      backendStatus: ov?.backendStatus ?? m.backendStatus,
      frontendStatus: ov?.frontendStatus ?? 'todo',
      frontendScreen: ov?.frontendScreen ?? '',
      frontendNote: ov?.frontendNote ?? '',
      updatedAt: ov?.updatedAt ?? m.updatedAt,
      updatedBy: ov?.updatedBy ?? m.updatedBy,
    });
  }

  const endpoints = Array.from(merged.values()).sort((a, b) => {
    const tagCmp = a.tag.localeCompare(b.tag);
    if (tagCmp !== 0) return tagCmp;
    const pathCmp = a.path.localeCompare(b.path);
    if (pathCmp !== 0) return pathCmp;
    return a.method.localeCompare(b.method);
  });

  const totalEndpoints = endpoints.length;
  const readyCount = endpoints.filter((e) => e.backendStatus === 'ready').length;
  const draftCount = endpoints.filter((e) => e.backendStatus === 'draft').length;
  const breakingCount = endpoints.filter((e) => e.backendStatus === 'breaking').length;
  const integratedCount = endpoints.filter((e) => e.frontendStatus === 'integrated').length;
  const blockedCount = endpoints.filter((e) => e.frontendStatus === 'blocked').length;
  const inProgressCount = endpoints.filter((e) => e.frontendStatus === 'in-progress').length;
  const progressPercent =
    totalEndpoints > 0 ? Math.round((integratedCount / totalEndpoints) * 100) : 0;

  const notes = [...store.notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const openNotesCount = notes.filter((n) => n.status !== 'resolved').length;
  const drift = buildContractDrift(endpoints, store.snapshots);

  return {
    repoId: repo.id,
    repoName: repo.name,
    branch: repo.branch,
    githubOwnerRepo: repo.githubOwnerRepo,
    detectedFramework,
    detectedPort,
    liveBaseUrl,
    corsDetected,
    corsSnippet,
    openApiFound,
    openApiFile,
    lastScannedAt: new Date().toISOString(),
    stats: {
      totalEndpoints,
      readyCount,
      draftCount,
      breakingCount,
      integratedCount,
      blockedCount,
      inProgressCount,
      progressPercent,
      openNotesCount,
    },
    endpoints,
    models,
    envHints,
    notes,
    drift,
    snapshots: store.snapshots.slice(0, 10).map((s) => ({
      version: s.version,
      publishedAt: s.publishedAt,
      publishedBy: s.publishedBy,
      note: s.note,
      endpointCount: s.endpoints.length,
    })),
  };
}

export async function upsertManualEndpoint(
  repoId: string,
  input: {
    method: string;
    path: string;
    summary?: string;
    tag?: string;
    authRequired?: boolean;
    authType?: 'bearer' | 'cookie' | 'api-key' | 'none';
    requestExample?: string;
    responseExample?: string;
    queryParams?: string[];
    backendStatus?: string;
  },
  actorUsername: string
): Promise<FrontendHubOverview> {
  await getRepoInternalContext(repoId);
  const method = String(input.method || 'GET').toUpperCase() as HttpMethod;
  if (!VALID_METHODS.has(method)) {
    throw new Error('Méthode HTTP invalide (GET, POST, PUT, PATCH, DELETE).');
  }
  const routePath = normalizeRoutePath(String(input.path || ''));
  if (!routePath || routePath.length < 2 || routePath.length > 200) {
    throw new Error('Chemin d’endpoint invalide (ex: /api/v1/users).');
  }
  const backendStatus = (input.backendStatus || 'ready') as BackendEndpointStatus;
  if (!VALID_BACKEND_STATUS.has(backendStatus)) {
    throw new Error('Statut backend invalide.');
  }

  await withFileLock(getHubFile(repoId), async () => {
    const store = await readHubStore(repoId);
    const key = endpointKey(method, routePath);
    const id = endpointIdFromKey(method, routePath);
    const now = new Date().toISOString();

    const cleanSummary = (input.summary || '').trim().slice(0, 180) || buildDefaultSummary(method, routePath);
    const cleanTag = (input.tag || '').trim().slice(0, 40) || inferTagFromPath(routePath);
    const cleanQuery = Array.isArray(input.queryParams)
      ? input.queryParams
          .map((q) => String(q).trim())
          .filter((q) => /^[a-zA-Z0-9_.-]{1,40}$/.test(q))
          .slice(0, 20)
      : [];

    const existingIdx = store.manualEndpoints.findIndex(
      (e) => endpointKey(e.method, e.path) === key
    );
    const entry: StoredManualEndpoint = {
      id,
      method,
      path: routePath,
      summary: cleanSummary,
      tag: cleanTag,
      authRequired: Boolean(input.authRequired),
      authType: input.authType || (input.authRequired ? 'bearer' : 'none'),
      requestExample: typeof input.requestExample === 'string' ? input.requestExample.slice(0, 8000) : undefined,
      responseExample:
        typeof input.responseExample === 'string' ? input.responseExample.slice(0, 8000) : undefined,
      queryParams: cleanQuery,
      backendStatus,
      updatedAt: now,
      updatedBy: actorUsername,
    };

    if (existingIdx >= 0) {
      store.manualEndpoints[existingIdx] = entry;
    } else {
      store.manualEndpoints.push(entry);
    }

    const prevOv = store.overrides[key];
    store.overrides[key] = {
      ...(prevOv || {}),
      summary: cleanSummary,
      tag: cleanTag,
      authRequired: entry.authRequired,
      authType: entry.authType,
      requestExample: entry.requestExample,
      responseExample: entry.responseExample,
      queryParams: cleanQuery,
      backendStatus,
      updatedAt: now,
      updatedBy: actorUsername,
    };

    await writeHubStore(repoId, store);
  });
  return getFrontendHubOverview(repoId);
}

export async function updateEndpointBackendMeta(
  repoId: string,
  endpointId: string,
  patch: {
    backendStatus?: string;
    summary?: string;
    tag?: string;
    authRequired?: boolean;
    authType?: 'bearer' | 'cookie' | 'api-key' | 'none';
    requestExample?: string;
    responseExample?: string;
    queryParams?: string[];
  },
  actorUsername: string
): Promise<FrontendHubOverview> {
  const overview = await getFrontendHubOverview(repoId);
  const target = overview.endpoints.find((e) => e.id === endpointId);
  if (!target) {
    throw new Error('Endpoint introuvable.');
  }
  await withFileLock(getHubFile(repoId), async () => {
    const store = await readHubStore(repoId);
    const key = endpointKey(target.method, target.path);
    const now = new Date().toISOString();

    const nextStatus = patch.backendStatus
      ? (patch.backendStatus as BackendEndpointStatus)
      : target.backendStatus;
    if (!VALID_BACKEND_STATUS.has(nextStatus)) {
      throw new Error('Statut backend invalide.');
    }

    store.overrides[key] = {
      ...(store.overrides[key] || {}),
      backendStatus: nextStatus,
      summary: typeof patch.summary === 'string' ? patch.summary.trim().slice(0, 180) : target.summary,
      tag: typeof patch.tag === 'string' ? patch.tag.trim().slice(0, 40) : target.tag,
      authRequired:
        typeof patch.authRequired === 'boolean' ? patch.authRequired : target.authRequired,
      authType: patch.authType ?? target.authType,
      requestExample:
        typeof patch.requestExample === 'string'
          ? patch.requestExample.slice(0, 8000)
          : target.requestExample,
      responseExample:
        typeof patch.responseExample === 'string'
          ? patch.responseExample.slice(0, 8000)
          : target.responseExample,
      queryParams: Array.isArray(patch.queryParams)
        ? patch.queryParams.map((q) => String(q).trim()).filter(Boolean).slice(0, 20)
        : target.queryParams,
      updatedAt: now,
      updatedBy: actorUsername,
    };

    await writeHubStore(repoId, store);
  });
  return getFrontendHubOverview(repoId);
}

export async function deleteManualEndpoint(
  repoId: string,
  endpointId: string
): Promise<FrontendHubOverview> {
  await getRepoInternalContext(repoId);
  await withFileLock(getHubFile(repoId), async () => {
    const store = await readHubStore(repoId);
    const target = store.manualEndpoints.find((e) => e.id === endpointId);
    if (!target) {
      throw new Error('Seuls les endpoints ajoutés manuellement peuvent être supprimés ici.');
    }
    const key = endpointKey(target.method, target.path);
    store.manualEndpoints = store.manualEndpoints.filter((e) => e.id !== endpointId);
    delete store.overrides[key];
    await writeHubStore(repoId, store);
  });
  return getFrontendHubOverview(repoId);
}

export async function updateEndpointIntegrationStatus(
  repoId: string,
  endpointId: string,
  patch: {
    frontendStatus: string;
    frontendScreen?: string;
    frontendNote?: string;
  },
  actorUsername: string
): Promise<FrontendHubOverview> {
  const overview = await getFrontendHubOverview(repoId);
  const target = overview.endpoints.find((e) => e.id === endpointId);
  if (!target) {
    throw new Error('Endpoint introuvable.');
  }
  const status = patch.frontendStatus as FrontendIntegrationStatus;
  if (!VALID_FRONTEND_STATUS.has(status)) {
    throw new Error('Statut d’intégration frontend invalide.');
  }

  await withFileLock(getHubFile(repoId), async () => {
    const store = await readHubStore(repoId);
    const key = endpointKey(target.method, target.path);
    store.overrides[key] = {
      ...(store.overrides[key] || {}),
      frontendStatus: status,
      frontendScreen:
        typeof patch.frontendScreen === 'string'
          ? patch.frontendScreen.trim().slice(0, 120)
          : target.frontendScreen || '',
      frontendNote:
        typeof patch.frontendNote === 'string'
          ? patch.frontendNote.trim().slice(0, 300)
          : target.frontendNote || '',
      updatedAt: new Date().toISOString(),
      updatedBy: actorUsername,
    };

    await writeHubStore(repoId, store);
  });
  return getFrontendHubOverview(repoId);
}

export async function publishContractSnapshot(
  repoId: string,
  input: { version: string; note?: string },
  actorUsername: string
): Promise<FrontendHubOverview> {
  const overview = await getFrontendHubOverview(repoId);
  const version = (input.version || '').trim().slice(0, 32);
  if (!version || !/^[a-zA-Z0-9._-]+$/.test(version)) {
    throw new Error('Numéro de version invalide (ex: v1.0, 1.2.0).');
  }
  await withFileLock(getHubFile(repoId), async () => {
    const store = await readHubStore(repoId);
    const snapshot: ContractSnapshot = {
      version,
      publishedAt: new Date().toISOString(),
      publishedBy: actorUsername,
      note: typeof input.note === 'string' ? input.note.trim().slice(0, 240) : undefined,
      endpoints: overview.endpoints.map((e) => ({
        method: e.method,
        path: e.path,
        backendStatus: e.backendStatus,
      })),
    };
    store.snapshots = [snapshot, ...store.snapshots].slice(0, 25);
    await writeHubStore(repoId, store);
  });
  return getFrontendHubOverview(repoId);
}

export async function createFrontendSyncNote(
  repoId: string,
  input: {
    type?: string;
    priority?: string;
    title: string;
    message: string;
    endpointRef?: string | null;
  },
  actor: { username: string; displayName: string; role: OperatorRole }
): Promise<FrontendHubSyncNote> {
  await getRepoInternalContext(repoId);
  const title = (input.title || '').trim();
  const message = (input.message || '').trim();
  if (title.length < 3 || title.length > 140) {
    throw new Error('Titre requis (entre 3 et 140 caractères).');
  }
  if (message.length < 5 || message.length > 1500) {
    throw new Error('Message requis (entre 5 et 1500 caractères).');
  }
  const type = (input.type || 'question') as SyncNoteType;
  if (!VALID_NOTE_TYPES.has(type)) {
    throw new Error('Type de demande invalide.');
  }
  const priority =
    input.priority === 'low' || input.priority === 'high' ? input.priority : 'medium';

  return withFileLock(getHubFile(repoId), async () => {
    const store = await readHubStore(repoId);
    const now = new Date().toISOString();
    const note: FrontendHubSyncNote = {
      id: `sync-${crypto.randomBytes(4).toString('hex')}`,
      type,
      priority,
      title,
      message,
      endpointRef:
        typeof input.endpointRef === 'string' && input.endpointRef.trim()
          ? input.endpointRef.trim().slice(0, 140)
          : null,
      status: 'open',
      authorUsername: actor.username,
      authorDisplayName: actor.displayName || actor.username,
      authorRole: actor.role,
      resolutionNote: null,
      resolvedBy: null,
      createdAt: now,
      updatedAt: now,
    };
    store.notes.unshift(note);
    await writeHubStore(repoId, store);
    return note;
  });
}

export async function updateFrontendSyncNote(
  repoId: string,
  noteId: string,
  patch: { status?: string; resolutionNote?: string | null },
  actor: { username: string; role: OperatorRole }
): Promise<FrontendHubSyncNote> {
  await getRepoInternalContext(repoId);
  return withFileLock(getHubFile(repoId), async () => {
    const store = await readHubStore(repoId);
    const idx = store.notes.findIndex((n) => n.id === noteId);
    if (idx === -1) throw new Error('Demande de synchronisation introuvable.');
    const target = { ...store.notes[idx] };

    if (patch.status) {
      const st = patch.status as SyncNoteStatus;
      if (!VALID_NOTE_STATUSES.has(st)) {
        throw new Error('Statut de demande invalide.');
      }
      target.status = st;
      if (st === 'resolved') {
        target.resolvedBy = actor.username;
      }
    }
    if (patch.resolutionNote !== undefined) {
      target.resolutionNote =
        typeof patch.resolutionNote === 'string'
          ? patch.resolutionNote.trim().slice(0, 600) || null
          : null;
    }
    target.updatedAt = new Date().toISOString();
    store.notes[idx] = target;
    await writeHubStore(repoId, store);
    return target;
  });
}

export async function deleteFrontendSyncNote(
  repoId: string,
  noteId: string,
  actor: { username: string; role: OperatorRole }
): Promise<void> {
  await getRepoInternalContext(repoId);
  await withFileLock(getHubFile(repoId), async () => {
    const store = await readHubStore(repoId);
    const target = store.notes.find((n) => n.id === noteId);
    if (!target) throw new Error('Demande introuvable.');
    const isAuthor = target.authorUsername.toLowerCase() === actor.username.toLowerCase();
    if (actor.role !== 'secops-lead' && !isAuthor) {
      throw new Error('Seul l’auteur ou un Responsable SecOps peut supprimer cette demande.');
    }
    store.notes = store.notes.filter((n) => n.id !== noteId);
    await writeHubStore(repoId, store);
  });
}

// ---------- Code & Contract Generators ----------

function toCamelFunctionName(method: HttpMethod, routePath: string): string {
  const parts = routePath
    .split('/')
    .map((p) => p.replace(/^[:{]|}$/g, ''))
    .filter((p) => p && p !== 'api' && !/^v\d+$/i.test(p))
    .map((p) => p.replace(/[^a-zA-Z0-9]+(.)/g, (_, c: string) => c.toUpperCase()))
    .map((p) => p.replace(/[^a-zA-Z0-9]/g, ''));
  const prefix = method.toLowerCase();
  const suffix = parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('') || 'Root';
  return `${prefix}${suffix}`;
}

export async function exportFrontendHubArtifact(
  repoId: string,
  format: 'openapi' | 'typescript' | 'postman' | 'env'
): Promise<{ filename: string; contentType: string; content: string }> {
  const overview = await getFrontendHubOverview(repoId);
  const baseUrl =
    overview.liveBaseUrl ||
    `http://localhost:${overview.detectedPort || 3000}`;

  if (format === 'openapi') {
    const paths: Record<string, Record<string, unknown>> = {};
    for (const ep of overview.endpoints) {
      if (!paths[ep.path]) paths[ep.path] = {};
      const entry: Record<string, unknown> = {
        tags: [ep.tag],
        summary: ep.summary,
        'x-backend-status': ep.backendStatus,
        'x-frontend-status': ep.frontendStatus,
        responses: {
          '200': {
            description: 'Réponse OK',
            ...(ep.responseExample
              ? {
                  content: {
                    'application/json': {
                      example: safeParseJson(ep.responseExample, ep.responseExample),
                    },
                  },
                }
              : {}),
          },
        },
      };
      if (ep.authRequired) entry.security = [{ bearerAuth: [] }];
      if (ep.requestExample && ep.method !== 'GET' && ep.method !== 'DELETE') {
        entry.requestBody = {
          content: {
            'application/json': {
              example: safeParseJson(ep.requestExample, ep.requestExample),
            },
          },
        };
      }
      paths[ep.path][ep.method.toLowerCase()] = entry;
    }
    const spec = {
      openapi: '3.1.0',
      info: {
        title: `${overview.repoName} — Contrat API Synchronisé`,
        version: overview.drift.latestVersion || '1.0.0',
        description: `Généré par le Frontend Hub (${overview.detectedFramework}).`,
      },
      servers: [{ url: baseUrl }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        },
      },
      paths,
    };
    return {
      filename: `${overview.repoId}-openapi.json`,
      contentType: 'application/json; charset=utf-8',
      content: JSON.stringify(spec, null, 2),
    };
  }

  if (format === 'postman') {
    const collection = {
      info: {
        name: `${overview.repoName} (API Sync)`,
        schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
        description: `Export synchronisé Backend ↔ Frontend — ${overview.detectedFramework}`,
      },
      variable: [
        { key: 'baseUrl', value: baseUrl, type: 'string' },
        { key: 'token', value: '', type: 'string' },
      ],
      item: overview.endpoints.map((ep) => ({
        name: `${ep.method} ${ep.path} — ${ep.summary}`,
        request: {
          method: ep.method,
          header: [
            { key: 'Content-Type', value: 'application/json' },
            ...(ep.authRequired
              ? [{ key: 'Authorization', value: 'Bearer {{token}}' }]
              : []),
          ],
          url: {
            raw: `{{baseUrl}}${ep.path}`,
            host: ['{{baseUrl}}'],
            path: ep.path.split('/').filter(Boolean),
          },
          ...(ep.requestExample && ep.method !== 'GET' && ep.method !== 'DELETE'
            ? {
                body: {
                  mode: 'raw',
                  raw: ep.requestExample,
                  options: { raw: { language: 'json' } },
                },
              }
            : {}),
        },
      })),
    };
    return {
      filename: `${overview.repoId}-postman.json`,
      contentType: 'application/json; charset=utf-8',
      content: JSON.stringify(collection, null, 2),
    };
  }

  if (format === 'env') {
    const lines = [
      `# Configuration Frontend générée pour ${overview.repoName}`,
      `# Généré le ${new Date().toISOString()}`,
      `VITE_API_BASE_URL=${baseUrl}`,
      `NEXT_PUBLIC_API_BASE_URL=${baseUrl}`,
      `VITE_PROJECT_NAME=${overview.repoName}`,
      '',
      '# Clés publiques détectées depuis .env.example :',
      ...overview.envHints
        .filter((h) => h.scope === 'public-frontend' || h.scope === 'api-config')
        .filter((h) => !h.isSensitiveMasked)
        .map((h) => `${h.key}=${h.valuePreview === '(non défini)' ? '' : h.valuePreview}`),
    ];
    return {
      filename: `${overview.repoId}.env.local`,
      contentType: 'text/plain; charset=utf-8',
      content: lines.join('\n') + '\n',
    };
  }

  // TypeScript API client
  const seenNames = new Set<string>();
  const fnBlocks = overview.endpoints.map((ep) => {
    let fnName = toCamelFunctionName(ep.method, ep.path);
    let idx = 2;
    while (seenNames.has(fnName)) {
      fnName = `${toCamelFunctionName(ep.method, ep.path)}${idx++}`;
    }
    seenNames.add(fnName);

    const pathParams = ep.pathParams || [];
    const args: string[] = [];
    for (const p of pathParams) args.push(`${p}: string | number`);
    const hasBody = ep.method === 'POST' || ep.method === 'PUT' || ep.method === 'PATCH';
    if (hasBody) args.push('body?: unknown');

    const interpolated = ep.path
      .replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, '${encodeURIComponent(String($1))}')
      .replace(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g, '${encodeURIComponent(String($1))}');

    return `  /** [${ep.backendStatus.toUpperCase()}] ${ep.summary} */
  ${fnName}: (${args.join(', ')}) =>
    apiRequest(\`${interpolated}\`, {
      method: '${ep.method}',${hasBody ? '\n      body: body !== undefined ? JSON.stringify(body) : undefined,' : ''}
    }),`;
  });

  const modelSnippets = overview.models
    .filter((m) => m.kind === 'interface')
    .slice(0, 10)
    .map((m) => m.snippet)
    .join('\n\n');

  const tsContent = `// Client API TypeScript synchronisé — ${overview.repoName}
// Framework détecté : ${overview.detectedFramework}
// Version contrat : ${overview.drift.latestVersion || 'scan live'}

const API_BASE_URL =
  (typeof import.meta !== 'undefined' && (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE_URL) ||
  '${baseUrl}';

let accessToken: string | null = null;
export function setApiToken(token: string | null) {
  accessToken = token;
}

async function apiRequest<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (accessToken) headers.Authorization = \`Bearer \${accessToken}\`;
  const res = await fetch(\`\${API_BASE_URL}\${path}\`, { ...init, headers });
  if (!res.ok) {
    throw new Error(\`Erreur API \${res.status} sur \${path}\`);
  }
  return res.json() as Promise<T>;
}

${modelSnippets ? `// --- Modèles détectés depuis le backend ---\n${modelSnippets}\n\n` : ''}export const ${overview.repoId.replace(/[^a-zA-Z0-9]/g, '') || 'project'}Api = {
${fnBlocks.join('\n\n')}
};
`;

  return {
    filename: `${overview.repoId}-apiClient.ts`,
    contentType: 'text/typescript; charset=utf-8',
    content: tsContent,
  };
}

function safeParseJson(raw: string, fallback: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
