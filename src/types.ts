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

export interface RepoCreationTemplateOption {
  id: string;
  kind: RepoKind;
  name: string;
  shortName?: string;
  stackLabel: string;
  defaultPort: number;
  description?: string;
  runtimeImage?: string;
  recommendedCpu?: string;
  recommendedMemoryMb?: number;
  targetArchitectures?: string[];
  healthPath?: string;
  technologies?: string[];
}

export interface RepoCreationDefaults {
  githubReady: boolean;
  defaultOrg: string | null;
  allowedKind: 'all' | 'backend' | 'frontend';
  defaultProjectId: string;
  templates: RepoCreationTemplateOption[];
}

export interface GithubOrgRepoItem {
  id: number;
  fullName: string;
  name: string;
  owner: string;
  description: string | null;
  defaultBranch: string;
  private: boolean;
  language: string | null;
  htmlUrl: string;
  cloneUrl: string;
  updatedAt: string | null;
  archived: boolean;
  alreadyImported: boolean;
  existingRepoId?: string;
  existingProjectId?: string;
  existingProjectName?: string;
}

export interface GithubOrgCatalogResponse {
  githubReady: boolean;
  org: string | null;
  source: 'org' | 'installation' | 'user' | 'none';
  repos: GithubOrgRepoItem[];
}

export type RepoCreationStepKey =
  | 'validate'
  | 'github_repo'
  | 'scaffold'
  | 'branches'
  | 'push_and_protect'
  | 'done';

export type RepoCreationStepStatus = 'pending' | 'running' | 'completed' | 'warning' | 'failed';

export interface RepoQuickstart {
  cloneUrl: string;
  folderName: string;
  defaultBranch: string;
  prodBranch: string;
  commands: string[];
  envHint: string;
  nextSteps: string[];
}

export interface RepoCreationProgressEvent {
  step: RepoCreationStepKey;
  status: Exclude<RepoCreationStepStatus, 'pending'>;
  label: string;
  detail?: string;
  repo?: RepoStatusDetail;
  quickstart?: RepoQuickstart;
  error?: string;
}

export interface RepoSummary {
  id: string;
  name: string;
  remoteUrl: string;
  githubOwnerRepo: string | null;
  branch: string;
  isSandbox: boolean;
  templateId?: string;
  projectId?: string;
  kind?: RepoKind;
  branchSetup?: BranchSetupState;
  policy: SyncPolicy;
  createdAt: string;
  lastSyncAt: string | null;
  hasToken: boolean;
  workspaceFolder: string;
  workspacePath?: string;
  absoluteWorkspacePath?: string;
}

export interface BranchSetupState {
  defaultBranch: string;
  prodBranch: string;
  stagingBranch: string;
  hasMain: boolean;
  hasDevelop: boolean;
  mainPushed: boolean;
  developPushed: boolean;
  defaultBranchSet: boolean;
  mainProtected: boolean;
  pendingSteps: Array<'push_main' | 'push_develop' | 'set_default_branch' | 'protect_main'>;
  warnings: string[];
  updatedAt: string;
}

export interface ScaffoldDiffReport {
  repoId: string;
  repoName: string;
  templateId: string;
  templateName: string;
  source: string;
  manifestVersion: string;
  generationMode: 'official-docker' | 'offline-snapshot';
  needsDockerRefresh: boolean;
  baseBranch: string;
  totalFiles: number;
  presentCount: number;
  missingFiles: string[];
  githubConfigured: boolean;
}

export interface ScaffoldRepairResult {
  ok: boolean;
  repoId: string;
  templateId: string;
  branch: string;
  baseBranch: string;
  addedFiles: string[];
  commitHash: string | null;
  pushed: boolean;
  prUrl: string | null;
  prNumber: number | null;
  message: string;
}

export type GithubAuthMode = 'github-app' | 'fine-grained-pat' | 'classic-pat' | 'none';

export interface GithubCapabilityItem {
  capability: 'administration' | 'contents' | 'workflows' | 'secrets' | 'webhooks';
  label: string;
  status: 'granted' | 'missing' | 'unknown';
  detail: string;
}

export interface GithubRateLimitInfo {
  limit: number;
  remaining: number;
  resetAt: string;
}

export interface GithubConfigStatus {
  envTokenConfigured: boolean;
  githubAppConfigured?: boolean;
  authMode?: GithubAuthMode;
  githubUsername: string | null;
  appSlug?: string;
  installationId?: string;
  orgs?: string[];
  defaultOrg?: string | null;
  scopes?: string[];
  tokenValid?: boolean;
  capabilities?: GithubCapabilityItem[];
  missingCapabilities?: string[];
  rateLimit?: GithubRateLimitInfo;
  globalPatStored?: boolean;
}

export interface GithubVerifyResult {
  valid: boolean;
  authMode?: GithubAuthMode;
  username: string | null;
  appSlug?: string;
  installationId?: string;
  scopes: string[];
  orgs: string[];
  orgAccessible: boolean | null;
  capabilities?: GithubCapabilityItem[];
  missingCapabilities?: string[];
  rateLimit?: GithubRateLimitInfo;
  httpStatus?: number;
  message: string;
}

export interface DeleteProjectOptions {
  stopContainers?: boolean;
  purgeBackupsAndVault?: boolean;
  deleteRepoWorkspace?: boolean;
  purgeDeployments?: boolean;
  deleteGithubRemote?: boolean;
  githubToken?: string;
}

export interface DeleteProjectResult {
  ok?: boolean;
  removedDeploymentId?: string;
  removedDeploymentIds: string[];
  stoppedContainers: boolean;
  removedPreviews: number;
  deletedRepoWorkspace: boolean;
  deletedGithubRepo: boolean;
  githubOwnerRepo?: string | null;
  githubWarning?: string;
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

export type AppEnvironment = 'staging' | 'production';

export interface LanNetworkInfo {
  serverHost: string;
  subnet: string;
  appBindHost?: string;
  reservedPorts?: number[];
}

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
  environments?: RepoEnvironmentsMap;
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

export type OperatorRole = 'secops-lead' | 'backend-dev' | 'frontend-dev' | 'cellule-lead';

export interface TeamUserView {
  id: string;
  username: string;
  displayName: string;
  role: OperatorRole;
  active: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  envManaged?: boolean;
}

export type ContainerState = 'running' | 'exited' | 'restarting' | 'paused' | 'created';
export type TargetArch = 'linux/amd64' | 'linux/arm64' | 'linux/arm/v7';

export interface ContainerEnvVar {
  key: string;
  value: string;
}

export interface DockerContainerInfo {
  id: string;
  shortId: string;
  name: string;
  serviceName?: string;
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
  envVars: ContainerEnvVar[];
  volumes: string[];
  restartPolicy: string;
  cpuLimit?: string;
  memoryLimitMb?: number;
  healthcheckCmd?: string;
  command?: string;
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
  buildxAvailable?: boolean;
  lastScanAt: string;
  containers: DockerContainerInfo[];
  networks: DockerNetworkInfo[];
  hostInterfaces: HostNetworkInterface[];
}

export interface DockerImageInfo {
  id: string;
  repository: string;
  tag: string;
  platforms: TargetArch[];
  sizeLabel: string;
  createdAt: string;
  repoId: string | null;
  source: 'docker-engine' | 'buildx-manifest';
  digest: string;
  dockerfileSnippet?: string;
}

export interface DockerBuildResult {
  image: DockerImageInfo;
  buildLog: string;
  mode: 'docker-buildx' | 'docker-build' | 'manifest-validated';
  generatedFiles: string[];
}

export interface ContainerUpsertInput {
  repoId: string;
  serviceName: string;
  containerName?: string;
  image: string;
  ports?: Array<{ publicPort?: number; privatePort: number; type?: string }>;
  envVars?: ContainerEnvVar[];
  volumes?: string[];
  networks?: string[];
  restartPolicy?: 'unless-stopped' | 'always' | 'on-failure' | 'no';
  cpuLimit?: string;
  memoryLimitMb?: number;
  healthcheckCmd?: string;
  command?: string;
}

export interface DockerActionLog {
  id: string;
  containerId: string;
  containerName: string;
  action: 'restart' | 'start' | 'stop' | 'auto-restart' | 'create' | 'update' | 'delete' | 'build-image' | 'compose-save';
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
  role?: OperatorRole;
  displayName?: string;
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
  | 'nestjs-node'
  | 'nextjs-node'
  | 'python-fastapi'
  | 'go-microservice'
  | 'java-springboot'
  | 'laravel-php'
  | 'react-vite'
  | 'vue-vite'
  | 'angular-spa'
  | 'react-native'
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
  technologies: string[];
  targetArchitectures: TargetArch[];
}

export interface BlueGreenStep {
  label: string;
  status: 'ok' | 'warning' | 'rolled-back' | 'error';
  detail: string;
  timestamp: string;
}

export interface PlatformDeploymentRecord {
  id: string;
  repoId: string;
  name: string;
  domain: string;
  sourceMode: 'template' | 'github' | 'existing';
  templateId: StackTemplateId | null;
  environment: VaultEnvironment;
  nodeId: string;
  nodeName: string;
  proxyEngine: 'nginx' | 'traefik';
  appPort: number;
  containerPort?: number;
  healthPath: string;
  publicHealthUrl: string | null;
  activeSlot: 'blue' | 'green';
  blueVersion: string;
  greenVersion: string | null;
  executionMode?: 'remote-ssh' | 'local-docker' | 'workspace-ready';
  remoteAppDir?: string | null;
  workspacePath?: string;
  absoluteWorkspacePath?: string;
  scaffoldedFiles?: string[];
  hardened: boolean;
  cpuLimit: string;
  memoryLimitMb: number;
  targetArchitectures?: TargetArch[];
  healthStatus: 'healthy' | 'degraded' | 'rolled-back';
  lastDeployedAt: string;
  createdAt: string;
  proxyRouteId: string | null;
  backupTargetIds: string[];
  platformMonitorId: string | null;
  platformMonitorNote: string;
  portConflictReason?: string | null;
  githubRepoUrl?: string | null;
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

export interface NodeCapabilities {
  osInfo: string;
  dockerAvailable: boolean;
  composeAvailable: boolean;
  nginxAvailable: boolean;
  traefikAvailable: boolean;
  gitAvailable: boolean;
  sshAuthOk: boolean;
  checkedAt: string;
}

export type NodeDiagnosticCommand =
  | 'system-info'
  | 'docker-ps'
  | 'nginx-test'
  | 'disk-space'
  | 'listening-ports';

export interface NodeDiagnosticResult {
  nodeId: string;
  nodeName: string;
  commandKey: NodeDiagnosticCommand;
  commandLabel: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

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
  knownHostFingerprint?: string;
  capabilities?: NodeCapabilities;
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

export type MigrationFramework = 'prisma' | 'typeorm' | 'alembic' | 'artisan' | 'flyway';
export type MigrationAction = 'status' | 'migrate' | 'rollback' | 'seed' | 'init';
export type DbConsoleEngine = 'postgres' | 'mysql' | 'redis';

export interface MigrationFileEntry {
  name: string;
  relativePath: string;
  sizeBytes: number;
  applied: boolean;
}

export interface MigrationHistoryRecord {
  id: string;
  repoId: string;
  framework: MigrationFramework;
  action: MigrationAction;
  command: string;
  mode: 'runtime-cli' | 'workspace-tracker';
  status: 'success' | 'error';
  output: string;
  timestamp: string;
}

export interface SeedFileEntry {
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  updatedAt: string;
  preview: string;
}

export interface DetectedDbTarget {
  name: string;
  engine: DbConsoleEngine;
  host: string;
  port: number;
  database: string;
  username: string;
}

export interface WorkspaceDbOverview {
  repoId: string;
  detectedFrameworks: MigrationFramework[];
  recommendedFramework: MigrationFramework;
  migrationFiles: MigrationFileEntry[];
  seedFiles: SeedFileEntry[];
  detectedTargets: DetectedDbTarget[];
  history: MigrationHistoryRecord[];
  availableClis: {
    prisma: boolean;
    alembic: boolean;
    php: boolean;
    flyway: boolean;
    psql: boolean;
    mysql: boolean;
    redisCli: boolean;
  };
}

export interface DbConsoleResult {
  engine: DbConsoleEngine;
  mode: 'live-db' | 'workspace-sandbox';
  durationMs: number;
  columns?: string[];
  rows?: Array<Record<string, unknown>>;
  rawOutput: string;
}

export interface ContainerMetricSnapshot {
  id: string;
  name: string;
  image: string;
  state: string;
  cpuPercent: number;
  memoryUsedMb: number;
  memoryLimitMb: number;
  memoryPercent: number;
  netRxKb: number;
  netTxKb: number;
  pids: number;
  uptimeText: string;
  source: 'docker-stats' | 'host-telemetry';
}

export interface ObservabilityMetricsResponse {
  collectedAt: string;
  host: {
    cpuCount: number;
    loadAvg1m: number;
    memoryTotalMb: number;
    memoryUsedMb: number;
    memoryUsedPct: number;
    uptimeSeconds: number;
  };
  containers: ContainerMetricSnapshot[];
}

export interface ContainerExecResult {
  containerName: string;
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  mode: 'docker-exec' | 'workspace-sandbox';
}

export interface OpenApiEndpointItem {
  method: string;
  path: string;
  summary: string;
  tags: string[];
}

export interface OpenApiInspectResult {
  found: boolean;
  fileName: string | null;
  title: string;
  version: string;
  serverUrl: string;
  endpoints: OpenApiEndpointItem[];
  rawSnippet: string;
}

export interface ApiTestResponse {
  ok: boolean;
  status: number;
  statusText: string;
  latencyMs: number;
  sizeBytes: number;
  headers: Record<string, string>;
  body: string;
  isJson: boolean;
}

export interface GithubActionRunInfo {
  id: number;
  name: string;
  workflowPath: string;
  event: string;
  headBranch: string;
  headSha: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  actor: string;
  createdAt: string;
  updatedAt: string;
}

export interface GithubWorkflowFileInfo {
  id: number;
  name: string;
  path: string;
  state: string;
  htmlUrl: string;
}

export interface RepoWorkflowState {
  repoId: string;
  exists: boolean;
  filePath: string;
  yaml: string;
  detectedTemplate: string;
  detectedPort: number;
  detectedHealthPath: string;
}

export interface PreviewEnvironmentRecord {
  id: string;
  repoId: string;
  repoName: string;
  prNumber: number;
  branch: string;
  commitSha: string;
  previewDomain: string;
  previewUrl: string;
  previewPort: number;
  healthPath: string;
  nodeId: string;
  nodeName: string;
  proxyEngine: 'nginx' | 'traefik';
  proxyRouteId: string | null;
  composeProject: string;
  executionMode: 'remote-ssh' | 'local-docker' | 'workspace-ready';
  status: 'running' | 'healthy' | 'degraded' | 'failed';
  healthHttpStatus: number | null;
  logs: string[];
  createdAt: string;
  updatedAt: string;
}

export type PipelineStepKey =
  | 'preflight'
  | 'scaffold_validate'
  | 'github_repo_push'
  | 'actions_env_secrets'
  | 'webhook_setup'
  | 'branch_protection'
  | 'actions_run_track';

export type PipelineStepStatus = 'pending' | 'running' | 'completed' | 'warning' | 'failed' | 'skipped';

export interface PipelineStepState {
  key: PipelineStepKey;
  title: string;
  status: PipelineStepStatus;
  detail: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface ProvisioningPipelineConfig {
  name: string;
  domain: string;
  templateId: StackTemplateId;
  environment: 'production' | 'staging';
  nodeId?: string;
  proxyEngine: 'nginx' | 'traefik';
  appPort?: number;
  cpuLimit?: string;
  memoryLimitMb?: number;
  hardenRuntime: boolean;
  installDependencies: boolean;
  githubRepoName?: string;
  githubPrivate: boolean;
  githubOrg?: string;
  branch: string;
  webhookBaseUrl?: string;
  secopsRequestId?: string;
}

export interface ProvisioningPipelineRun {
  id: string;
  status: 'running' | 'completed' | 'completed-with-warnings' | 'failed' | 'cleaned-up';
  failedStep: PipelineStepKey | null;
  config: ProvisioningPipelineConfig;
  state: {
    repoId: string | null;
    slug: string;
    workspacePath: string | null;
    allocatedPort: number | null;
    githubOwnerRepo: string | null;
    githubHtmlUrl: string | null;
    githubCloneUrl: string | null;
    webhookId: number | null;
    webhookDeliveryStatus: string | null;
    deploymentId: string | null;
    secopsRequestId: string | null;
    workflowValidationEngine: string | null;
    localCheckDetail: string | null;
  };
  steps: PipelineStepState[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type SecopsWorkflowState =
  | 'requested'
  | 'secops-approved'
  | 'rejected'
  | 'provisioned'
  | 'pr-open'
  | 'scanned'
  | 'deploy-approved'
  | 'deployed'
  | 'monitored';

export type SecopsWaiverRule =
  | 'critical-vuln'
  | 'high-vuln'
  | 'secret-leak'
  | 'codeql-required'
  | 'sbom-required';

export interface SecopsSecurityPolicy {
  maxCritical: number;
  maxHigh: number;
  blockSecretLeak: boolean;
  requireCodeql: boolean;
  requireSbom: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface SecopsWaiverRecord {
  id: string;
  repoId: string;
  rule: SecopsWaiverRule;
  reason: string;
  approvedBy: string;
  expiresAt: string;
  createdAt: string;
  revokedAt?: string | null;
}

export interface SecopsScanSummary {
  source: string;
  criticalCount: number;
  highCount: number;
  secretLeaks: number;
  codeqlPassed: boolean;
  sbomGenerated: boolean;
  gatePassed: boolean;
  blockingReasons: string[];
  appliedWaivers: string[];
  recordedAt: string;
}

export interface SecopsProjectRequest {
  id: string;
  repoId: string | null;
  projectName: string;
  domain: string;
  templateId: string;
  requestedBy: string;
  state: SecopsWorkflowState;
  justification: string;
  rejectionReason?: string | null;
  prNumber?: number | null;
  pipelineId?: string | null;
  scanSummary: SecopsScanSummary | null;
  history: Array<{
    from: SecopsWorkflowState | null;
    to: SecopsWorkflowState;
    actor: string;
    actorRole: OperatorRole;
    note: string;
    timestamp: string;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface SecopsAuditEntry {
  id: string;
  category: 'secops' | 'pipeline' | 'github' | 'security' | 'deploy';
  action: string;
  actor: string;
  actorRole: string;
  target: string;
  status: 'ok' | 'warning' | 'error' | 'denied';
  detail: string;
  timestamp: string;
}

export interface SecopsOverviewResponse {
  policy: SecopsSecurityPolicy;
  requests: SecopsProjectRequest[];
  waivers: SecopsWaiverRecord[];
  auditLogs: SecopsAuditEntry[];
}

export type FeedbackCategory = 'bug' | 'feature' | 'ux' | 'security' | 'performance' | 'other';
export type FeedbackPriority = 'low' | 'medium' | 'high' | 'critical';
export type FeedbackStatus = 'open' | 'in-review' | 'planned' | 'resolved' | 'closed';

export interface FeedbackItem {
  id: string;
  title: string;
  message: string;
  category: FeedbackCategory;
  priority: FeedbackPriority;
  status: FeedbackStatus;
  rating: number | null;
  contextTab: string | null;
  authorUsername: string;
  authorDisplayName: string;
  authorRole: OperatorRole;
  adminNote: string | null;
  reviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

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
  snapshots: Array<{
    version: string;
    publishedAt: string;
    publishedBy: string;
    note?: string;
    endpointCount: number;
  }>;
}

export type ComponentType = 'postgres' | 'redis' | 's3';
export type ComponentEnvironment = 'staging' | 'production';
export type ComponentStatus = 'running' | 'ready-compose' | 'stopped' | 'error';

export interface ComponentCatalogItem {
  type: ComponentType;
  shortName: string;
  engineLabel?: string;
  image: string;
  volumeMountPath: string;
  cpuLimit: string;
  memoryLimitMb: number;
  healthcheckSummary: string;
}

export interface ProjectComponentView {
  id: string;
  projectId: string;
  type: ComponentType;
  name: string;
  slug: string;
  environment: ComponentEnvironment;
  status: ComponentStatus;
  runtimeMode: 'docker-live' | 'compose-ready';
  host: string;
  externalHost: string;
  externalUrl: string;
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
  credentialsMasked: Record<string, string>;
  permissions: {
    canReveal: boolean;
    canRestart: boolean;
    canRegenerate: boolean;
    canDelete: boolean;
  };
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

