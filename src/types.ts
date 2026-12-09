export type SyncStrategy = 'rebase-autostash' | 'merge' | 'ff-only';
export type PostPullAction = 'none' | 'npm_install' | 'npm_build' | 'npm_install_and_build';

export interface SyncPolicy {
  strategy: SyncStrategy;
  autoSnapshot: boolean;
  autoSyncOnWebhook: boolean;
  useStagingBranch: boolean;
  stagingBranchName: string;
  postPullAction: PostPullAction;
  protectedPaths: string[];
  driftIntervalMinutes: number;
  linkedContainers: string[];
}

export interface RepoSummary {
  id: string;
  name: string;
  remoteUrl: string;
  githubOwnerRepo: string | null;
  branch: string;
  isSandbox: boolean;
  policy: SyncPolicy;
  createdAt: string;
  lastSyncAt: string | null;
  hasToken: boolean;
  workspaceFolder: string;
}

export interface RepoFileChange {
  path: string;
  status: 'modified' | 'added' | 'deleted' | 'untracked' | 'conflicted' | 'renamed';
  code: string;
}

export interface CommitInfo {
  hash: string;
  shortHash: string;
  author: string;
  date: string;
  message: string;
  refs: string;
}

export interface SnapshotTag {
  name: string;
  commit: string;
  date: string;
}

export interface RepoStatusDetail {
  repo: RepoSummary;
  currentBranch: string;
  branches: string[];
  ahead: number;
  behind: number;
  changes: RepoFileChange[];
  conflicts: string[];
  commits: CommitInfo[];
  snapshots: SnapshotTag[];
  stateLabel:
    | 'Synchronisé'
    | 'Serveur en avance'
    | 'GitHub en avance'
    | 'Divergence'
    | 'Conflit'
    | 'Modifications locales';
  githubMeta?: {
    stars: number;
    openIssues: number;
    defaultBranch: string;
    visibility: string;
    pushedAt: string;
  } | null;
}

export interface SyncLogEntry {
  id: string;
  repoId: string;
  repoName: string;
  direction:
    | 'github-to-server'
    | 'server-to-github'
    | 'bidirectional'
    | 'fetch'
    | 'webhook'
    | 'rollback'
    | 'conflict-resolve';
  status: 'success' | 'conflict' | 'error' | 'info';
  summary: string;
  details: string;
  commitHash?: string;
  durationMs: number;
  timestamp: string;
}

export interface RepoFileEntry {
  path: string;
  size: number;
  modifiedAt: string;
}

export type ContainerState = 'running' | 'exited' | 'restarting' | 'paused' | 'created';

export interface DockerContainerInfo {
  id: string;
  shortId: string;
  name: string;
  image: string;
  state: ContainerState;
  statusText: string;
  createdAt: string;
  ports: Array<{
    privatePort: number;
    publicPort?: number;
    type: string;
  }>;
  networks: Array<{
    name: string;
    ipAddress: string;
    gateway: string;
  }>;
  source: 'docker-engine' | 'compose-detected';
  repoName?: string;
}

export interface DockerNetworkInfo {
  id: string;
  name: string;
  driver: string;
  scope: string;
  subnet: string;
  gateway: string;
  internal: boolean;
  containers: Array<{
    id: string;
    name: string;
    ipAddress: string;
  }>;
  source: 'docker-engine' | 'compose-detected';
}

export interface HostNetworkInterface {
  name: string;
  address: string;
  netmask: string;
  cidr: string;
  family: string;
  internal: boolean;
}

export interface DockerOverview {
  engineMode: 'docker-socket' | 'docker-cli' | 'compose-fallback';
  engineVersion: string | null;
  lastScanAt: string;
  containers: DockerContainerInfo[];
  networks: DockerNetworkInfo[];
  hostInterfaces: HostNetworkInterface[];
}

export interface DockerActionLog {
  id: string;
  containerId: string;
  containerName: string;
  action: 'restart' | 'start' | 'stop' | 'auto-restart';
  mode: 'docker-engine' | 'compose-simulation';
  status: 'success' | 'error';
  message: string;
  timestamp: string;
}

export interface SecurityHeaderCheck {
  header: string;
  present: boolean;
  value: string | null;
  recommendation: string;
}

export interface PlatformProbeResult {
  checkedAt: string;
  reachable: boolean;
  statusCode: number | null;
  latencyMs: number;
  tlsValid: boolean | null;
  tlsProtocol: string | null;
  tlsIssuer: string | null;
  tlsDaysRemaining: number | null;
  headers: SecurityHeaderCheck[];
  error?: string;
}

export interface HostedPlatform {
  id: string;
  name: string;
  url: string;
  environment: 'production' | 'staging' | 'api';
  linkedRepoId: string | null;
  createdAt: string;
  lastProbe: PlatformProbeResult | null;
}

export interface SecurityFinding {
  id: string;
  scope: 'repository' | 'docker' | 'network';
  severity: 'critical' | 'warning' | 'info';
  targetId: string;
  targetName: string;
  title: string;
  description: string;
  remediationAction?: 'harden-gitignore' | 'add-security-policy' | 'isolate-compose-db';
  remediationLabel?: string;
}

export interface HostTelemetry {
  hostname: string;
  platform: string;
  arch: string;
  uptimeSeconds: number;
  cpuCount: number;
  loadAvg1m: number;
  memoryTotalMb: number;
  memoryUsedMb: number;
  memoryUsedPct: number;
}

export interface SecurityAuditSummary {
  auditedAt: string;
  host: HostTelemetry;
  findings: SecurityFinding[];
  passedChecks: Array<{ id: string; title: string; targetName: string }>;
}

export interface AuthSessionState {
  authenticated: boolean;
  initialized: boolean;
  envManaged: boolean;
  username?: string;
  usernameHint?: string;
}

