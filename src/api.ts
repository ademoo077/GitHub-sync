import type {
  DockerActionLog,
  DockerOverview,
  HostedPlatform,
  PostPullAction,
  RepoFileEntry,
  RepoStatusDetail,
  SecurityAuditSummary,
  SyncLogEntry,
  SyncPolicy,
  SyncStrategy,
} from './types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Erreur HTTP ${res.status}`);
  }
  return data as T;
}

export const api = {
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
};
