import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { OperatorRole } from './authService.ts';
import { getRepoInternalContext, listReposWithStatus, updateRepoProjectAndKind, type ManagedRepo } from './gitService.ts';
import { atomicWriteJson, safeReadJson, withFileLock } from './storageEngine.ts';
import { getTemplateKind } from './templates/stackTemplates.ts';

export type RepoKind = 'backend' | 'frontend';

export interface Project {
  id: string;
  name: string;
  slug: string;
  description?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  isSystem?: boolean;
}

export interface ProjectWithCounts extends Project {
  repoCount: number;
  backendCount: number;
  frontendCount: number;
}

export class ProjectForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectForbiddenError';
  }
}

export class ProjectValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectValidationError';
  }
}

export const DEFAULT_PROJECT_ID = 'proj-default';
export const DEFAULT_PROJECT_SLUG = 'sans-projet';
export const DEFAULT_PROJECT_NAME = 'Sans projet';

function getProjectsFilePath(): string {
  const workspacesRoot = process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
  return path.join(workspacesRoot, 'projects.json');
}

function getRegistryFilePath(): string {
  const workspacesRoot = process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
  return path.join(workspacesRoot, 'registry.json');
}

function slugifyProjectName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function makeDefaultProject(): Project {
  const now = new Date().toISOString();
  return {
    id: DEFAULT_PROJECT_ID,
    name: DEFAULT_PROJECT_NAME,
    slug: DEFAULT_PROJECT_SLUG,
    description: 'Dépôts existants non encore classés dans un projet.',
    createdBy: 'system',
    createdAt: now,
    updatedAt: now,
    isSystem: true,
  };
}

// --- Centralized RBAC Matrix (verified server-side per cell) ---

export function resolveRepoKind(input: { kind?: string; templateId?: string }): RepoKind {
  if (input.templateId && input.templateId.trim()) {
    return getTemplateKind(input.templateId.trim());
  }
  if (input.kind === 'frontend' || input.kind === 'backend') {
    return input.kind;
  }
  return 'backend';
}

export function canCreateProject(role?: OperatorRole): boolean {
  return role === 'secops-lead' || role === 'backend-dev' || role === 'frontend-dev';
}

export function canRenameProject(role?: OperatorRole): boolean {
  return role === 'secops-lead';
}

export function canDeleteProject(role?: OperatorRole): boolean {
  return role === 'secops-lead';
}

export function canCreateRepoOfKind(role: OperatorRole | undefined, kind: RepoKind): boolean {
  if (role === 'secops-lead') return true;
  if (role === 'backend-dev') return kind === 'backend';
  if (role === 'frontend-dev') return kind === 'frontend';
  return false;
}

export function canMutateRepoOfKind(role: OperatorRole | undefined, kind: RepoKind): boolean {
  return canCreateRepoOfKind(role, kind);
}

export function canDeleteRepoOfKind(role: OperatorRole | undefined, kind: RepoKind): boolean {
  return canCreateRepoOfKind(role, kind);
}

// --- Persistence ---

async function readProjectsRaw(): Promise<Project[]> {
  const data = await safeReadJson<Project[]>(getProjectsFilePath(), []);
  return Array.isArray(data) ? data : [];
}

async function writeProjectsRaw(projects: Project[]): Promise<void> {
  await atomicWriteJson(getProjectsFilePath(), projects);
}

async function ensureDefaultProject(): Promise<Project[]> {
  const filePath = getProjectsFilePath();
  return withFileLock(filePath, async () => {
    const projects = await readProjectsRaw();
    if (!projects.some((p) => p.id === DEFAULT_PROJECT_ID)) {
      const next = [makeDefaultProject(), ...projects];
      await writeProjectsRaw(next);
      return next;
    }
    return projects;
  });
}

/**
 * Migration idempotente avec sauvegarde préalable :
 * place tous les dépôts sans projectId dans « Sans projet » et infère leur kind.
 */
export async function migrateReposToProjectsIfNeeded(): Promise<{
  migratedCount: number;
  backupCreated: boolean;
}> {
  await ensureDefaultProject();
  const repos = await listReposWithStatus();
  const toMigrate = repos.filter((r) => !r.repo.projectId || !r.repo.kind);
  if (toMigrate.length === 0) {
    return { migratedCount: 0, backupCreated: false };
  }

  let backupCreated = false;
  const regPath = getRegistryFilePath();
  const bakPath = `${regPath}.pre-phase3.bak`;
  try {
    await fs.access(regPath);
    try {
      await fs.access(bakPath);
    } catch {
      await fs.copyFile(regPath, bakPath);
      backupCreated = true;
    }
  } catch {
    // No registry file yet (fresh workspace)
  }

  for (const item of toMigrate) {
    const nextProjectId = item.repo.projectId || DEFAULT_PROJECT_ID;
    const nextKind = resolveRepoKind({
      kind: item.repo.kind,
      templateId: item.repo.templateId,
    });
    await updateRepoProjectAndKind(item.repo.id, nextProjectId, nextKind);
  }

  return { migratedCount: toMigrate.length, backupCreated };
}

export async function listProjects(): Promise<ProjectWithCounts[]> {
  const projects = await ensureDefaultProject();
  const repos = await listReposWithStatus();

  return projects.map((project) => {
    const assigned = repos.filter(
      (r) => (r.repo.projectId || DEFAULT_PROJECT_ID) === project.id
    );
    const backendCount = assigned.filter(
      (r) => resolveRepoKind({ kind: r.repo.kind, templateId: r.repo.templateId }) === 'backend'
    ).length;
    const frontendCount = assigned.filter(
      (r) => resolveRepoKind({ kind: r.repo.kind, templateId: r.repo.templateId }) === 'frontend'
    ).length;

    return {
      ...project,
      repoCount: assigned.length,
      backendCount,
      frontendCount,
    };
  });
}

export async function getProjectDetail(id: string) {
  const projects = await listProjects();
  const project = projects.find((p) => p.id === id || p.slug === id);
  if (!project) {
    throw new ProjectValidationError(`Projet introuvable (${id}).`);
  }
  const allRepos = await listReposWithStatus();
  const repos = allRepos.filter((r) => (r.repo.projectId || DEFAULT_PROJECT_ID) === project.id);
  const backend = repos.filter(
    (r) => resolveRepoKind({ kind: r.repo.kind, templateId: r.repo.templateId }) === 'backend'
  );
  const frontend = repos.filter(
    (r) => resolveRepoKind({ kind: r.repo.kind, templateId: r.repo.templateId }) === 'frontend'
  );
  return { project, repos, backend, frontend };
}

export async function createProject(
  input: { name: string; description?: string },
  actor: string,
  actorRole?: OperatorRole
): Promise<Project> {
  if (!canCreateProject(actorRole)) {
    throw new ProjectForbiddenError('Permission insuffisante pour créer un projet.');
  }

  const name = (input.name || '').trim();
  if (name.length < 2 || name.length > 80) {
    throw new ProjectValidationError('Le nom du projet doit contenir entre 2 et 80 caractères.');
  }
  const slug = slugifyProjectName(name);
  if (!slug) {
    throw new ProjectValidationError('Nom de projet invalide (aucun caractère alphanumérique).');
  }

  await ensureDefaultProject();
  return withFileLock(getProjectsFilePath(), async () => {
    const projects = await readProjectsRaw();
    if (projects.some((p) => p.slug === slug)) {
      throw new ProjectValidationError(`Un projet avec l’identifiant « ${slug} » existe déjà.`);
    }
    const now = new Date().toISOString();
    const created: Project = {
      id: `proj-${crypto.randomBytes(4).toString('hex')}`,
      name,
      slug,
      description: input.description?.trim().slice(0, 240) || undefined,
      createdBy: actor || 'operator',
      createdAt: now,
      updatedAt: now,
    };
    await writeProjectsRaw([...projects, created]);
    return created;
  });
}

export async function updateProject(
  id: string,
  patch: { name?: string; description?: string },
  actorRole?: OperatorRole
): Promise<Project> {
  if (!canRenameProject(actorRole)) {
    throw new ProjectForbiddenError('Seul le Responsable SecOps peut renommer un projet.');
  }
  if (id === DEFAULT_PROJECT_ID) {
    throw new ProjectValidationError('Le projet système « Sans projet » ne peut pas être renommé.');
  }

  return withFileLock(getProjectsFilePath(), async () => {
    const projects = await readProjectsRaw();
    const idx = projects.findIndex((p) => p.id === id);
    if (idx === -1) {
      throw new ProjectValidationError(`Projet introuvable (${id}).`);
    }
    const current = projects[idx];
    let nextName = current.name;
    let nextSlug = current.slug;
    if (typeof patch.name === 'string' && patch.name.trim()) {
      const trimmed = patch.name.trim();
      if (trimmed.length < 2 || trimmed.length > 80) {
        throw new ProjectValidationError('Le nom du projet doit contenir entre 2 et 80 caractères.');
      }
      const slug = slugifyProjectName(trimmed);
      if (projects.some((p, i) => i !== idx && p.slug === slug)) {
        throw new ProjectValidationError(`Un autre projet utilise déjà l’identifiant « ${slug} ».`);
      }
      nextName = trimmed;
      nextSlug = slug;
    }
    const updated: Project = {
      ...current,
      name: nextName,
      slug: nextSlug,
      description:
        typeof patch.description === 'string'
          ? patch.description.trim().slice(0, 240) || undefined
          : current.description,
      updatedAt: new Date().toISOString(),
    };
    projects[idx] = updated;
    await writeProjectsRaw(projects);
    return updated;
  });
}

export async function deleteProject(id: string, actorRole?: OperatorRole): Promise<{ ok: boolean }> {
  if (!canDeleteProject(actorRole)) {
    throw new ProjectForbiddenError('Seul le Responsable SecOps peut supprimer un projet.');
  }
  if (id === DEFAULT_PROJECT_ID) {
    throw new ProjectValidationError('Le projet système « Sans projet » ne peut pas être supprimé.');
  }

  const repos = await listReposWithStatus();
  const count = repos.filter((r) => (r.repo.projectId || DEFAULT_PROJECT_ID) === id).length;
  if (count > 0) {
    throw new ProjectValidationError(
      `Impossible de supprimer ce projet : il contient encore ${count} dépôt(s). Déplacez-les d’abord.`
    );
  }

  return withFileLock(getProjectsFilePath(), async () => {
    const projects = await readProjectsRaw();
    const next = projects.filter((p) => p.id !== id);
    if (next.length === projects.length) {
      throw new ProjectValidationError(`Projet introuvable (${id}).`);
    }
    await writeProjectsRaw(next);
    return { ok: true };
  });
}

export async function moveRepoToProject(
  repoId: string,
  targetProjectId: string,
  actorRole?: OperatorRole
): Promise<{ repoId: string; projectId: string; kind: RepoKind }> {
  const { repo } = await getRepoInternalContext(repoId);
  const kind = resolveRepoKind({ kind: repo.kind, templateId: repo.templateId });
  if (!canMutateRepoOfKind(actorRole, kind)) {
    throw new ProjectForbiddenError(
      `Permission refusée : votre rôle (${actorRole || 'inconnu'}) ne peut pas déplacer un dépôt ${kind}.`
    );
  }

  const projects = await ensureDefaultProject();
  if (!projects.some((p) => p.id === targetProjectId)) {
    throw new ProjectValidationError(`Projet cible introuvable (${targetProjectId}).`);
  }

  await updateRepoProjectAndKind(repoId, targetProjectId, kind);
  return { repoId, projectId: targetProjectId, kind };
}

export function getEffectiveRepoKind(repo: Pick<ManagedRepo, 'kind' | 'templateId'>): RepoKind {
  return resolveRepoKind({ kind: repo.kind, templateId: repo.templateId });
}
