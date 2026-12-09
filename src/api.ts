import type {
  AuthSessionState,
  BackupRecord,
  BackupsOverview,
  BackupScheduleFreq,
  BackupTarget,
  BackupTargetType,
  DeployTemplateInfo,
  DockerActionLog,
  DockerOverview,
  FirewallRule,
  HostedPlatform,
  InfraOverview,
  MinioConfigView,
  MinioSyncLog,
  NodeRole,
  PlatformDeploymentRecord,
  PostPullAction,
  ProxyConfigTestResult,
  ProxyRouteItem,
  RepoFileEntry,
  RepoStatusDetail,
  RuntimeHardeningReportItem,
  SecretScanResult,
  SecurityAuditSummary,
  ServerNode,
  SlaDashboardSummary,
  SlaPeriod,
  StackTemplateId,
  SyncLogEntry,
  SyncPolicy,
  SyncStrategy,
  VaultEntryView,
  VaultEnvironment,
} from './types';

// Hold Bearer session token strictly in JS memory (never localStorage/sessionStorage)
let inMemoryAuthToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  inMemoryAuthToken = token;
}

export function setUnauthorizedHandler(fn: (() => void) | null) {
  unauthorizedHandler = fn;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options?.headers as Record<string, string>) || {}),
  };
  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    inMemoryAuthToken = null;
    unauthorizedHandler?.();
  }
  if (!res.ok) {
    throw new Error(data.error || `Erreur HTTP ${res.status}`);
  }
  return data as T;
}

async function downloadWithAuth(url: string, fallbackName: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryAuthToken) {
    headers.Authorization = `Bearer ${inMemoryAuthToken}`;
  }
  const res = await fetch(url, { headers });
  if (res.status === 401) {
    inMemoryAuthToken = null;
    unauthorizedHandler?.();
    throw new Error('Session expirée. Veuillez vous reconnecter.');
  }
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `Téléchargement refusé (${res.status})`);
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objUrl), 2000);
}

export const api = {
  getAuthSession: () => request<AuthSessionState>('/api/auth/session'),

  setupOperator: (username: string, password: string) =>
    request<{ token: string; username: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  login: (username: string, password: string) =>
    request<{ token: string; username: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  listRepos: () => request<{ repos: RepoStatusDetail[] }>('/api/repos'),

  addRepo: (payload: {
    mode: 'github' | 'sandbox';
    name?: string;
    remoteUrl?: string;
    branch?: string;
    token?: string;
  }) => request<{ repo: RepoStatusDetail }>('/api/repos', { method: 'POST', body: JSON.stringify(payload) }),

  removeRepo: (id: string) => request<{ ok: boolean }>(`/api/repos/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getStatus: (id: string) => request<RepoStatusDetail>(`/api/repos/${encodeURIComponent(id)}/status`),

  getDiff: (id: string, file?: string) =>
    request<{ diff: string }>(
      `/api/repos/${encodeURIComponent(id)}/diff${file ? `?file=${encodeURIComponent(file)}` : ''}`
    ),

  listFiles: (id: string) => request<{ files: RepoFileEntry[] }>(`/api/repos/${encodeURIComponent(id)}/files`),

  readFile: (id: string, filePath: string) =>
    request<{ path: string; content: string }>(
      `/api/repos/${encodeURIComponent(id)}/file?path=${encodeURIComponent(filePath)}`
    ),

  writeFile: (id: string, filePath: string, content: string) =>
    request<{ status: RepoStatusDetail }>(`/api/repos/${encodeURIComponent(id)}/files`, {
      method: 'POST',
      body: JSON.stringify({ path: filePath, content }),
    }),

  fetchRepo: (id: string) =>
    request<{ status: RepoStatusDetail }>(`/api/repos/${encodeURIComponent(id)}/fetch`, { method: 'POST' }),

  pull: (id: string) =>
    request<{ status: RepoStatusDetail; message: string; hasConflicts: boolean }>(
      `/api/repos/${encodeURIComponent(id)}/pull`,
      { method: 'POST' }
    ),

  push: (id: string, commitMessage?: string) =>
    request<{ status: RepoStatusDetail; message: string }>(`/api/repos/${encodeURIComponent(id)}/push`, {
      method: 'POST',
      body: JSON.stringify({ commitMessage }),
    }),

  sync: (id: string, commitMessage?: string) =>
    request<{ status: RepoStatusDetail; message: string; hasConflicts: boolean }>(
      `/api/repos/${encodeURIComponent(id)}/sync`,
      { method: 'POST', body: JSON.stringify({ commitMessage }) }
    ),

  resolveConflict: (id: string, filePath: string, resolution: 'ours' | 'theirs') =>
    request<{ status: RepoStatusDetail }>(`/api/repos/${encodeURIComponent(id)}/conflicts/resolve`, {
      method: 'POST',
      body: JSON.stringify({ filePath, resolution }),
    }),

  rollback: (id: string, tagName: string) =>
    request<{ status: RepoStatusDetail }>(`/api/repos/${encodeURIComponent(id)}/rollback`, {
      method: 'POST',
      body: JSON.stringify({ tagName }),
    }),

  updatePolicy: (
    id: string,
    patch: Partial<SyncPolicy> & {
      strategy?: SyncStrategy;
      postPullAction?: PostPullAction;
      token?: string;
      clearToken?: boolean;
      branch?: string;
    }
  ) =>
    request<{ status: RepoStatusDetail }>(`/api/repos/${encodeURIComponent(id)}/policy`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  simulateGithubCommit: (id: string, fileName: string, content: string, commitMessage: string) =>
    request<{ status: RepoStatusDetail }>(`/api/repos/${encodeURIComponent(id)}/simulate-github-commit`, {
      method: 'POST',
      body: JSON.stringify({ fileName, content, commitMessage }),
    }),

  getLogs: () => request<{ logs: SyncLogEntry[] }>('/api/logs'),

  getDockerOverview: () => request<DockerOverview>('/api/docker/overview'),

  controlContainer: (id: string, action: 'restart' | 'start' | 'stop') =>
    request<{ overview: DockerOverview; message: string }>(
      `/api/docker/containers/${encodeURIComponent(id)}/${action}`,
      { method: 'POST' }
    ),

  getContainerLogs: (id: string) =>
    request<{ logs: string }>(`/api/docker/containers/${encodeURIComponent(id)}/logs`),

  getDockerLogs: () => request<{ logs: DockerActionLog[] }>('/api/docker/logs'),

  listPlatforms: () => request<{ platforms: HostedPlatform[] }>('/api/platforms'),

  addPlatform: (payload: {
    name: string;
    url: string;
    environment?: 'production' | 'staging' | 'api';
    linkedRepoId?: string | null;
  }) => request<{ platform: HostedPlatform }>('/api/platforms', { method: 'POST', body: JSON.stringify(payload) }),

  probePlatform: (id: string) =>
    request<{ platform: HostedPlatform }>(`/api/platforms/${encodeURIComponent(id)}/probe`, {
      method: 'POST',
    }),

  removePlatform: (id: string) =>
    request<{ ok: boolean }>(`/api/platforms/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getSecurityAudit: () => request<SecurityAuditSummary>('/api/security/audit'),

  applyRemediation: (
    targetId: string,
    action: 'harden-gitignore' | 'add-security-policy' | 'isolate-compose-db'
  ) =>
    request<{ message: string; audit: SecurityAuditSummary }>('/api/security/remediate', {
      method: 'POST',
      body: JSON.stringify({ targetId, action }),
    }),

  // Reverse Proxy, Certbot SSL & Firewall
  getInfraOverview: () => request<InfraOverview>('/api/infra/overview'),

  addProxyRoute: (payload: {
    domain: string;
    upstream: string;
    engine?: 'nginx' | 'traefik';
    tlsEnabled?: boolean;
    redirectHttps?: boolean;
  }) =>
    request<{ route: ProxyRouteItem }>('/api/infra/proxy/routes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  removeProxyRoute: (id: string) =>
    request<{ ok: boolean }>(`/api/infra/proxy/routes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  testProxyConfig: () =>
    request<{ result: ProxyConfigTestResult }>('/api/infra/proxy/test', {
      method: 'POST',
    }),

  runCertbotRenewCheck: () =>
    request<{ certbotStatus: InfraOverview['certbotStatus'] }>('/api/infra/certbot/renew-check', {
      method: 'POST',
    }),

  addFirewallRule: (payload: {
    port: number;
    protocol: 'tcp' | 'udp' | 'any';
    action: 'ALLOW' | 'DENY' | 'LIMIT';
    from?: string;
    comment?: string;
  }) =>
    request<{ rules: FirewallRule[] }>('/api/infra/firewall/rules', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  removeFirewallRule: (id: string) =>
    request<{ rules: FirewallRule[] }>(`/api/infra/firewall/rules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Database & Docker Volume Backups
  getBackupsOverview: () => request<BackupsOverview>('/api/backups'),

  addBackupTarget: (payload: {
    name: string;
    type: BackupTargetType;
    repoId?: string | null;
    host?: string;
    port?: number;
    database?: string;
    username?: string;
    password?: string;
    volumePathOrName?: string;
    schedule?: BackupScheduleFreq;
    preDeployBackup?: boolean;
    retentionCount?: number;
  }) =>
    request<{ target: BackupTarget }>('/api/backups/targets', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateBackupTarget: (
    id: string,
    patch: Partial<Pick<BackupTarget, 'schedule' | 'preDeployBackup' | 'retentionCount' | 'enabled'>>
  ) =>
    request<{ target: BackupTarget }>(`/api/backups/targets/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  removeBackupTarget: (id: string) =>
    request<{ ok: boolean }>(`/api/backups/targets/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  runBackupNow: (id: string) =>
    request<{ record: BackupRecord }>(`/api/backups/targets/${encodeURIComponent(id)}/run`, {
      method: 'POST',
    }),

  restoreBackup: (recordId: string) =>
    request<{ message: string; safetyRecord?: BackupRecord }>(
      `/api/backups/records/${encodeURIComponent(recordId)}/restore`,
      { method: 'POST' }
    ),

  downloadBackupArchive: (recordId: string, fileName: string) =>
    downloadWithAuth(`/api/backups/records/${encodeURIComponent(recordId)}/download`, fileName),

  deleteBackupRecord: (recordId: string) =>
    request<{ ok: boolean }>(`/api/backups/records/${encodeURIComponent(recordId)}`, {
      method: 'DELETE',
    }),

  // SLA Dashboard & Official Wilaya d'Alger Exports
  getSlaDashboard: (period: SlaPeriod) =>
    request<SlaDashboardSummary>(`/api/sla/overview?period=${encodeURIComponent(period)}`),

  probeAllPlatforms: (period: SlaPeriod) =>
    request<SlaDashboardSummary>('/api/sla/probe-all', {
      method: 'POST',
      body: JSON.stringify({ period }),
    }),

  downloadOfficialCsv: (period: '7d' | '30d') =>
    downloadWithAuth(
      `/api/sla/export.csv?period=${period}`,
      `Rapport-SecOps-SLA-Wilaya-Alger-${period}.csv`
    ),

  downloadOfficialPdf: (period: '7d' | '30d') =>
    downloadWithAuth(
      `/api/sla/export.pdf?period=${period}`,
      `Rapport-Officiel-SecOps-Wilaya-Alger-${period}.pdf`
    ),

  // Multi-Platform PaaS Deploy, Blue/Green & Runtime Hardening
  listDeployTemplates: () => request<{ templates: DeployTemplateInfo[] }>('/api/deploy/templates'),

  listDeployments: () => request<{ deployments: PlatformDeploymentRecord[] }>('/api/deploy/deployments'),

  deployPlatform: (payload: {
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
  }) =>
    request<{ deployment: PlatformDeploymentRecord }>('/api/deploy/provision', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  triggerBlueGreenDeploy: (id: string, simulateHealthFailure = false) =>
    request<{ deployment: PlatformDeploymentRecord; rolledBack: boolean; message: string }>(
      `/api/deploy/deployments/${encodeURIComponent(id)}/blue-green`,
      {
        method: 'POST',
        body: JSON.stringify({ simulateHealthFailure }),
      }
    ),

  rollbackBlueGreenDeploy: (id: string) =>
    request<{ deployment: PlatformDeploymentRecord }>(
      `/api/deploy/deployments/${encodeURIComponent(id)}/rollback`,
      { method: 'POST' }
    ),

  removeDeployment: (id: string) =>
    request<{ ok: boolean }>(`/api/deploy/deployments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  inspectRuntimeHardening: () =>
    request<{ items: RuntimeHardeningReportItem[] }>('/api/deploy/hardening'),

  applyRuntimeHardening: (repoId: string) =>
    request<{ message: string; items: RuntimeHardeningReportItem[] }>(
      `/api/deploy/hardening/${encodeURIComponent(repoId)}/apply`,
      { method: 'POST' }
    ),

  // Encrypted .env Vault & Pre-push Secret Leak Scanner
  listVaultEntries: (repoId: string, env: VaultEnvironment) =>
    request<{ entries: VaultEntryView[] }>(
      `/api/vault/${encodeURIComponent(repoId)}/${encodeURIComponent(env)}`
    ),

  setVaultEntry: (repoId: string, env: VaultEnvironment, key: string, value: string) =>
    request<{ entries: VaultEntryView[] }>(
      `/api/vault/${encodeURIComponent(repoId)}/${encodeURIComponent(env)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ key, value }),
      }
    ),

  deleteVaultEntry: (repoId: string, env: VaultEnvironment, key: string) =>
    request<{ entries: VaultEntryView[] }>(
      `/api/vault/${encodeURIComponent(repoId)}/${encodeURIComponent(env)}/${encodeURIComponent(key)}`,
      { method: 'DELETE' }
    ),

  revealVaultEntry: (repoId: string, env: VaultEnvironment, key: string) =>
    request<{ key: string; value: string }>(
      `/api/vault/${encodeURIComponent(repoId)}/${encodeURIComponent(env)}/${encodeURIComponent(key)}/reveal`,
      { method: 'POST' }
    ),

  materializeVaultEnv: (repoId: string, env: VaultEnvironment) =>
    request<{ ok: boolean; count: number; message: string }>(
      `/api/vault/${encodeURIComponent(repoId)}/${encodeURIComponent(env)}/materialize`,
      { method: 'POST' }
    ),

  scanRepoLeaks: (repoId: string) =>
    request<SecretScanResult>(`/api/vault/${encodeURIComponent(repoId)}/scan-leaks`, {
      method: 'POST',
    }),

  // Multi-Server Linux Nodes (SSH Ed25519) & Sovereign MinIO S3
  listServerNodes: () => request<{ nodes: ServerNode[] }>('/api/nodes'),

  addServerNode: (payload: {
    name: string;
    role: NodeRole;
    host: string;
    wireguardIp?: string;
    sshPort?: number;
    sshUser?: string;
  }) =>
    request<{ node: ServerNode }>('/api/nodes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  testServerNode: (id: string) =>
    request<{ node: ServerNode }>(`/api/nodes/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),

  removeServerNode: (id: string) =>
    request<{ ok: boolean }>(`/api/nodes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getMinioOverview: () =>
    request<{ config: MinioConfigView; syncLogs: MinioSyncLog[] }>('/api/storage/minio'),

  saveMinioConfig: (payload: {
    endpointUrl: string;
    bucket: string;
    region?: string;
    accessKey: string;
    secretKey?: string;
    autoSyncBackups?: boolean;
  }) =>
    request<{ config: MinioConfigView }>('/api/storage/minio', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  testMinioConnection: () =>
    request<{ config: MinioConfigView }>('/api/storage/minio/test', {
      method: 'POST',
    }),

  syncBackupsToMinio: () =>
    request<{ syncedCount: number; failedCount: number; logs: MinioSyncLog[] }>(
      '/api/storage/minio/sync',
      { method: 'POST' }
    ),
};

