import path from 'node:path';
import type { ManagedRepo } from './gitService.ts';
import {
  buildExternalHttpUrl,
  describeReservedPort,
  getLanServerHost,
  getReservedHostPorts,
} from './networkConfig.ts';
import { atomicWriteJson, safeReadJson, withFileLock } from './storageEngine.ts';
import { getTemplateById } from './templates/stackTemplates.ts';

export type AppEnvironment = 'staging' | 'production';

export interface RepoEnvironmentInstance {
  environment: AppEnvironment;
  branch: string;
  containerName: string;
  composeProject: string;
  networkName: string;
  host: string;
  port: number;
  internalPort: number;
  externalUrl: string;
  healthPath: string;
  healthUrl: string;
  envSecretNamespace: AppEnvironment;
  linkedDeploymentId?: string | null;
  activeSlot?: 'blue' | 'green' | null;
  deployed?: boolean;
  portConflictReason?: string | null;
}

export interface RepoEnvironmentsMap {
  staging: RepoEnvironmentInstance;
  production: RepoEnvironmentInstance;
}

interface StoredRepoEnvEntry {
  repoId: string;
  stagingPort: number;
  productionPort: number;
  internalPort: number;
  healthPath: string;
  updatedAt: string;
}

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getRepoEnvsFilePath(): string {
  return path.join(getWorkspacesRoot(), '_infra', 'repo-environments.json');
}

function slugify(raw: string): string {
  return (
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'app'
  );
}

function pickDistinctPort(preferred: number, used: Set<number>, reserved: Set<number>): number {
  const start = Math.min(64000, Math.max(1024, Math.trunc(preferred) || 8200));
  for (let p = start; p <= 64500; p += 1) {
    if (!used.has(p) && !reserved.has(p)) {
      used.add(p);
      return p;
    }
  }
  for (let p = 10000; p <= 64500; p += 1) {
    if (!used.has(p) && !reserved.has(p)) {
      used.add(p);
      return p;
    }
  }
  return start;
}

interface DeploymentPortHint {
  id: string;
  repoId: string;
  environment: 'staging' | 'production';
  appPort: number;
  containerPort?: number;
  healthPath?: string;
  activeSlot?: 'blue' | 'green';
}

function buildInstance(opts: {
  repo: Pick<ManagedRepo, 'id' | 'name' | 'branchSetup' | 'projectId'>;
  environment: AppEnvironment;
  port: number;
  internalPort: number;
  healthPath: string;
  serverHost: string;
  deploymentHint?: DeploymentPortHint | null;
}): RepoEnvironmentInstance {
  const slug = slugify(opts.repo.name);
  const envShort = opts.environment === 'production' ? 'prod' : 'stg';
  const branch =
    opts.environment === 'production'
      ? opts.repo.branchSetup?.prodBranch || 'main'
      : opts.repo.branchSetup?.stagingBranch || 'develop';
  const projectKey = (opts.repo.projectId || 'default').replace(/[^a-z0-9]+/gi, '_').toLowerCase().slice(0, 20);
  const containerName = `${slug}-${envShort}`;
  const composeProject = `${slug}-${opts.environment}`;
  const networkName = `proj_${projectKey}_${opts.environment}_internal`;
  const effectivePort = opts.deploymentHint?.appPort || opts.port;
  const effectiveInternalPort = opts.deploymentHint?.containerPort || opts.internalPort;
  const effectiveHealthPath = opts.deploymentHint?.healthPath || opts.healthPath || '/health';
  const externalUrl = buildExternalHttpUrl(opts.serverHost, effectivePort);
  const healthUrl = buildExternalHttpUrl(opts.serverHost, effectivePort, effectiveHealthPath);

  const conflictService = describeReservedPort(effectivePort);

  return {
    environment: opts.environment,
    branch,
    containerName,
    composeProject,
    networkName,
    host: opts.serverHost,
    port: effectivePort,
    internalPort: effectiveInternalPort,
    externalUrl,
    healthPath: effectiveHealthPath,
    healthUrl,
    envSecretNamespace: opts.environment,
    linkedDeploymentId: opts.deploymentHint?.id || null,
    activeSlot: opts.deploymentHint?.activeSlot || null,
    deployed: Boolean(opts.deploymentHint),
    portConflictReason: conflictService
      ? `Port ${effectivePort} déjà réservé (${conflictService})`
      : null,
  };
}

export async function ensureRepoEnvironmentInstances(
  repo: Pick<ManagedRepo, 'id' | 'name' | 'templateId' | 'branchSetup' | 'projectId'>,
  deployments: DeploymentPortHint[] = []
): Promise<RepoEnvironmentsMap> {
  const filePath = getRepoEnvsFilePath();
  const tpl = getTemplateById(repo.templateId);
  const serverHost = getLanServerHost();

  const reserved = getReservedHostPorts();

  const entry = await withFileLock(filePath, async () => {
    const raw = await safeReadJson<StoredRepoEnvEntry[]>(filePath, []);
    const items = Array.isArray(raw) ? raw : [];
    const existingIndex = items.findIndex((i) => i.repoId === repo.id);
    const existing = existingIndex >= 0 ? items[existingIndex] : undefined;

    if (
      existing &&
      !reserved.has(existing.productionPort) &&
      !reserved.has(existing.stagingPort) &&
      existing.productionPort !== existing.stagingPort
    ) {
      return existing;
    }

    const used = new Set<number>();
    for (let idx = 0; idx < items.length; idx += 1) {
      if (idx === existingIndex) continue;
      used.add(items[idx].productionPort);
      used.add(items[idx].stagingPort);
    }
    for (const d of deployments) {
      if (Number.isInteger(d.appPort)) used.add(d.appPort);
    }

    // Garder internalPort = tpl.defaultPort (ex: 8000 dans le conteneur Laravel),
    // mais exposer sur un port hôte libre hors ports réservés (Coolify: 8000/6001/6002, Git-Sync: 3000).
    const prodPreferred = Math.max(8200, tpl.defaultPort);
    const productionPort =
      existing && !reserved.has(existing.productionPort) && !used.has(existing.productionPort)
        ? (used.add(existing.productionPort), existing.productionPort)
        : pickDistinctPort(prodPreferred, used, reserved);

    const stagingPreferred = productionPort + 100 <= 64500 ? productionPort + 100 : productionPort + 1;
    const stagingPort =
      existing && !reserved.has(existing.stagingPort) && !used.has(existing.stagingPort)
        ? (used.add(existing.stagingPort), existing.stagingPort)
        : pickDistinctPort(stagingPreferred, used, reserved);

    const updated: StoredRepoEnvEntry = {
      repoId: repo.id,
      stagingPort,
      productionPort,
      internalPort: tpl.defaultPort,
      healthPath: tpl.healthPath || '/health',
      updatedAt: new Date().toISOString(),
    };

    const nextItems =
      existingIndex >= 0
        ? items.map((item, idx) => (idx === existingIndex ? updated : item))
        : [...items, updated];
    await atomicWriteJson(filePath, nextItems, { keepBackup: true });
    return updated;
  });

  const prodDep =
    deployments.find((d) => d.repoId === repo.id && d.environment === 'production') || null;
  const stgDep =
    deployments.find((d) => d.repoId === repo.id && d.environment === 'staging') || null;

  return {
    staging: buildInstance({
      repo,
      environment: 'staging',
      port: entry.stagingPort,
      internalPort: entry.internalPort,
      healthPath: entry.healthPath,
      serverHost,
      deploymentHint: stgDep,
    }),
    production: buildInstance({
      repo,
      environment: 'production',
      port: entry.productionPort,
      internalPort: entry.internalPort,
      healthPath: entry.healthPath,
      serverHost,
      deploymentHint: prodDep,
    }),
  };
}

export async function updateRepoEnvironmentPort(
  repoId: string,
  environment: AppEnvironment,
  newPort: number,
  internalPort?: number,
  healthPath?: string
): Promise<void> {
  const filePath = getRepoEnvsFilePath();
  await withFileLock(filePath, async () => {
    const raw = await safeReadJson<StoredRepoEnvEntry[]>(filePath, []);
    const items = Array.isArray(raw) ? raw : [];
    const idx = items.findIndex((i) => i.repoId === repoId);
    const now = new Date().toISOString();
    if (idx >= 0) {
      const current = items[idx];
      const next: StoredRepoEnvEntry = {
        ...current,
        productionPort: environment === 'production' ? newPort : current.productionPort,
        stagingPort: environment === 'staging' ? newPort : current.stagingPort,
        internalPort: internalPort || current.internalPort,
        healthPath: healthPath || current.healthPath,
        updatedAt: now,
      };
      await atomicWriteJson(
        filePath,
        items.map((item, i) => (i === idx ? next : item)),
        { keepBackup: true }
      );
    } else {
      const otherPort = newPort + 100 <= 64500 ? newPort + 100 : newPort + 1;
      const created: StoredRepoEnvEntry = {
        repoId,
        productionPort: environment === 'production' ? newPort : otherPort,
        stagingPort: environment === 'staging' ? newPort : otherPort,
        internalPort: internalPort || 8000,
        healthPath: healthPath || '/health',
        updatedAt: now,
      };
      await atomicWriteJson(filePath, [...items, created], { keepBackup: true });
    }
  });
}

export async function attachEnvironmentsToRepos<
  T extends { repo: Pick<ManagedRepo, 'id' | 'name' | 'templateId' | 'branchSetup' | 'projectId'> }
>(items: T[], deployments: DeploymentPortHint[] = []): Promise<Array<T & { environments: RepoEnvironmentsMap }>> {
  const results: Array<T & { environments: RepoEnvironmentsMap }> = [];
  for (const item of items) {
    const environments = await ensureRepoEnvironmentInstances(item.repo, deployments);
    results.push({ ...item, environments });
  }
  return results;
}
