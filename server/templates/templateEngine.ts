import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DeployTemplateInfo } from './stackTemplates.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const STACKS_ROOT = path.resolve(__dirname, 'stacks');

export interface StackManifest {
  id: string;
  name: string;
  kind: 'backend' | 'frontend';
  source: string;
  version: string;
  dockerImage: string;
  generatorCommand: string;
  generatedAt: string;
  generationMode: 'official-docker' | 'offline-snapshot';
  needsDockerRefresh: boolean;
  excludedPatterns: string[];
  files: string[];
}

export interface EnvEntry {
  key: string;
  value: string;
  comment?: string;
}

export function getStacksRoot(): string {
  return STACKS_ROOT;
}

function resolveConfinedPath(baseDir: string, relPath: string): string {
  const normalizedBase = path.resolve(baseDir);
  if (!relPath || relPath.includes('\0') || path.isAbsolute(relPath)) {
    throw new Error(`Chemin de fichier invalide : ${relPath}`);
  }
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\.\//, '');
  const resolved = path.resolve(normalizedBase, cleanRel);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error(`Tentative de sortie de répertoire bloquée : ${relPath}`);
  }
  return resolved;
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.lstat(filePath);
    return true;
  } catch {
    return false;
  }
}

export function getStackSnapshotDir(templateId: string): string {
  if (!/^[a-z0-9-]+$/.test(templateId)) {
    throw new Error(`Identifiant de stack invalide : ${templateId}`);
  }
  return resolveConfinedPath(STACKS_ROOT, templateId);
}

export async function loadTemplateManifest(templateId: string): Promise<StackManifest | null> {
  if (!/^[a-z0-9-]+$/.test(templateId)) return null;
  const manifestPath = path.join(getStackSnapshotDir(templateId), 'manifest.json');
  try {
    const raw = await fs.readFile(manifestPath, 'utf-8');
    const parsed = JSON.parse(raw) as StackManifest;
    if (!parsed || !Array.isArray(parsed.files)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function writeIfMissing(
  repoDir: string,
  relPath: string,
  content: string
): Promise<boolean> {
  const targetPath = resolveConfinedPath(repoDir, relPath);
  if (await exists(targetPath)) {
    return false;
  }
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, content, 'utf-8');
  return true;
}

export async function copyTemplateSnapshot(
  templateId: string,
  repoDir: string,
  options: { overwrite?: boolean; onlyFiles?: string[] } = {}
): Promise<{ copied: string[]; skipped: string[]; manifest: StackManifest | null }> {
  const manifest = await loadTemplateManifest(templateId);
  if (!manifest) {
    return { copied: [], skipped: [], manifest: null };
  }

  const snapshotDir = getStackSnapshotDir(templateId);
  const onlySet = options.onlyFiles ? new Set(options.onlyFiles.map((f) => f.replace(/\\/g, '/'))) : null;
  const copied: string[] = [];
  const skipped: string[] = [];

  for (const rel of manifest.files) {
    const normalizedRel = rel.replace(/\\/g, '/');
    if (normalizedRel === 'manifest.json') continue;
    if (onlySet && !onlySet.has(normalizedRel)) continue;

    const srcPath = resolveConfinedPath(snapshotDir, normalizedRel);
    const dstPath = resolveConfinedPath(repoDir, normalizedRel);

    let stat;
    try {
      stat = await fs.lstat(srcPath);
    } catch {
      skipped.push(normalizedRel);
      continue;
    }
    if (stat.isSymbolicLink() || !stat.isFile()) {
      skipped.push(normalizedRel);
      continue;
    }

    if (!options.overwrite && (await exists(dstPath))) {
      skipped.push(normalizedRel);
      continue;
    }

    await fs.mkdir(path.dirname(dstPath), { recursive: true });
    await fs.copyFile(srcPath, dstPath);
    copied.push(normalizedRel);
  }

  return { copied, skipped, manifest };
}

/**
 * Fusionne un fichier .gitignore ligne par ligne sans supprimer aucune règle existante.
 */
export function mergeGitignore(existingContent: string, additions: string[]): string {
  const lines = existingContent
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd());

  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const seen = new Set(lines.map((l) => l.trim()).filter(Boolean));
  for (const raw of additions) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!seen.has(trimmed)) {
      lines.push(trimmed);
      seen.add(trimmed);
    }
  }

  return lines.join('\n') + '\n';
}

/**
 * Extrait les clés actives (non commentées) d'un fichier .env.
 */
export function parseActiveEnvKeys(content: string): Set<string> {
  const keys = new Set<string>();
  for (const rawLine of content.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      keys.add(key);
    }
  }
  return keys;
}

/**
 * Préserve intégralement le .env.example officiel du framework et ajoute
 * uniquement les variables plateforme absentes, sans doublon.
 * Les secrets/mots de passe/clés sont laissés vides ou en placeholder.
 */
export function mergeEnvExample(officialContent: string, platformEntries: EnvEntry[]): string {
  const base = officialContent.replace(/\r\n/g, '\n');
  const existingKeys = parseActiveEnvKeys(base);
  const missing: EnvEntry[] = [];

  for (const entry of platformEntries) {
    const key = entry.key.trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    missing.push({ ...entry, key });
  }

  if (missing.length === 0) {
    return base.endsWith('\n') ? base : base + '\n';
  }

  const lines: string[] = [];
  if (base.trim().length > 0) {
    lines.push(base.endsWith('\n') ? base.slice(0, -1) : base);
    lines.push('');
    lines.push('# Variables plateforme (SecOps & Git Sync)');
  }

  for (const entry of missing) {
    if (entry.comment) {
      lines.push(`# ${entry.comment}`);
    }
    lines.push(`${entry.key}=${entry.value}`);
  }

  return lines.join('\n') + '\n';
}

export function buildPlatformEnvEntries(opts: {
  slug: string;
  domain: string;
  template: DeployTemplateInfo;
  environment: string;
  containerPort: number;
  hostPort: number;
}): EnvEntry[] {
  const dbName = `${opts.slug.replace(/-/g, '_')}_db`;
  const entries: EnvEntry[] = [
    { key: 'APP_ENV', value: opts.environment },
    { key: 'APP_DOMAIN', value: opts.domain },
    { key: 'PORT', value: String(opts.containerPort) },
    { key: 'HOST_PORT', value: String(opts.hostPort) },
  ];

  if (opts.template.dbEngine !== 'none') {
    if (opts.template.id === 'laravel-php') {
      entries.push(
        { key: 'DB_HOST', value: 'db', comment: 'Surcharge Docker Compose (laisser vide en SQLite local)' },
        { key: 'DB_PORT', value: '3306' },
        { key: 'DB_DATABASE', value: dbName },
        { key: 'DB_USERNAME', value: 'app_user' },
        { key: 'DB_PASSWORD', value: '' },
        { key: 'DB_ROOT_PASSWORD', value: '' }
      );
    } else {
      entries.push(
        { key: 'DB_HOST', value: 'db' },
        { key: 'DB_NAME', value: dbName },
        { key: 'DB_USER', value: 'app_user' },
        { key: 'DB_PASSWORD', value: '' }
      );
      if (opts.template.dbEngine === 'mysql') {
        entries.push({ key: 'DB_ROOT_PASSWORD', value: '' });
      }
    }
  }

  return entries;
}

export async function ensureMergedGitignore(repoDir: string, additions: string[]): Promise<boolean> {
  const gitignorePath = resolveConfinedPath(repoDir, '.gitignore');
  const existing = await fs.readFile(gitignorePath, 'utf-8').catch(() => '');
  const merged = mergeGitignore(existing, additions);
  if (merged === existing) return false;
  await fs.writeFile(gitignorePath, merged, 'utf-8');
  return true;
}

export function getPlatformGitignoreAdditions(templateId: string): string[] {
  const common = [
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
  ];
  if (templateId === 'laravel-php') {
    return [
      ...common,
      '/public/build',
      '/public/hot',
      '/public/storage',
      '/bootstrap/cache/*.php',
      '/storage/*.key',
      '.phpunit.result.cache',
    ];
  }
  if (templateId === 'react-native') {
    return [
      ...common,
      '.expo/',
      'web-build/',
      'dist/',
      'expo-env.d.ts',
      'android/',
      'ios/',
      '*.jks',
      '*.p8',
      '*.p12',
      '*.mobileprovision',
    ];
  }
  return common;
}
