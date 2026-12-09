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

export interface ProxyRouteItem {
  id: string;
  domain: string;
  upstream: string;
  engine: 'nginx' | 'traefik' | 'compose';
  listenPorts: number[];
  tlsEnabled: boolean;
  redirectHttps: boolean;
  sslCertPath?: string;
  source: 'system-nginx' | 'workspace-config' | 'compose-labels' | 'managed';
  sourceLabel: string;
  status: 'active' | 'warning';
}

export interface ProxyConfigTestResult {
  checkedAt: string;
  engine: 'nginx' | 'traefik' | 'config-analyzer';
  ok: boolean;
  summary: string;
  details: string[];
}

export interface CertbotCertificateInfo {
  id: string;
  domain: string;
  issuer: string;
  source: 'letsencrypt-fs' | 'tls-probe';
  validTo: string | null;
  daysRemaining: number | null;
  autoRenewEnabled: boolean;
  status: 'ok' | 'expiring-soon' | 'critical' | 'unknown';
}

export interface ListeningPortInfo {
  protocol: 'tcp' | 'tcp6' | 'udp' | 'udp6';
  localAddress: string;
  port: number;
  exposure: 'public' | 'loopback';
  processName: string;
}

export interface FirewallRule {
  id: string;
  port: number;
  protocol: 'tcp' | 'udp' | 'any';
  action: 'ALLOW' | 'DENY' | 'LIMIT';
  from: string;
  comment: string;
  source: 'ufw-host' | 'policy-baseline';
}

export interface InfraOverview {
  scannedAt: string;
  proxyEngine: {
    nginxAvailable: boolean;
    traefikAvailable: boolean;
    lastTest: ProxyConfigTestResult | null;
  };
  routes: ProxyRouteItem[];
  certificates: CertbotCertificateInfo[];
  certbotStatus: {
    installed: boolean;
    autoRenewTimerActive: boolean;
    lastRenewCheckAt: string | null;
    lastRenewCheckOk: boolean | null;
    lastRenewCheckLog: string | null;
  };
  listeningPorts: ListeningPortInfo[];
  firewall: {
    engine: 'ufw' | 'iptables' | 'policy-guard';
    active: boolean;
    defaultIncoming: 'deny' | 'allow';
    rules: FirewallRule[];
    exposedPortWarnings: string[];
  };
}

export type BackupTargetType = 'postgres' | 'mysql' | 'mongodb' | 'volume';
export type BackupScheduleFreq = 'manual' | 'hourly' | 'every-6h' | 'daily' | 'weekly';

export interface BackupTarget {
  id: string;
  name: string;
  type: BackupTargetType;
  repoId: string | null;
  host?: string;
  port?: number;
  database?: string;
  username?: string;
  volumePathOrName?: string;
  schedule: BackupScheduleFreq;
  preDeployBackup: boolean;
  retentionCount: number;
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  source: 'auto-detected' | 'manual';
  hasPassword: boolean;
}

export interface BackupRecord {
  id: string;
  targetId: string;
  targetName: string;
  targetType: BackupTargetType;
  trigger: 'manual' | 'scheduled' | 'pre-deploy' | 'pre-restore';
  mode: 'engine-dump' | 'volume-archive' | 'compose-snapshot';
  status: 'success' | 'error';
  fileName: string;
  sizeBytes: number;
  sha256: string;
  durationMs: number;
  createdAt: string;
  note: string;
}

export interface BackupsOverview {
  targets: BackupTarget[];
  records: BackupRecord[];
  totalArchiveBytes: number;
  availableTools: {
    pgDump: boolean;
    mysqlDump: boolean;
    mongoDump: boolean;
    tar: boolean;
  };
}

export type SlaPeriod = '24h' | '7d' | '30d';

export interface SlaIncident {
  id: string;
  platformId: string;
  platformName: string;
  startedAt: string;
  endedAt: string;
  durationMinutes: number;
  cause: string;
}

export interface SlaDailyPoint {
  date: string;
  checks: number;
  uptimePct: number | null;
  avgLatencyMs: number | null;
}

export interface PlatformSlaSummary {
  platformId: string;
  name: string;
  url: string;
  environment: HostedPlatform['environment'];
  totalChecks: number;
  successfulChecks: number;
  failedChecks: number;
  uptimePct: number | null;
  avgLatencyMs: number | null;
  p95LatencyMs: number | null;
  downtimeMinutes: number;
  tlsValid: boolean | null;
  tlsDaysRemaining: number | null;
  headersPresent: number;
  headersTotal: number;
  lastCheckedAt: string | null;
  dailySeries: SlaDailyPoint[];
}

export interface SlaDashboardSummary {
  generatedAt: string;
  period: SlaPeriod;
  globalUptimePct: number | null;
  avgLatencyMs: number | null;
  totalChecks: number;
  totalIncidents: number;
  sslCompliantCount: number;
  totalHttpsPlatforms: number;
  platforms: PlatformSlaSummary[];
  incidents: SlaIncident[];
  dailyTrend: SlaDailyPoint[];
}

export type StackTemplateId =
  | 'nextjs-node'
  | 'laravel-php'
  | 'python-fastapi'
  | 'postgres-redis'
  | 'wordpress-hardened';

export type VaultEnvironment = 'production' | 'staging';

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

export interface VaultEntryView {
  key: string;
  maskedValue: string;
  updatedAt: string;
  isSensitive: boolean;
}

export interface SecretLeakFinding {
  file: string;
  line: number;
  rule: string;
  snippet: string;
  severity: 'critical' | 'warning';
}

export interface SecretScanResult {
  scannedAt: string;
  clean: boolean;
  findings: SecretLeakFinding[];
}

export type NodeRole = 'control-plane' | 'web-edge' | 'database' | 'staging' | 'backup';

export interface ServerNode {
  id: string;
  name: string;
  role: NodeRole;
  host: string;
  wireguardIp?: string;
  sshPort: number;
  sshUser: string;
  authMethod: 'ed25519-key' | 'local-host';
  publicKeyFingerprint?: string;
  publicKeyText?: string;
  status: 'online' | 'offline' | 'untested';
  lastLatencyMs: number | null;
  lastBanner: string | null;
  lastCheckedAt: string | null;
  createdAt: string;
}

export interface MinioConfigView {
  configured: boolean;
  endpointUrl: string;
  bucket: string;
  region: string;
  accessKey: string;
  hasSecretKey: boolean;
  autoSyncBackups: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

export interface MinioSyncLog {
  id: string;
  fileName: string;
  objectKey: string;
  sizeBytes: number;
  status: 'success' | 'error';
  message: string;
  timestamp: string;
}
