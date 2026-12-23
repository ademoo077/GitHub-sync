import type {
  ApiTestResponse,
  AuthSessionState,
  BackupRecord,
  BackupsOverview,
  BackupScheduleFreq,
  BackupTarget,
  BackupTargetType,
  ComponentCatalogItem,
  ComponentCredentials,
  ComponentEnvironment,
  ComponentType,
  ContainerExecResult,
  ContainerUpsertInput,
  DbConsoleEngine,
  DbConsoleResult,
  DeleteProjectOptions,
  DeleteProjectResult,
  DeployTemplateInfo,
  DockerActionLog,
  DockerBuildResult,
  DockerImageInfo,
  DockerOverview,
  FeedbackCategory,
  FeedbackItem,
  FeedbackPriority,
  FeedbackStatus,
  FirewallRule,
  FrontendHubOverview,
  FrontendHubSyncNote,
  GithubActionRunInfo,
  GithubConfigStatus,
  GithubOrgCatalogResponse,
  GithubVerifyResult,
  GithubWorkflowFileInfo,
  HostedPlatform,
  InfraOverview,
  MigrationAction,
  MigrationFramework,
  MigrationHistoryRecord,
  MinioConfigView,
  MinioSyncLog,
  NodeDiagnosticCommand,
  NodeDiagnosticResult,
  NodeRole,
  ObservabilityMetricsResponse,
  OpenApiInspectResult,
  OperatorRole,
  PlatformDeploymentRecord,
  PostPullAction,
  PreviewEnvironmentRecord,
  Project,
  ProjectComponentView,
  ProjectWithCounts,
  ProvisioningPipelineRun,
  ProxyConfigTestResult,
  ProxyRouteItem,
  RepoCreationDefaults,
  RepoCreationProgressEvent,
  RepoFileEntry,
  RepoKind,
  RepoQuickstart,
  RepoStatusDetail,
  RepoWorkflowState,
  RuntimeHardeningReportItem,
  ScaffoldDiffReport,
  ScaffoldRepairResult,
  SecopsOverviewResponse,
  SecopsProjectRequest,
  SecopsSecurityPolicy,
  SecopsWaiverRecord,
  SecopsWaiverRule,
  SecopsWorkflowState,
  SecretScanResult,
  SecurityAuditSummary,
  SeedFileEntry,
  ServerNode,
  SlaDashboardSummary,
  SlaPeriod,
  StackTemplateId,
  SyncLogEntry,
  SyncPolicy,
  SyncStrategy,
  TargetArch,
  TeamUserView,
  VaultEntryView,
  VaultEnvironment,
  WorkspaceDbOverview,
} from './types';

// Hold Bearer session token strictly in JS memory (never localStorage/sessionStorage)
let inMemoryAuthToken: string | null = null;
let unauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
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
    request<{ token: string; username: string; role: OperatorRole; displayName: string }>(
      '/api/auth/setup',
      {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      }
    ),

  login: (username: string, password: string) =>
    request<{ token: string; username: string; role: OperatorRole; displayName: string }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      }
    ),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  listTeamUsers: () => request<{ users: TeamUserView[] }>('/api/auth/users'),

  createTeamUser: (payload: {
    username: string;
    displayName?: string;
    password: string;
    role: OperatorRole;
  }) =>
    request<{ user: TeamUserView }>('/api/auth/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateTeamUser: (
    id: string,
    patch: { displayName?: string; role?: OperatorRole; active?: boolean; password?: string }
  ) =>
    request<{ user: TeamUserView }>(`/api/auth/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteTeamUser: (id: string) =>
    request<{ ok: boolean }>(`/api/auth/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listProjects: () =>
    request<{ projects: ProjectWithCounts[]; lanNetwork?: { serverHost: string; subnet: string } }>(
      '/api/projects'
    ),

  getProject: (id: string) =>
    request<{
      project: ProjectWithCounts;
      repos: RepoStatusDetail[];
      backend: RepoStatusDetail[];
      frontend: RepoStatusDetail[];
    }>(`/api/projects/${encodeURIComponent(id)}`),

  createProject: (payload: { name: string; description?: string }) =>
    request<{ project: Project }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProject: (id: string, patch: { name?: string; description?: string }) =>
    request<{ project: Project }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteProject: (id: string) =>
    request<{ ok: boolean }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  moveRepoToProject: (repoId: string, projectId: string) =>
    request<{ repoId: string; projectId: string; kind: RepoKind }>(
      `/api/repos/${encodeURIComponent(repoId)}/project`,
      {
        method: 'PATCH',
        body: JSON.stringify({ projectId }),
      }
    ),

  // Project Components (PostgreSQL 18, Redis 8.2, Garage S3)
  getComponentCatalog: () =>
    request<{ catalog: ComponentCatalogItem[] }>('/api/components/catalog'),

  listProjectComponents: (projectId: string) =>
    request<{ components: ProjectComponentView[]; lanNetwork?: { serverHost: string; subnet: string } }>(
      `/api/projects/${encodeURIComponent(projectId)}/components`
    ),

  createProjectComponent: (
    projectId: string,
    payload: {
      type: ComponentType;
      name: string;
      environment: ComponentEnvironment | 'both';
      createBoth?: boolean;
    }
  ) =>
    request<{
      component: ProjectComponentView;
      credentials: ComponentCredentials;
      components?: ProjectComponentView[];
      pairGroupId?: string;
      credentialsByEnv?: {
        staging: ComponentCredentials;
        production: ComponentCredentials;
      };
    }>(
      `/api/projects/${encodeURIComponent(projectId)}/components`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  revealComponentCredentials: (componentId: string) =>
    request<{ component: ProjectComponentView; credentials: ComponentCredentials }>(
      `/api/components/${encodeURIComponent(componentId)}/credentials`,
      { method: 'POST' }
    ),

  getComponentCompose: (componentId: string) =>
    request<{ component: ProjectComponentView; composeYaml: string }>(
      `/api/components/${encodeURIComponent(componentId)}/compose`
    ),

  restartComponent: (componentId: string) =>
    request<{ component: ProjectComponentView }>(
      `/api/components/${encodeURIComponent(componentId)}/restart`,
      { method: 'POST' }
    ),

  regenerateComponentCredentials: (componentId: string) =>
    request<{ component: ProjectComponentView; credentials: ComponentCredentials }>(
      `/api/components/${encodeURIComponent(componentId)}/regenerate`,
      { method: 'POST' }
    ),

  deleteComponent: (componentId: string, confirmName: string) =>
    request<{ ok: boolean; backupPath: string }>(
      `/api/components/${encodeURIComponent(componentId)}`,
      {
        method: 'DELETE',
        body: JSON.stringify({ confirmName }),
      }
    ),

  listRepos: () => request<{ repos: RepoStatusDetail[] }>('/api/repos'),

  getRepoCreationDefaults: () =>
    request<RepoCreationDefaults>('/api/repos/creation-defaults'),

  listGithubOrgRepos: (params?: { q?: string; org?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.org?.trim()) qs.set('org', params.org.trim());
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<GithubOrgCatalogResponse>(`/api/repos/org-catalog${suffix}`);
  },

  getGithubStatus: () => request<GithubConfigStatus>('/api/repos/github-status'),

  verifyGithubConnection: (payload: { token?: string; org?: string }) =>
    request<GithubVerifyResult>('/api/repos/github-verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  saveGithubAppConfig: (payload: {
    appId: string;
    installationId: string;
    privateKeyPem: string;
    webhookSecret?: string;
  }) =>
    request<GithubVerifyResult>('/api/repos/github-app', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  deleteGithubAppConfig: () =>
    request<{ ok: boolean }>('/api/repos/github-app', { method: 'DELETE' }),

  saveGlobalGithubPat: (token: string) =>
    request<GithubVerifyResult>('/api/repos/github-pat', {
      method: 'PUT',
      body: JSON.stringify({ token }),
    }),

  deleteGlobalGithubPat: () =>
    request<{ ok: boolean }>('/api/repos/github-pat', { method: 'DELETE' }),

  saveDefaultGithubOrg: (org: string) =>
    request<{ defaultOrg: string; verify: GithubVerifyResult | null }>('/api/repos/github-org', {
      method: 'PUT',
      body: JSON.stringify({ org }),
    }),

  deleteDefaultGithubOrg: () =>
    request<{ ok: boolean }>('/api/repos/github-org', { method: 'DELETE' }),

  addRepo: (payload: {
    mode: 'github' | 'github-create' | 'sandbox';
    name?: string;
    remoteUrl?: string;
    githubRepoName?: string;
    description?: string;
    privateRepo?: boolean;
    org?: string;
    branch?: string;
    token?: string;
    templateId?: string;
    projectId?: string;
    kind?: RepoKind;
  }) =>
    request<{ repo: RepoStatusDetail; quickstart?: RepoQuickstart }>('/api/repos', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createRepoStream: async (
    payload: {
      mode: 'github' | 'github-create' | 'sandbox';
      name?: string;
      remoteUrl?: string;
      githubRepoName?: string;
      description?: string;
      privateRepo?: boolean;
      org?: string;
      branch?: string;
      token?: string;
      templateId?: string;
      projectId?: string;
      kind?: RepoKind;
    },
    onEvent: (event: RepoCreationProgressEvent) => void
  ): Promise<{ repo: RepoStatusDetail; quickstart: RepoQuickstart }> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (inMemoryAuthToken) {
      headers.Authorization = `Bearer ${inMemoryAuthToken}`;
    }
    const res = await fetch('/api/repos/create-stream', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (res.status === 401) {
      inMemoryAuthToken = null;
      unauthorizedHandler?.();
      throw new Error('Session expirée. Veuillez vous reconnecter.');
    }
    if (!res.ok || !res.body) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `Erreur HTTP ${res.status}`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalRepo: RepoStatusDetail | null = null;
    let finalQuickstart: RepoQuickstart | null = null;
    let finalError: string | null = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() || '';
      for (const frame of frames) {
        const line = frame.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        try {
          const ev = JSON.parse(line.slice(6)) as RepoCreationProgressEvent;
          onEvent(ev);
          if (ev.step === 'done') {
            if (ev.status === 'failed') {
              finalError = ev.error || 'Échec de la création du dépôt.';
            } else if (ev.repo && ev.quickstart) {
              finalRepo = ev.repo;
              finalQuickstart = ev.quickstart;
            }
          }
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }

    if (finalError) throw new Error(finalError);
    if (!finalRepo || !finalQuickstart) {
      throw new Error('Flux de création interrompu avant la fin.');
    }
    return { repo: finalRepo, quickstart: finalQuickstart };
  },

  getScaffoldDiff: (id: string, templateId?: string) => {
    const qs = templateId ? `?templateId=${encodeURIComponent(templateId)}` : '';
    return request<ScaffoldDiffReport>(`/api/repos/${encodeURIComponent(id)}/scaffold-diff${qs}`);
  },

  repairScaffold: (id: string, payload?: { templateId?: string; baseBranch?: string }) =>
    request<ScaffoldRepairResult>(`/api/repos/${encodeURIComponent(id)}/scaffold-repair`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    }),

  completeBranches: (id: string) =>
    request<{ status: RepoStatusDetail }>(`/api/repos/${encodeURIComponent(id)}/complete-branches`, {
      method: 'POST',
    }),

  linkRepoToGithub: (
    id: string,
    payload: {
      repoName: string;
      description?: string;
      privateRepo?: boolean;
      org?: string;
      token?: string;
    }
  ) =>
    request<{ status: RepoStatusDetail; htmlUrl: string }>(
      `/api/repos/${encodeURIComponent(id)}/link-github`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  removeRepo: (id: string, options?: DeleteProjectOptions) =>
    request<DeleteProjectResult>(`/api/repos/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      body: JSON.stringify(options || {}),
    }),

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

  upsertContainer: (payload: ContainerUpsertInput) =>
    request<{ overview: DockerOverview; message: string; composePath: string }>(
      '/api/docker/containers',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  removeContainer: (id: string, repoId?: string) =>
    request<{ overview: DockerOverview; message: string }>(
      `/api/docker/containers/${encodeURIComponent(id)}${
        repoId ? `?repoId=${encodeURIComponent(repoId)}` : ''
      }`,
      { method: 'DELETE' }
    ),

  getWorkspaceCompose: (repoId: string) =>
    request<{ repoId: string; fileName: string; yaml: string }>(
      `/api/docker/compose/${encodeURIComponent(repoId)}`
    ),

  saveWorkspaceCompose: (repoId: string, yaml: string) =>
    request<{ overview: DockerOverview; message: string }>(
      `/api/docker/compose/${encodeURIComponent(repoId)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ yaml }),
      }
    ),

  listDockerImages: () => request<{ images: DockerImageInfo[] }>('/api/docker/images'),

  buildDockerImage: (payload: {
    repoId: string;
    imageName: string;
    tag?: string;
    platforms?: TargetArch[];
    dockerfileContent?: string;
  }) =>
    request<DockerBuildResult>('/api/docker/images/build', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  removeDockerImage: (id: string) =>
    request<{ ok: boolean }>(`/api/docker/images/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getWorkspaceDockerfile: (repoId: string) =>
    request<{
      repoId: string;
      exists: boolean;
      dockerfile: string;
      dockerBakeHcl: string | null;
    }>(`/api/docker/dockerfile/${encodeURIComponent(repoId)}`),

  getDockerfilePreset: (stack: string) =>
    request<{ dockerfile: string }>(`/api/docker/dockerfile-preset/${encodeURIComponent(stack)}`),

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

  getNextDeployPort: (nodeId?: string, preferredPort = 3000) =>
    request<{ nodeId: string; suggestedPort: number; greenPort: number; usedPorts: number[] }>(
      `/api/deploy/next-port?${new URLSearchParams({
        ...(nodeId ? { nodeId } : {}),
        preferredPort: String(preferredPort),
      }).toString()}`
    ),

  listDeployments: () => request<{ deployments: PlatformDeploymentRecord[] }>('/api/deploy/deployments'),

  deployPlatform: (payload: {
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

  reallocateDeploymentPort: (id: string, port?: number) =>
    request<{
      deployment: PlatformDeploymentRecord;
      previousPort: number;
      newPort: number;
      externalUrl: string;
      restarted: boolean;
      message: string;
    }>(`/api/deploy/deployments/${encodeURIComponent(id)}/reallocate-port`, {
      method: 'POST',
      body: JSON.stringify(port !== undefined ? { port } : {}),
    }),

  removeDeployment: (id: string, options?: DeleteProjectOptions) =>
    request<DeleteProjectResult>(`/api/deploy/deployments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      body: JSON.stringify(options || {}),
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

  regenerateServerNodeKey: (id: string) =>
    request<{ node: ServerNode }>(`/api/nodes/${encodeURIComponent(id)}/regenerate-key`, {
      method: 'POST',
    }),

  execNodeDiagnostic: (id: string, commandKey: NodeDiagnosticCommand) =>
    request<{ result: NodeDiagnosticResult }>(`/api/nodes/${encodeURIComponent(id)}/exec-check`, {
      method: 'POST',
      body: JSON.stringify({ commandKey }),
    }),

  removeServerNode: (id: string) =>
    request<{ ok: boolean }>(`/api/nodes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // CI/CD Workflows, GitHub Actions & PR Preview Environments
  getRepoWorkflow: (repoId: string) =>
    request<RepoWorkflowState>(`/api/cicd/${encodeURIComponent(repoId)}/workflow`),

  generateRepoWorkflow: (
    repoId: string,
    payload: {
      templateId?: string;
      domain?: string;
      port?: number;
      healthPath?: string;
      branch?: string;
      commitAndPush?: boolean;
    }
  ) =>
    request<{
      repoId: string;
      filePath: string;
      yaml: string;
      pushed: boolean;
      pushError?: string;
    }>(`/api/cicd/${encodeURIComponent(repoId)}/workflow/generate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listGithubRuns: (repoId: string) =>
    request<{
      githubConnected: boolean;
      ownerRepo: string | null;
      workflows: GithubWorkflowFileInfo[];
      runs: GithubActionRunInfo[];
      error?: string;
    }>(`/api/cicd/${encodeURIComponent(repoId)}/actions/runs`),

  dispatchGithubWorkflow: (repoId: string, workflowFile = 'ci-cd.yml', ref?: string) =>
    request<{ ok: boolean; message: string }>(
      `/api/cicd/${encodeURIComponent(repoId)}/actions/dispatch`,
      {
        method: 'POST',
        body: JSON.stringify({ workflowFile, ref }),
      }
    ),

  listPreviews: (repoId?: string) =>
    request<{ previews: PreviewEnvironmentRecord[] }>(
      `/api/cicd/previews${repoId ? `?repoId=${encodeURIComponent(repoId)}` : ''}`
    ),

  deployPreview: (payload: {
    repoId: string;
    prNumber: number;
    branch?: string;
    commitSha?: string;
    nodeId?: string;
    domainBase?: string;
    proxyEngine?: 'nginx' | 'traefik';
  }) =>
    request<{ preview: PreviewEnvironmentRecord }>('/api/cicd/previews', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  probePreview: (id: string) =>
    request<{ preview: PreviewEnvironmentRecord }>(
      `/api/cicd/previews/${encodeURIComponent(id)}/probe`,
      { method: 'POST' }
    ),

  destroyPreview: (id: string) =>
    request<{ ok: boolean; removedId: string }>(
      `/api/cicd/previews/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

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

  // Database Migrations, Seeds & SQL/Redis Console
  getDbStudioOverview: (repoId: string, framework?: MigrationFramework) =>
    request<WorkspaceDbOverview>(
      `/api/db-studio/${encodeURIComponent(repoId)}${
        framework ? `?framework=${encodeURIComponent(framework)}` : ''
      }`
    ),

  runDbMigration: (repoId: string, framework: MigrationFramework, action: MigrationAction) =>
    request<{ record: MigrationHistoryRecord; overview: WorkspaceDbOverview }>(
      `/api/db-studio/${encodeURIComponent(repoId)}/migrations`,
      {
        method: 'POST',
        body: JSON.stringify({ framework, action }),
      }
    ),

  saveDbSeed: (repoId: string, fileName: string, content: string) =>
    request<{ seedFiles: SeedFileEntry[] }>(`/api/db-studio/${encodeURIComponent(repoId)}/seeds`, {
      method: 'PUT',
      body: JSON.stringify({ fileName, content }),
    }),

  deleteDbSeed: (repoId: string, fileName: string) =>
    request<{ seedFiles: SeedFileEntry[] }>(
      `/api/db-studio/${encodeURIComponent(repoId)}/seeds/${encodeURIComponent(fileName)}`,
      { method: 'DELETE' }
    ),

  runDbSeed: (
    repoId: string,
    fileName: string,
    conn?: {
      engine?: DbConsoleEngine;
      host?: string;
      port?: number;
      database?: string;
      username?: string;
      password?: string;
    }
  ) =>
    request<DbConsoleResult>(
      `/api/db-studio/${encodeURIComponent(repoId)}/seeds/${encodeURIComponent(fileName)}/run`,
      {
        method: 'POST',
        body: JSON.stringify(conn || {}),
      }
    ),

  runDbConsoleQuery: (payload: {
    engine: DbConsoleEngine;
    host?: string;
    port?: number;
    database?: string;
    username?: string;
    password?: string;
    query: string;
  }) =>
    request<DbConsoleResult>('/api/db-studio/console', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Backend Observability, Exec Terminal, Live Logs & API Tester
  getObservabilityMetrics: () => request<ObservabilityMetricsResponse>('/api/observability/metrics'),

  execContainerCommand: (containerId: string, command: string) =>
    request<ContainerExecResult>(
      `/api/observability/containers/${encodeURIComponent(containerId)}/exec`,
      {
        method: 'POST',
        body: JSON.stringify({ command }),
      }
    ),

  streamContainerLogs: (
    containerId: string,
    onLine: (line: string) => void,
    onError?: (msg: string) => void
  ): (() => void) => {
    const controller = new AbortController();
    const headers: Record<string, string> = {};
    if (inMemoryAuthToken) {
      headers.Authorization = `Bearer ${inMemoryAuthToken}`;
    }

    void (async () => {
      try {
        const res = await fetch(
          `/api/observability/containers/${encodeURIComponent(containerId)}/logs/stream`,
          { headers, signal: controller.signal }
        );
        if (!res.ok || !res.body) {
          throw new Error(`Flux logs refusé (${res.status})`);
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';
          for (const frame of frames) {
            const dataLine = frame
              .split('\n')
              .find((l) => l.startsWith('data: '));
            if (!dataLine) continue;
            try {
              const payload = JSON.parse(dataLine.slice(6)) as { line?: string };
              if (payload.line) onLine(payload.line);
            } catch {
              // ignore malformed SSE frame
            }
          }
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          onError?.(err instanceof Error ? err.message : 'Flux interrompu');
        }
      }
    })();

    return () => controller.abort();
  },

  inspectOpenApi: (repoId: string) =>
    request<OpenApiInspectResult>(`/api/observability/openapi/${encodeURIComponent(repoId)}`),

  scaffoldOpenApi: (repoId: string) =>
    request<OpenApiInspectResult>(
      `/api/observability/openapi/${encodeURIComponent(repoId)}/scaffold`,
      { method: 'POST' }
    ),

  runApiTest: (payload: {
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string;
  }) =>
    request<ApiTestResponse>('/api/observability/api-test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  downloadPlatformDocsPdf: () =>
    downloadWithAuth('/api/docs/platform.pdf', 'Documentation-Complete-SecOps-GitSync.pdf'),

  // Phase 3: Resumable E2E Provisioning Pipelines
  listPipelines: () => request<{ pipelines: ProvisioningPipelineRun[] }>('/api/deploy/pipelines'),

  getPipeline: (id: string) =>
    request<{ pipeline: ProvisioningPipelineRun }>(`/api/deploy/pipelines/${encodeURIComponent(id)}`),

  startPipeline: (payload: {
    name: string;
    domain: string;
    templateId?: string;
    environment?: 'production' | 'staging';
    nodeId?: string;
    proxyEngine?: 'nginx' | 'traefik';
    appPort?: number;
    cpuLimit?: string;
    memoryLimitMb?: number;
    hardenRuntime?: boolean;
    installDependencies?: boolean;
    githubRepoName?: string;
    githubPrivate?: boolean;
    githubOrg?: string;
    branch?: string;
    githubToken?: string;
    webhookBaseUrl?: string;
    secopsRequestId?: string;
  }) =>
    request<{ pipeline: ProvisioningPipelineRun }>('/api/deploy/pipelines', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resumePipeline: (
    id: string,
    payload?: {
      githubToken?: string;
      webhookBaseUrl?: string;
      githubRepoName?: string;
      githubOrg?: string;
    }
  ) =>
    request<{ pipeline: ProvisioningPipelineRun }>(
      `/api/deploy/pipelines/${encodeURIComponent(id)}/resume`,
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      }
    ),

  cleanupPipeline: (
    id: string,
    payload: {
      confirm: boolean;
      deleteLocalWorkspace?: boolean;
      deleteGithubRemote?: boolean;
      githubToken?: string;
    }
  ) =>
    request<{
      ok: boolean;
      pipelineId: string;
      deletedLocalWorkspace: boolean;
      deletedGithubRepo: boolean;
      githubWarning?: string;
    }>(`/api/deploy/pipelines/${encodeURIComponent(id)}/cleanup`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Phase 4: SecOps Governance, Security Gate, Waivers & Audit
  getSecopsOverview: () => request<SecopsOverviewResponse>('/api/secops/overview'),

  createSecopsRequest: (payload: {
    projectName: string;
    domain: string;
    templateId: string;
    justification?: string;
    repoId?: string;
    pipelineId?: string;
  }) =>
    request<{ request: SecopsProjectRequest }>('/api/secops/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  transitionSecopsRequest: (
    id: string,
    payload: {
      targetState: SecopsWorkflowState;
      note?: string;
      rejectionReason?: string;
      repoId?: string;
      prNumber?: number;
      pipelineId?: string;
    }
  ) =>
    request<{ request: SecopsProjectRequest }>(
      `/api/secops/requests/${encodeURIComponent(id)}/transition`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  recordSecopsScan: (payload: {
    requestId?: string;
    repoId: string;
    source: string;
    criticalCount: number;
    highCount: number;
    secretLeaks: number;
    codeqlPassed: boolean;
    sbomGenerated: boolean;
  }) =>
    request<{ request: SecopsProjectRequest | null }>(
      '/api/secops/scans',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  updateSecopsPolicy: (payload: Partial<SecopsSecurityPolicy>) =>
    request<{ policy: SecopsSecurityPolicy }>('/api/secops/policy', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  createSecopsWaiver: (payload: {
    repoId: string;
    rule: SecopsWaiverRule;
    reason: string;
    expiresAt: string;
  }) =>
    request<{ waiver: SecopsWaiverRecord }>('/api/secops/waivers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  revokeSecopsWaiver: (id: string) =>
    request<{ waiver: SecopsWaiverRecord }>(`/api/secops/waivers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Platform Feedback
  listFeedbacks: () => request<{ feedbacks: FeedbackItem[] }>('/api/feedbacks'),

  createFeedback: (payload: {
    title: string;
    message: string;
    category: FeedbackCategory;
    priority: FeedbackPriority;
    rating?: number | null;
    contextTab?: string | null;
  }) =>
    request<{ feedback: FeedbackItem }>('/api/feedbacks', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFeedback: (
    id: string,
    patch: { status?: FeedbackStatus; adminNote?: string | null }
  ) =>
    request<{ feedback: FeedbackItem }>(`/api/feedbacks/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteFeedback: (id: string) =>
    request<{ ok: boolean }>(`/api/feedbacks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Frontend Sync Hub (Backend ↔ Frontend API Contract & Collaboration)
  getFrontendHubOverview: (repoId: string) =>
    request<FrontendHubOverview>(`/api/frontend-hub/${encodeURIComponent(repoId)}`),

  upsertFrontendHubEndpoint: (
    repoId: string,
    payload: {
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
    }
  ) =>
    request<FrontendHubOverview>(`/api/frontend-hub/${encodeURIComponent(repoId)}/endpoints`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFrontendHubEndpointMeta: (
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
    }
  ) =>
    request<FrontendHubOverview>(
      `/api/frontend-hub/${encodeURIComponent(repoId)}/endpoints/${encodeURIComponent(endpointId)}`,
      {
        method: 'PUT',
        body: JSON.stringify(patch),
      }
    ),

  deleteFrontendHubEndpoint: (repoId: string, endpointId: string) =>
    request<FrontendHubOverview>(
      `/api/frontend-hub/${encodeURIComponent(repoId)}/endpoints/${encodeURIComponent(endpointId)}`,
      { method: 'DELETE' }
    ),

  updateFrontendHubIntegration: (
    repoId: string,
    endpointId: string,
    patch: {
      frontendStatus: string;
      frontendScreen?: string;
      frontendNote?: string;
    }
  ) =>
    request<FrontendHubOverview>(
      `/api/frontend-hub/${encodeURIComponent(repoId)}/endpoints/${encodeURIComponent(endpointId)}/integration`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  publishFrontendHubSnapshot: (repoId: string, payload: { version: string; note?: string }) =>
    request<FrontendHubOverview>(`/api/frontend-hub/${encodeURIComponent(repoId)}/snapshots`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createFrontendHubNote: (
    repoId: string,
    payload: {
      type?: string;
      priority?: string;
      title: string;
      message: string;
      endpointRef?: string | null;
    }
  ) =>
    request<{ note: FrontendHubSyncNote }>(`/api/frontend-hub/${encodeURIComponent(repoId)}/notes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateFrontendHubNote: (
    repoId: string,
    noteId: string,
    patch: { status?: string; resolutionNote?: string | null }
  ) =>
    request<{ note: FrontendHubSyncNote }>(
      `/api/frontend-hub/${encodeURIComponent(repoId)}/notes/${encodeURIComponent(noteId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  deleteFrontendHubNote: (repoId: string, noteId: string) =>
    request<{ ok: boolean }>(
      `/api/frontend-hub/${encodeURIComponent(repoId)}/notes/${encodeURIComponent(noteId)}`,
      { method: 'DELETE' }
    ),

  downloadFrontendHubExport: (
    repoId: string,
    format: 'openapi' | 'typescript' | 'postman' | 'env'
  ) => {
    const ext =
      format === 'typescript'
        ? 'apiClient.ts'
        : format === 'env'
        ? 'env.local'
        : `${format}.json`;
    return downloadWithAuth(
      `/api/frontend-hub/${encodeURIComponent(repoId)}/export?format=${format}`,
      `${repoId}-${ext}`
    );
  },
};
