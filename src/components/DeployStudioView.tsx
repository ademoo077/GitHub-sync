import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Container,
  Copy,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FolderOpen,
  GitBranch,
  GitPullRequest,
  Globe,
  HardDrive,
  KeyRound,
  Lock,
  PackageCheck,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  ScanSearch,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { api } from '../api';
import { StackLogoSvg } from './StackLogoSvg';
import type {
  DeployTemplateInfo,
  GithubActionRunInfo,
  GithubConfigStatus,
  GithubVerifyResult,
  GithubWorkflowFileInfo,
  MinioConfigView,
  MinioSyncLog,
  NodeDiagnosticCommand,
  NodeDiagnosticResult,
  NodeRole,
  OperatorRole,
  PlatformDeploymentRecord,
  PreviewEnvironmentRecord,
  ProjectWithCounts,
  RepoStatusDetail,
  RepoWorkflowState,
  RuntimeHardeningReportItem,
  SecretScanResult,
  ServerNode,
  StackTemplateId,
  VaultEntryView,
  VaultEnvironment,
} from '../types';

import { BackendGuideView, type GuideNavigateTarget } from './BackendGuideView';
import { DeleteProjectModal } from './DeleteProjectModal';
import { PipelineAndSecopsPanel } from './PipelineAndSecopsPanel';

export type DeploySubView = 'catalog' | 'secops' | 'cicd' | 'bluegreen' | 'vault' | 'nodes' | 'guide';

interface DeployStudioViewProps {
  userRole: OperatorRole;
  projects?: ProjectWithCounts[];
  repos: RepoStatusDetail[];
  activeRepoId: string;
  preselectedRepoId?: string | null;
  onConsumePreselect?: () => void;
  subView: DeploySubView;
  onChangeSubView: (v: DeploySubView) => void;
  onSelectRepo?: (repoId: string) => void;
  onNavigate?: (target: GuideNavigateTarget) => void;
  onRefreshRepos: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
  defaultGithubOrg?: string | null;
  onOpenOrgWizard?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function DeployStudioView({
  userRole,
  projects = [],
  repos,
  activeRepoId,
  preselectedRepoId,
  onConsumePreselect,
  subView,
  onChangeSubView,
  onSelectRepo,
  onNavigate,
  onRefreshRepos,
  onNotify,
  defaultGithubOrg,
  onOpenOrgWizard,
}: DeployStudioViewProps) {
  const isSecOpsLead = userRole === 'secops-lead';
  const [templates, setTemplates] = useState<DeployTemplateInfo[]>([]);
  const [deployments, setDeployments] = useState<PlatformDeploymentRecord[]>([]);
  const [hardeningItems, setHardeningItems] = useState<RuntimeHardeningReportItem[]>([]);
  const [nodes, setNodes] = useState<ServerNode[]>([]);
  const [minioConfig, setMinioConfig] = useState<MinioConfigView | null>(null);
  const [minioLogs, setMinioLogs] = useState<MinioSyncLog[]>([]);
  const [loading, setLoading] = useState(true);

  // Deploy Wizard State
  const [sourceMode, setSourceMode] = useState<'existing' | 'template' | 'github'>(
    preselectedRepoId ? 'existing' : 'template'
  );
  const [selectedExistingRepoId, setSelectedExistingRepoId] = useState<string>(
    preselectedRepoId || ''
  );
  const [existingRepoQuery, setExistingRepoQuery] = useState('');
  const [existingDeployFilter, setExistingDeployFilter] = useState<'all' | 'undeployed' | 'deployed'>('all');
  const [selectedTemplate, setSelectedTemplate] = useState<StackTemplateId>('nestjs-node');
  const [githubUrl, setGithubUrl] = useState('');
  const [githubBranch, setGithubBranch] = useState('main');
  const [githubToken, setGithubToken] = useState('');
  const [depName, setDepName] = useState('');
  const [depDomain, setDepDomain] = useState('');
  const [depPortInput, setDepPortInput] = useState('');
  const [suggestedPortInfo, setSuggestedPortInfo] = useState<{
    suggestedPort: number;
    greenPort: number;
    usedPorts: number[];
  } | null>(null);
  const [stackQuery, setStackQuery] = useState('');
  const [stackCategory, setStackCategory] = useState<'all' | 'api' | 'fullstack' | 'data'>('all');
  const [depEnv, setDepEnv] = useState<VaultEnvironment>('production');
  const [depNodeId, setDepNodeId] = useState('node-local-primary');
  const [depProxy, setDepProxy] = useState<'nginx' | 'traefik'>('nginx');
  const [depCpu, setDepCpu] = useState('1.0');
  const [depMemMb, setDepMemMb] = useState(1024);
  const [depHarden, setDepHarden] = useState(true);
  const [depBackup, setDepBackup] = useState(true);
  const [depSla, setDepSla] = useState(true);
  const [depHealthUrl, setDepHealthUrl] = useState('');
  const [githubStatus, setGithubStatus] = useState<GithubConfigStatus | null>(null);
  const [createGithubRepo, setCreateGithubRepo] = useState(false);
  const [githubRepoName, setGithubRepoName] = useState('');
  const [githubPrivate, setGithubPrivate] = useState(true);
  const [githubOrg, setGithubOrg] = useState('');
  const [autoGithubPat, setAutoGithubPat] = useState('');
  const [useCustomAutoPat, setUseCustomAutoPat] = useState(false);
  const [useCustomImportPat, setUseCustomImportPat] = useState(false);
  const [verifyingGh, setVerifyingGh] = useState(false);
  const [ghVerifyResult, setGhVerifyResult] = useState<GithubVerifyResult | null>(null);
  const [installDependencies, setInstallDependencies] = useState(true);
  const [deploying, setDeploying] = useState(false);
  const [lastProvisioned, setLastProvisioned] = useState<PlatformDeploymentRecord | null>(null);

  // Deployed Projects Hub filter & UI state
  const [depSearch, setDepSearch] = useState('');
  const [depFilter, setDepFilter] = useState<'all' | 'production' | 'staging' | 'remote-ssh' | 'local-docker'>('all');
  const [expandedDepId, setExpandedDepId] = useState<string | null>(null);
  const [deleteTargetDep, setDeleteTargetDep] = useState<PlatformDeploymentRecord | null>(null);

  // Quick GitHub Publish for existing deployed sandbox projects
  const [linkingDepId, setLinkingDepId] = useState<string | null>(null);
  const [linkRepoName, setLinkRepoName] = useState('');
  const [linkOrg, setLinkOrg] = useState('');
  const [linkPrivate, setLinkPrivate] = useState(true);
  const [linkToken, setLinkToken] = useState('');
  const [useCustomLinkPat, setUseCustomLinkPat] = useState(false);
  const [linkingBusy, setLinkingBusy] = useState(false);

  // Blue/Green & Hardening actions
  const [busyDeployId, setBusyDeployId] = useState<string | null>(null);
  const [busyHardeningRepo, setBusyHardeningRepo] = useState<string | null>(null);

  // Vault & Leak Scanner state
  const [vaultRepoId, setVaultRepoId] = useState(activeRepoId || repos[0]?.repo.id || '');
  const [vaultEnv, setVaultEnv] = useState<VaultEnvironment>('production');
  const [vaultEntries, setVaultEntries] = useState<VaultEntryView[]>([]);
  const [revealedValues, setRevealedValues] = useState<Record<string, string>>({});
  const [newEnvKey, setNewEnvKey] = useState('');
  const [newEnvVal, setNewEnvVal] = useState('');
  const [savingEnv, setSavingEnv] = useState(false);
  const [scanResult, setScanResult] = useState<SecretScanResult | null>(null);
  const [scanningLeaks, setScanningLeaks] = useState(false);

  // Nodes & MinIO state
  const [nodeName, setNodeName] = useState('');
  const [nodeRole, setNodeRole] = useState<NodeRole>('web-edge');
  const [nodeHost, setNodeHost] = useState('');
  const [nodeWgIp, setNodeWgIp] = useState('');
  const [nodeSshPort, setNodeSshPort] = useState(22);
  const [nodeSshUser, setNodeSshUser] = useState('deploy');
  const [addingNode, setAddingNode] = useState(false);
  const [testingNodeId, setTestingNodeId] = useState<string | null>(null);
  const [regeneratingNodeId, setRegeneratingNodeId] = useState<string | null>(null);
  const [diagBusyKey, setDiagBusyKey] = useState<string | null>(null);
  const [nodeDiagnostics, setNodeDiagnostics] = useState<Record<string, NodeDiagnosticResult>>({});
  const [expandedKeyNodeId, setExpandedKeyNodeId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // CI/CD & PR Previews state
  const [cicdRepoId, setCicdRepoId] = useState(activeRepoId || repos[0]?.repo.id || '');
  const [workflowState, setWorkflowState] = useState<RepoWorkflowState | null>(null);
  const [githubRunsData, setGithubRunsData] = useState<{
    githubConnected: boolean;
    ownerRepo: string | null;
    workflows: GithubWorkflowFileInfo[];
    runs: GithubActionRunInfo[];
    error?: string;
  } | null>(null);
  const [previews, setPreviews] = useState<PreviewEnvironmentRecord[]>([]);
  const [wfDomain, setWfDomain] = useState('');
  const [wfBranch, setWfBranch] = useState('main');
  const [wfGenerating, setWfGenerating] = useState(false);
  const [wfDispatching, setWfDispatching] = useState(false);
  const [prevPrNumber, setPrevPrNumber] = useState(1);
  const [prevBranch, setPrevBranch] = useState('feat/preview-test');
  const [prevDomainBase, setPrevDomainBase] = useState('');
  const [prevNodeId, setPrevNodeId] = useState('node-local-primary');
  const [prevProxyEngine, setPrevProxyEngine] = useState<'nginx' | 'traefik'>('nginx');
  const [deployingPreview, setDeployingPreview] = useState(false);
  const [probingPreviewId, setProbingPreviewId] = useState<string | null>(null);
  const [expandedPreviewLogsId, setExpandedPreviewLogsId] = useState<string | null>(null);

  // MinIO Form
  const [minioEndpoint, setMinioEndpoint] = useState('http://10.66.0.10:9000');
  const [minioBucket, setMinioBucket] = useState('wilaya-alger-backups');
  const [minioRegion, setMinioRegion] = useState('us-east-1');
  const [minioAccess, setMinioAccess] = useState('');
  const [minioSecret, setMinioSecret] = useState('');
  const [minioAutoSync, setMinioAutoSync] = useState(true);
  const [savingMinio, setSavingMinio] = useState(false);
  const [testingMinio, setTestingMinio] = useState(false);
  const [syncingMinio, setSyncingMinio] = useState(false);

  const loadCoreData = useCallback(async () => {
    try {
      const [tplRes, depRes, hardRes, nodeRes, ghRes, s3Res] = await Promise.all([
        api.listDeployTemplates(),
        api.listDeployments(),
        api.inspectRuntimeHardening(),
        api.listServerNodes(),
        api.getGithubStatus().catch(() => null),
        isSecOpsLead ? api.getMinioOverview() : Promise.resolve(null),
      ]);
      setTemplates(tplRes.templates);
      setDeployments(depRes.deployments);
      setHardeningItems(hardRes.items);
      setNodes(nodeRes.nodes);
      setGithubStatus(ghRes);
      if (ghRes?.defaultOrg) {
        setGithubOrg((prev) => (prev.trim() ? prev : ghRes.defaultOrg || ''));
        setLinkOrg((prev) => (prev.trim() ? prev : ghRes.defaultOrg || ''));
      }
      if (!isSecOpsLead && ghRes?.envTokenConfigured) {
        setCreateGithubRepo(true);
      }
      if (nodeRes.nodes.length > 0) {
        setDepNodeId((prev) =>
          nodeRes.nodes.some((n) => n.id === prev) ? prev : nodeRes.nodes[0].id
        );
        setPrevNodeId((prev) =>
          nodeRes.nodes.some((n) => n.id === prev) ? prev : nodeRes.nodes[0].id
        );
      }
      if (s3Res) {
        setMinioConfig(s3Res.config);
        setMinioLogs(s3Res.syncLogs);
        setMinioEndpoint(s3Res.config.endpointUrl);
        setMinioBucket(s3Res.config.bucket);
        setMinioRegion(s3Res.config.region);
        setMinioAccess(s3Res.config.accessKey);
        setMinioAutoSync(s3Res.config.autoSyncBackups);
      } else {
        setMinioConfig(null);
        setMinioLogs([]);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur chargement studio déploiement', true);
    } finally {
      setLoading(false);
    }
  }, [isSecOpsLead, onNotify]);

  useEffect(() => {
    void loadCoreData();
  }, [loadCoreData]);

  useEffect(() => {
    if (!defaultGithubOrg) return;
    setGithubOrg((prev) => (prev.trim() ? prev : defaultGithubOrg));
    setLinkOrg((prev) => (prev.trim() ? prev : defaultGithubOrg));
    setGithubStatus((prev) => (prev ? { ...prev, defaultOrg: defaultGithubOrg } : prev));
  }, [defaultGithubOrg]);

  useEffect(() => {
    if (!isSecOpsLead && subView === 'nodes') {
      onChangeSubView('catalog');
    }
  }, [isSecOpsLead, onChangeSubView, subView]);

  useEffect(() => {
    if (!vaultRepoId && repos.length > 0) {
      setVaultRepoId(activeRepoId || repos[0].repo.id);
    }
  }, [activeRepoId, repos, vaultRepoId]);

  useEffect(() => {
    if (!cicdRepoId && repos.length > 0) {
      setCicdRepoId(activeRepoId || repos[0].repo.id);
    }
  }, [activeRepoId, repos, cicdRepoId]);

  useEffect(() => {
    const tpl = templates.find((t) => t.id === selectedTemplate);
    const preferred = tpl?.defaultPort || 3000;
    let cancelled = false;
    void api
      .getNextDeployPort(depNodeId, preferred)
      .then((info) => {
        if (!cancelled) setSuggestedPortInfo(info);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [depNodeId, selectedTemplate, templates, deployments.length]);

  const loadCicdData = useCallback(async () => {
    try {
      const prevPromise = api.listPreviews();
      if (!cicdRepoId) {
        const prevRes = await prevPromise;
        setPreviews(prevRes.previews);
        setWorkflowState(null);
        setGithubRunsData(null);
        return;
      }
      const [wfRes, runsRes, prevRes] = await Promise.all([
        api.getRepoWorkflow(cicdRepoId).catch(() => null),
        api.listGithubRuns(cicdRepoId).catch(() => null),
        prevPromise,
      ]);
      setWorkflowState(wfRes);
      setGithubRunsData(runsRes);
      setPreviews(prevRes.previews);

      const linkedDep = deployments.find((d) => d.repoId === cicdRepoId);
      const selectedRepo = repos.find((r) => r.repo.id === cicdRepoId);
      if (linkedDep) {
        setWfDomain((prev) => prev || linkedDep.domain);
        setPrevDomainBase((prev) => prev || linkedDep.domain);
      } else if (selectedRepo) {
        const guess = `${selectedRepo.repo.name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}.alger.dz`;
        setWfDomain((prev) => prev || guess);
        setPrevDomainBase((prev) => prev || guess);
      }
      if (selectedRepo) {
        setWfBranch(selectedRepo.currentBranch || 'main');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur chargement CI/CD', true);
    }
  }, [cicdRepoId, deployments, onNotify, repos]);

  useEffect(() => {
    if (subView === 'cicd') {
      void loadCicdData();
    }
  }, [subView, loadCicdData]);

  const loadVault = useCallback(async () => {
    if (!vaultRepoId) {
      setVaultEntries([]);
      return;
    }
    try {
      const res = await api.listVaultEntries(vaultRepoId, vaultEnv);
      setVaultEntries(res.entries);
      setRevealedValues({});
    } catch {
      setVaultEntries([]);
    }
  }, [vaultRepoId, vaultEnv]);

  useEffect(() => {
    if (subView === 'vault') {
      void loadVault();
    }
  }, [subView, loadVault]);

  const handleTemplateSelect = (tpl: DeployTemplateInfo) => {
    setSelectedTemplate(tpl.id);
    setDepCpu(tpl.recommendedCpu);
    setDepMemMb(tpl.recommendedMemoryMb);
  };

  const applyExistingRepoSelection = useCallback(
    (detail: RepoStatusDetail) => {
      setSourceMode('existing');
      setSelectedExistingRepoId(detail.repo.id);
      setDepName(detail.repo.name);
      const slug =
        detail.repo.name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 28) || 'app-service';
      setDepDomain(`${slug}.alger.dz`);
      setGithubBranch(detail.currentBranch || detail.repo.branch || 'main');
      setDepPortInput('');
      if (detail.repo.templateId) {
        const matchedTpl = templates.find((t) => t.id === detail.repo.templateId);
        if (matchedTpl) {
          setSelectedTemplate(matchedTpl.id);
          setDepCpu(matchedTpl.recommendedCpu);
          setDepMemMb(matchedTpl.recommendedMemoryMb);
        }
      }
    },
    [templates]
  );

  // Consume one-shot preselection when navigating from Projets -> "Déployer"
  useEffect(() => {
    if (!preselectedRepoId) return;
    const found = repos.find((r) => r.repo.id === preselectedRepoId);
    if (!found) return;
    applyExistingRepoSelection(found);
    onConsumePreselect?.();
  }, [applyExistingRepoSelection, onConsumePreselect, preselectedRepoId, repos]);

  const suggestedSlug = depName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '');

  const handleDeploySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sourceMode === 'existing' && !selectedExistingRepoId) {
      onNotify('Sélectionnez un dépôt dans vos projets créés avant de déployer.', true);
      return;
    }
    if (!depName.trim() || !depDomain.trim()) {
      onNotify('Nom de la plateforme et domaine requis.', true);
      return;
    }
    setDeploying(true);
    try {
      const effectiveToken =
        sourceMode === 'github'
          ? useCustomImportPat || !githubStatus?.envTokenConfigured
            ? githubToken.trim() || undefined
            : undefined
          : sourceMode === 'template' &&
            createGithubRepo &&
            (useCustomAutoPat || !githubStatus?.envTokenConfigured) &&
            autoGithubPat.trim()
          ? autoGithubPat.trim()
          : undefined;
      const parsedPort = depPortInput.trim() ? Number(depPortInput.trim()) : undefined;
      const { deployment } = await api.deployPlatform({
        sourceMode,
        existingRepoId: sourceMode === 'existing' ? selectedExistingRepoId : undefined,
        templateId:
          sourceMode === 'template'
            ? selectedTemplate
            : sourceMode === 'existing'
            ? repos.find((r) => r.repo.id === selectedExistingRepoId)?.repo.templateId as StackTemplateId | undefined
            : undefined,
        githubUrl: sourceMode === 'github' ? githubUrl.trim() : undefined,
        branch:
          sourceMode === 'github' || sourceMode === 'existing'
            ? githubBranch.trim() || undefined
            : undefined,
        token: effectiveToken,
        createGithubRepo: sourceMode === 'template' ? createGithubRepo : false,
        githubRepoName:
          sourceMode === 'template' && createGithubRepo
            ? githubRepoName.trim() || suggestedSlug || undefined
            : undefined,
        githubPrivate: sourceMode === 'template' && createGithubRepo ? githubPrivate : undefined,
        githubOrg:
          sourceMode === 'template' && createGithubRepo && githubOrg.trim()
            ? githubOrg.trim()
            : undefined,
        installDependencies: sourceMode === 'template' ? installDependencies : false,
        name: depName.trim(),
        domain: depDomain.trim(),
        appPort: parsedPort && Number.isFinite(parsedPort) ? parsedPort : undefined,
        environment: depEnv,
        nodeId: depNodeId,
        proxyEngine: depProxy,
        cpuLimit: depCpu,
        memoryLimitMb: depMemMb,
        hardenRuntime: depHarden,
        enableAutoBackup: depBackup,
        enableSlaProbe: depSla,
        publicHealthUrl: depHealthUrl.trim() || undefined,
      });
      setLastProvisioned(deployment);
      setVaultRepoId(deployment.repoId);
      setCicdRepoId(deployment.repoId);
      onSelectRepo?.(deployment.repoId);
      setDepName('');
      setDepDomain('');
      setDepPortInput('');
      setSelectedExistingRepoId('');
      setGithubUrl('');
      setGithubToken('');
      setGithubRepoName('');
      setGithubOrg('');
      setAutoGithubPat('');
      setUseCustomAutoPat(false);
      setUseCustomImportPat(false);
      setGhVerifyResult(null);
      setDepHealthUrl('');
      await Promise.all([loadCoreData(), onRefreshRepos()]);
      onNotify(
        sourceMode === 'existing'
          ? `Projet existant « ${deployment.name} » déployé sur ${deployment.domain} (port :${deployment.appPort}) sans recréer de dépôt.`
          : deployment.githubRepoUrl
          ? `Projet ${deployment.name} créé (${deployment.workspacePath || deployment.repoId}) et poussé sur GitHub.`
          : `Projet ${deployment.name} créé dans ${deployment.workspacePath || deployment.repoId} (port :${deployment.appPort}).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Échec du déploiement', true);
    } finally {
      setDeploying(false);
    }
  };

  const handleStartE2ePipeline = async () => {
    if (sourceMode !== 'template') {
      onNotify('Le pipeline E2E 7 étapes est disponible pour les modèles de stack.', true);
      return;
    }
    if (!depName.trim() || !depDomain.trim()) {
      onNotify('Nom de la plateforme et domaine requis.', true);
      return;
    }
    setDeploying(true);
    try {
      const effectiveToken =
        (useCustomAutoPat || !githubStatus?.envTokenConfigured) && autoGithubPat.trim()
          ? autoGithubPat.trim()
          : undefined;
      const parsedPort = depPortInput.trim() ? Number(depPortInput.trim()) : undefined;
      const { pipeline } = await api.startPipeline({
        name: depName.trim(),
        domain: depDomain.trim(),
        templateId: selectedTemplate,
        environment: depEnv,
        nodeId: depNodeId,
        proxyEngine: depProxy,
        appPort: parsedPort && Number.isFinite(parsedPort) ? parsedPort : undefined,
        cpuLimit: depCpu,
        memoryLimitMb: depMemMb,
        hardenRuntime: depHarden,
        installDependencies,
        githubRepoName: githubRepoName.trim() || suggestedSlug || undefined,
        githubPrivate,
        githubOrg: githubOrg.trim() || undefined,
        branch: 'main',
        githubToken: effectiveToken,
      });
      await Promise.all([loadCoreData(), onRefreshRepos()]);
      onChangeSubView('secops');
      onNotify(
        pipeline.status === 'failed'
          ? `Pipeline E2E interrompu à l’étape ${pipeline.failedStep} — consultez l’onglet Pipeline E2E & SecOps pour reprendre.`
          : `Pipeline E2E terminé (${pipeline.status}) pour ${pipeline.config.name}.`,
        pipeline.status === 'failed'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Échec lancement pipeline E2E', true);
    } finally {
      setDeploying(false);
    }
  };

  const handleVerifyGithub = async (
    customToken?: string,
    orgOverride?: string,
    requireCustomToken = false
  ) => {
    if (requireCustomToken && !customToken?.trim()) {
      const msg = 'Saisissez un jeton GitHub PAT personnalisé ou cliquez sur « Utiliser jeton serveur ».';
      setGhVerifyResult({
        valid: false,
        username: null,
        scopes: [],
        orgs: [],
        orgAccessible: null,
        message: msg,
      });
      onNotify(msg, true);
      return;
    }
    setVerifyingGh(true);
    try {
      const res = await api.verifyGithubConnection({
        token: customToken?.trim() || undefined,
        org: orgOverride?.trim() || undefined,
      });
      setGhVerifyResult(res);
      if (!res.valid) {
        onNotify(res.message, true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Vérification GitHub impossible';
      setGhVerifyResult({
        valid: false,
        username: null,
        scopes: [],
        orgs: [],
        orgAccessible: null,
        message: msg,
      });
      onNotify(msg, true);
    } finally {
      setVerifyingGh(false);
    }
  };

  const handleLinkDepToGithub = async (dep: PlatformDeploymentRecord) => {
    if (!linkRepoName.trim()) {
      onNotify('Indiquez le nom du dépôt GitHub à créer.', true);
      return;
    }
    setLinkingBusy(true);
    try {
      const res = await api.linkRepoToGithub(dep.repoId, {
        repoName: linkRepoName.trim(),
        description: `Plateforme ${dep.name} (${dep.domain}) — SecOps & Git Sync`,
        privateRepo: linkPrivate,
        org: linkOrg.trim() || undefined,
        token: useCustomLinkPat || !githubStatus?.envTokenConfigured ? linkToken.trim() || undefined : undefined,
      });
      setLinkingDepId(null);
      setLinkToken('');
      setUseCustomLinkPat(false);
      await Promise.all([loadCoreData(), onRefreshRepos()]);
      onNotify(`Projet ${dep.name} publié sur GitHub : ${res.htmlUrl}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Publication GitHub échouée', true);
    } finally {
      setLinkingBusy(false);
    }
  };

  const handleBlueGreen = async (id: string, simulateFail = false) => {
    setBusyDeployId(id);
    try {
      const res = await api.triggerBlueGreenDeploy(id, simulateFail);
      await loadCoreData();
      onNotify(res.message, res.rolledBack);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Bascule Blue/Green échouée', true);
    } finally {
      setBusyDeployId(null);
    }
  };

  const handleRollback = async (id: string) => {
    setBusyDeployId(id);
    try {
      const { deployment } = await api.rollbackBlueGreenDeploy(id);
      await loadCoreData();
      onNotify(
        `Rollback effectué : ${deployment.name} est rétabli sur le slot ${deployment.activeSlot.toUpperCase()}.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rollback impossible', true);
    } finally {
      setBusyDeployId(null);
    }
  };

  const handleApplyHardening = async (repoId: string) => {
    setBusyHardeningRepo(repoId);
    try {
      const res = await api.applyRuntimeHardening(repoId);
      setHardeningItems(res.items);
      await loadCoreData();
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Durcissement impossible', true);
    } finally {
      setBusyHardeningRepo(null);
    }
  };

  const handleAddEnvVar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vaultRepoId || !newEnvKey.trim()) return;
    setSavingEnv(true);
    try {
      const res = await api.setVaultEntry(vaultRepoId, vaultEnv, newEnvKey.trim(), newEnvVal);
      setVaultEntries(res.entries);
      setNewEnvKey('');
      setNewEnvVal('');
      onNotify('Variable chiffrée enregistrée dans le coffre AES-256-GCM.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur enregistrement variable', true);
    } finally {
      setSavingEnv(false);
    }
  };

  const handleToggleReveal = async (key: string) => {
    if (revealedValues[key] !== undefined) {
      setRevealedValues((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });
      return;
    }
    try {
      const res = await api.revealVaultEntry(vaultRepoId, vaultEnv, key);
      setRevealedValues((prev) => ({ ...prev, [key]: res.value }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Déchiffrement impossible', true);
    }
  };

  const handleDeleteEnv = async (key: string) => {
    try {
      const res = await api.deleteVaultEntry(vaultRepoId, vaultEnv, key);
      setVaultEntries(res.entries);
      onNotify(`Variable ${key} retirée du coffre.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
    }
  };

  const handleMaterializeEnv = async () => {
    if (!vaultRepoId) return;
    try {
      const res = await api.materializeVaultEnv(vaultRepoId, vaultEnv);
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Injection runtime échouée', true);
    }
  };

  const handleScanLeaks = async () => {
    if (!vaultRepoId) return;
    setScanningLeaks(true);
    try {
      const res = await api.scanRepoLeaks(vaultRepoId);
      setScanResult(res);
      onNotify(
        res.clean
          ? 'Aucune fuite de secret détectée dans le dépôt.'
          : `${res.findings.length} alerte(s) détectée(s) avant push.`,
        !res.clean
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Scan impossible', true);
    } finally {
      setScanningLeaks(false);
    }
  };

  const handleAddNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nodeName.trim() || !nodeHost.trim()) return;
    setAddingNode(true);
    try {
      const { node } = await api.addServerNode({
        name: nodeName.trim(),
        role: nodeRole,
        host: nodeHost.trim(),
        wireguardIp: nodeWgIp.trim() || undefined,
        sshPort: Number(nodeSshPort) || 22,
        sshUser: nodeSshUser.trim() || 'deploy',
      });
      setNodeName('');
      setNodeHost('');
      setNodeWgIp('');
      await loadCoreData();
      setExpandedKeyNodeId(node.id);
      onNotify(`Serveur ${node.name} ajouté avec paire de clés Ed25519.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Ajout serveur impossible', true);
    } finally {
      setAddingNode(false);
    }
  };

  const handleTestNode = async (id: string) => {
    setTestingNodeId(id);
    try {
      const { node } = await api.testServerNode(id);
      await loadCoreData();
      onNotify(
        node.status === 'online'
          ? `${node.name} joignable (${node.lastLatencyMs} ms).`
          : `${node.name} hors ligne : ${node.lastBanner || 'injoignable'}`,
        node.status !== 'online'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test SSH échoué', true);
    } finally {
      setTestingNodeId(null);
    }
  };

  const handleDeleteNode = async (id: string) => {
    try {
      await api.removeServerNode(id);
      await loadCoreData();
      onNotify('Nœud serveur retiré.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
    }
  };

  const handleRegenerateNodeKey = async (id: string) => {
    setRegeneratingNodeId(id);
    try {
      const { node } = await api.regenerateServerNodeKey(id);
      await loadCoreData();
      setExpandedKeyNodeId(node.id);
      onNotify(`Nouvelle clé SSH OpenSSH Ed25519 générée pour ${node.name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Rotation de clé impossible', true);
    } finally {
      setRegeneratingNodeId(null);
    }
  };

  const handleExecNodeDiagnostic = async (nodeId: string, commandKey: NodeDiagnosticCommand) => {
    const busy = `${nodeId}:${commandKey}`;
    setDiagBusyKey(busy);
    try {
      const { result } = await api.execNodeDiagnostic(nodeId, commandKey);
      setNodeDiagnostics((prev) => ({ ...prev, [nodeId]: result }));
      onNotify(
        result.exitCode === 0
          ? `${result.nodeName} : ${result.commandLabel} (exit 0 · ${result.durationMs} ms)`
          : `${result.nodeName} : ${result.commandLabel} terminé avec exit ${result.exitCode}`,
        result.exitCode !== 0
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Diagnostic SSH échoué', true);
    } finally {
      setDiagBusyKey(null);
    }
  };

  const handleGenerateWorkflow = async (commitAndPush: boolean) => {
    if (!cicdRepoId) return;
    setWfGenerating(true);
    try {
      const res = await api.generateRepoWorkflow(cicdRepoId, {
        domain: wfDomain.trim() || undefined,
        branch: wfBranch.trim() || undefined,
        commitAndPush,
      });
      await Promise.all([loadCicdData(), onRefreshRepos()]);
      onNotify(
        commitAndPush
          ? res.pushed
            ? `Workflow .github/workflows/ci-cd.yml généré et poussé sur GitHub.`
            : `Workflow généré localement (push : ${res.pushError || 'à synchroniser'}).`
          : `Workflow .github/workflows/ci-cd.yml écrit dans le workspace.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Génération workflow échouée', true);
    } finally {
      setWfGenerating(false);
    }
  };

  const handleDispatchWorkflow = async () => {
    if (!cicdRepoId) return;
    setWfDispatching(true);
    try {
      const res = await api.dispatchGithubWorkflow(cicdRepoId, 'ci-cd.yml', wfBranch.trim() || 'main');
      await loadCicdData();
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Déclenchement GitHub Actions refusé', true);
    } finally {
      setWfDispatching(false);
    }
  };

  const handleDeployPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cicdRepoId) {
      onNotify('Sélectionnez un dépôt cible.', true);
      return;
    }
    setDeployingPreview(true);
    try {
      const { preview } = await api.deployPreview({
        repoId: cicdRepoId,
        prNumber: Number(prevPrNumber) || 1,
        branch: prevBranch.trim() || undefined,
        domainBase: prevDomainBase.trim() || undefined,
        nodeId: prevNodeId || undefined,
        proxyEngine: prevProxyEngine,
      });
      await loadCicdData();
      setExpandedPreviewLogsId(preview.id);
      onNotify(
        `Environnement Preview PR #${preview.prNumber} (${preview.previewDomain}) : ${preview.status} (${preview.executionMode}).`,
        preview.status === 'failed'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Création preview échouée', true);
    } finally {
      setDeployingPreview(false);
    }
  };

  const handleProbePreview = async (id: string) => {
    setProbingPreviewId(id);
    try {
      const { preview } = await api.probePreview(id);
      await loadCicdData();
      onNotify(
        preview.healthHttpStatus
          ? `${preview.previewDomain} → HTTP ${preview.healthHttpStatus}`
          : `${preview.previewDomain} : ${preview.status}`,
        preview.status === 'degraded' || preview.status === 'failed'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sonde preview impossible', true);
    } finally {
      setProbingPreviewId(null);
    }
  };

  const handleDestroyPreview = async (id: string) => {
    try {
      await api.destroyPreview(id);
      await loadCicdData();
      onNotify('Environnement de preview supprimé (conteneur, route proxy et fichiers).');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression preview impossible', true);
    }
  };

  const handleSaveMinio = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMinio(true);
    try {
      const { config } = await api.saveMinioConfig({
        endpointUrl: minioEndpoint.trim(),
        bucket: minioBucket.trim(),
        region: minioRegion.trim() || 'us-east-1',
        accessKey: minioAccess.trim(),
        secretKey: minioSecret.trim() || undefined,
        autoSyncBackups: minioAutoSync,
      });
      setMinioConfig(config);
      setMinioSecret('');
      onNotify('Configuration MinIO S3 enregistrée (clé secrète chiffrée AES-256-GCM).');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Configuration MinIO invalide', true);
    } finally {
      setSavingMinio(false);
    }
  };

  const handleTestMinio = async () => {
    setTestingMinio(true);
    try {
      const { config } = await api.testMinioConnection();
      setMinioConfig(config);
      onNotify(config.lastTestMessage || 'Test MinIO terminé.', !config.lastTestOk);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test MinIO échoué', true);
    } finally {
      setTestingMinio(false);
    }
  };

  const handleSyncMinio = async () => {
    setSyncingMinio(true);
    try {
      const res = await api.syncBackupsToMinio();
      setMinioLogs(res.logs);
      onNotify(
        res.syncedCount > 0
          ? `${res.syncedCount} archive(s) externalisée(s) vers MinIO.`
          : res.failedCount > 0
          ? `${res.failedCount} échec(s) de transfert vers MinIO (voir journal S3).`
          : 'Toutes les sauvegardes récentes sont déjà synchronisées ou aucune archive disponible.',
        res.failedCount > 0
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Synchronisation MinIO échouée', true);
    } finally {
      setSyncingMinio(false);
    }
  };

  const copyText = (id: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
  };

  const subTabs: Array<{ key: DeploySubView; label: string; icon: typeof Rocket }> = [
    { key: 'catalog', label: 'Déploiement', icon: Rocket },
    { key: 'secops', label: 'Pipeline E2E & SecOps', icon: ShieldCheck },
    { key: 'cicd', label: 'CI/CD & Previews', icon: GitPullRequest },
    { key: 'bluegreen', label: 'Blue/Green', icon: ArrowRightLeft },
    { key: 'vault', label: 'Coffre .env', icon: Lock },
    ...(isSecOpsLead
      ? [{ key: 'nodes' as const, label: 'Serveurs & S3', icon: Server }]
      : []),
    { key: 'guide', label: 'Guide Dev', icon: BookOpen },
  ];

  const hardenedCount = hardeningItems.filter((i) => i.score === 100).length;
  const onlineNodesCount = nodes.filter((n) => n.status === 'online').length;
  const effectiveSubView: DeploySubView = !isSecOpsLead && subView === 'nodes' ? 'catalog' : subView;

  const activeTemplateObj = templates.find((t) => t.id === selectedTemplate) || templates[0] || null;
  const effectiveNodeObj = nodes.find((n) => n.id === depNodeId) || nodes[0] || null;
  const previewBluePort = depPortInput.trim()
    ? Number(depPortInput.trim()) || activeTemplateObj?.defaultPort || 3000
    : suggestedPortInfo?.suggestedPort || activeTemplateObj?.defaultPort || 3000;
  const previewSlug = suggestedSlug || 'nouveau-projet';

  const getTemplateCategory = (id: StackTemplateId): 'api' | 'fullstack' | 'data' => {
    if (id === 'nextjs-node' || id === 'wordpress-hardened') return 'fullstack';
    if (id === 'postgres-redis') return 'data';
    return 'api';
  };

  const filteredTemplates = templates.filter((tpl) => {
    if (stackCategory !== 'all' && getTemplateCategory(tpl.id) !== stackCategory) return false;
    const q = stackQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      tpl.name.toLowerCase().includes(q) ||
      tpl.stackLabel.toLowerCase().includes(q) ||
      tpl.technologies.some((t) => t.toLowerCase().includes(q))
    );
  });

  const filteredDeployments = deployments.filter((dep) => {
    if (depFilter === 'production' && dep.environment !== 'production') return false;
    if (depFilter === 'staging' && dep.environment !== 'staging') return false;
    if (depFilter === 'remote-ssh' && dep.executionMode !== 'remote-ssh') return false;
    if (depFilter === 'local-docker' && dep.executionMode !== 'local-docker') return false;
    const q = depSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      dep.name.toLowerCase().includes(q) ||
      dep.domain.toLowerCase().includes(q) ||
      dep.repoId.toLowerCase().includes(q) ||
      (dep.workspacePath || '').toLowerCase().includes(q) ||
      (dep.templateId || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      {/* Studio Overview Strip — simplified for developers, full KPIs for secops-lead */}
      {isSecOpsLead && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-mono font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400 mb-1">
                <span>Cellule Technique de Numérisation · Wilaya d&apos;Alger</span>
                <span>·</span>
                <span>SecOps Lead</span>
              </div>
              <h1 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                Orchestrateur Multi-Plateforme &amp; Production Backend
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Déploiement multi-stacks avec allocation de port sans conflit, bascule Zero-Downtime Blue/Green et coffre chiffré .env.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4 text-left sm:text-right font-mono tabular-nums w-full sm:w-auto pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-200 dark:border-slate-800/80">
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Plateformes</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {deployments.length}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Compose durci</div>
                <div className="text-base font-bold text-emerald-600 dark:text-emerald-400">
                  {hardenedCount}/{hardeningItems.length}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Nœuds en ligne</div>
                <div className="text-base font-bold text-cyan-600 dark:text-cyan-400">
                  {onlineNodesCount}/{nodes.length}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Stockage S3</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {minioConfig?.configured ? 'Actif' : 'À configurer'}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center gap-1.5">
            {subTabs.map(({ key, label, icon: Icon }) => {
              const active = subView === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onChangeSubView(key)}
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-cyan-600 text-white shadow-sm'
                      : 'bg-slate-100/90 dark:bg-[#06090F] text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {loading ? (
        <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse" />
      ) : effectiveSubView === 'catalog' ? (
        <div className="space-y-6">
          {/* Source Selector & Stack Catalog */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  1. Choisir la source ou le modèle de plateforme
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Génère le code starter, Dockerfile multi-stage, docker-compose.yml durci, pipeline CI/CD et coffre .env.
                </p>
              </div>
              <div className="inline-flex flex-wrap p-1 rounded-lg bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800 gap-1">
                <button
                  type="button"
                  onClick={() => setSourceMode('existing')}
                  className={`inline-flex items-center gap-1.5 px-3 min-h-[36px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sourceMode === 'existing'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <FolderOpen className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                  <span>Projets créés ({repos.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('template')}
                  className={`px-3 min-h-[36px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sourceMode === 'template'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Nouveau ({templates.length} Stacks)
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('github')}
                  className={`px-3 min-h-[36px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    sourceMode === 'github'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Depuis GitHub
                </button>
              </div>
            </div>

            {sourceMode === 'existing' ? (() => {
              const projectNameById = new Map<string, string>();
              for (const p of projects) {
                projectNameById.set(p.id, p.name);
              }
              const deploymentsByRepo = new Map<string, PlatformDeploymentRecord[]>();
              for (const dep of deployments) {
                const list = deploymentsByRepo.get(dep.repoId) || [];
                list.push(dep);
                deploymentsByRepo.set(dep.repoId, list);
              }
              const undeployedCount = repos.filter((r) => !deploymentsByRepo.has(r.repo.id)).length;
              const deployedCount = repos.length - undeployedCount;
              const q = existingRepoQuery.trim().toLowerCase();
              const visibleRepos = repos.filter((r) => {
                const isDeployed = deploymentsByRepo.has(r.repo.id);
                if (existingDeployFilter === 'undeployed' && isDeployed) return false;
                if (existingDeployFilter === 'deployed' && !isDeployed) return false;
                if (!q) return true;
                const projName = projectNameById.get(r.repo.projectId || 'proj-default') || '';
                return (
                  r.repo.name.toLowerCase().includes(q) ||
                  (r.repo.githubOwnerRepo || '').toLowerCase().includes(q) ||
                  (r.repo.templateId || '').toLowerCase().includes(q) ||
                  projName.toLowerCase().includes(q)
                );
              });
              const chosenDetail = repos.find((r) => r.repo.id === selectedExistingRepoId) || null;
              const chosenDeps = chosenDetail ? deploymentsByRepo.get(chosenDetail.repo.id) || [] : [];
              const siblingRepos = chosenDetail
                ? repos.filter(
                    (r) =>
                      r.repo.id !== chosenDetail.repo.id &&
                      (r.repo.projectId || 'proj-default') ===
                        (chosenDetail.repo.projectId || 'proj-default')
                  )
                : [];

              return (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          { id: 'all', label: `Tous (${repos.length})` },
                          { id: 'undeployed', label: `À déployer (${undeployedCount})` },
                          { id: 'deployed', label: `Déjà déployés (${deployedCount})` },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setExistingDeployFilter(f.id)}
                          className={`px-3 min-h-[36px] text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 tabular-nums transition-colors cursor-pointer ${
                            existingDeployFilter === f.id
                              ? 'border-cyan-500/50 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                    <div className="relative w-full sm:w-72">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={existingRepoQuery}
                        onChange={(e) => setExistingRepoQuery(e.target.value)}
                        placeholder="Rechercher projet, dépôt ou stack..."
                        className="w-full ps-8 pe-8 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
                      />
                      {existingRepoQuery && (
                        <button
                          type="button"
                          onClick={() => setExistingRepoQuery('')}
                          aria-label="Effacer la recherche"
                          className="absolute end-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {visibleRepos.length === 0 ? (
                    <div className="p-8 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 space-y-2">
                      <FolderOpen className="w-7 h-7 text-slate-400 mx-auto" />
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {repos.length === 0
                          ? 'Aucun dépôt créé dans vos projets pour le moment'
                          : 'Aucun dépôt ne correspond à ce filtre'}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {repos.length === 0
                          ? 'Créez un projet depuis l’onglet Projets ou basculez vers Nouveau / Depuis GitHub.'
                          : 'Essayez un autre mot-clé ou réinitialisez le filtre.'}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-[340px] overflow-y-auto pe-1">
                      {visibleRepos.map((detail) => {
                        const r = detail.repo;
                        const isSelected = selectedExistingRepoId === r.id;
                        const projLabel =
                          projectNameById.get(r.projectId || 'proj-default') || 'Projet principal';
                        const linkedDeps = deploymentsByRepo.get(r.id) || [];
                        const firstDep = linkedDeps[0] || null;
                        const logoId =
                          r.templateId || (r.kind === 'frontend' ? 'react-vite' : 'nestjs-node');
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => applyExistingRepoSelection(detail)}
                            className={`text-start p-3.5 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between gap-2.5 ${
                              isSelected
                                ? 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/25'
                                : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/60 dark:bg-[#06090F]/70'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 shrink-0">
                                  <StackLogoSvg id={logoId} className="w-5 h-5" />
                                </div>
                                <div className="min-w-0">
                                  <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                                    {r.name}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate inline-flex items-center gap-1 max-w-full">
                                    <FolderOpen className="w-3 h-3 shrink-0" />
                                    <span className="truncate">{projLabel}</span>
                                  </div>
                                </div>
                              </div>
                              {isSelected && (
                                <span
                                  aria-hidden="true"
                                  className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-cyan-600 text-white shrink-0"
                                >
                                  <Check className="w-2.5 h-2.5" />
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800/80 text-[11px] tabular-nums">
                              <span className="inline-flex items-center gap-1 font-mono text-slate-500 dark:text-slate-400">
                                <GitBranch className="w-3 h-3 shrink-0" />
                                {detail.currentBranch || r.branch || 'main'}
                              </span>
                              {firstDep ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                                  <span>Déployé · :{firstDep.appPort}</span>
                                </span>
                              ) : (
                                <span className="text-cyan-700 dark:text-cyan-400 font-medium">
                                  Prêt à déployer
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {chosenDetail && (
                    <div className="rounded-xl bg-slate-50 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800 px-4 py-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-slate-700 dark:text-slate-200">
                          <CheckCircle2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                          <span>
                            Dépôt existant sélectionné :{' '}
                            <strong className="text-slate-900 dark:text-slate-100">
                              {chosenDetail.repo.name}
                            </strong>{' '}
                            — aucun doublon ne sera créé, l&apos;overlay Docker/CI-CD sera ajouté sans écraser votre code.
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            Branche : {githubBranch}
                          </span>
                        </div>
                      </div>

                      {chosenDeps.length > 0 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800 text-amber-800 dark:text-amber-300">
                          <div className="inline-flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Déjà déployé sur{' '}
                              <strong className="font-mono">{chosenDeps[0].domain}</strong> (port{' '}
                              <strong className="font-mono tabular-nums">:{chosenDeps[0].appPort}</strong>, slot{' '}
                              {chosenDeps[0].activeSlot}). Choisissez un autre sous-domaine (ex. staging) ou ouvrez le déploiement existant.
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setExpandedDepId(chosenDeps[0].id);
                              setDepSearch(chosenDeps[0].name);
                              const el = document.getElementById('deployed-platforms-hub');
                              el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }}
                            className="text-[11px] font-semibold text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Voir le déploiement
                          </button>
                        </div>
                      )}

                      {siblingRepos.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>Autres dépôts du même projet :</span>
                          {siblingRepos.slice(0, 4).map((sib) => (
                            <button
                              key={sib.repo.id}
                              type="button"
                              onClick={() => applyExistingRepoSelection(sib)}
                              className="inline-flex items-center gap-1 font-medium text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer"
                            >
                              <span>{sib.repo.name}</span>
                              <span className="text-slate-400">({sib.repo.kind || 'backend'})</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })() : sourceMode === 'template' ? (
              <div className="space-y-3.5">
                {/* Interactive Catalog Filters */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'all', label: 'Toutes' },
                        { id: 'api', label: 'API Backend' },
                        { id: 'fullstack', label: 'Full-Stack & CMS' },
                        { id: 'data', label: 'Bases & Cache' },
                      ] as const
                    ).map((cat) => (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setStackCategory(cat.id)}
                        className={`px-3 min-h-[36px] text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                          stackCategory === cat.id
                            ? 'border-cyan-500/50 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={stackQuery}
                      onChange={(e) => setStackQuery(e.target.value)}
                      placeholder="Filtrer (Laravel, NestJS, Go...)"
                      className="w-full pl-8 pr-3 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  {filteredTemplates.map((tpl) => {
                    const selected = selectedTemplate === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleTemplateSelect(tpl)}
                        className={`text-left p-4 rounded-xl border transition-colors cursor-pointer flex flex-col justify-between ${
                          selected
                            ? 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/25'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-slate-50/60 dark:bg-[#06090F]/70'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/80 shrink-0 shadow-2xs">
                                <StackLogoSvg id={tpl.id} className="w-5 h-5" />
                              </div>
                              <div className="min-w-0">
                                <div className="font-semibold text-sm text-slate-900 dark:text-slate-100 truncate">
                                  {tpl.name}
                                </div>
                                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                                  {tpl.stackLabel}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="text-[11px] font-mono text-cyan-700 dark:text-cyan-400 tabular-nums">
                                :{tpl.defaultPort}
                              </span>
                              {selected && (
                                <span
                                  aria-hidden="true"
                                  className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-cyan-600 text-white"
                                >
                                  <Check className="w-2.5 h-2.5" />
                                </span>
                              )}
                            </div>
                          </div>
                          <p className="mt-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {tpl.description}
                          </p>
                          {tpl.technologies.length > 0 && (
                            <div className="mt-2 text-[11px] font-mono text-cyan-700/90 dark:text-cyan-300/90">
                              {tpl.technologies.join(' · ')}
                            </div>
                          )}
                        </div>
                        <div className="mt-3 pt-2.5 border-t border-slate-200/80 dark:border-slate-800/80 space-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate">{tpl.runtimeImage}</span>
                            <span className="shrink-0">
                              {tpl.recommendedCpu} vCPU · {tpl.recommendedMemoryMb} Mo
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 dark:text-slate-500">
                            Arch: {tpl.targetArchitectures.map((a) => a.replace('linux/', '')).join(' · ')}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {filteredTemplates.length === 0 && (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
                    Aucune stack ne correspond à &laquo; {stackQuery} &raquo;.
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F]">
                {isSecOpsLead ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                      {githubStatus?.envTokenConfigured ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                          <span>
                            Jeton serveur actif
                            {githubStatus.githubUsername ? ` (@${githubStatus.githubUsername})` : ''}
                          </span>
                        </>
                      ) : (
                        <span>Aucun jeton GITHUB_TOKEN serveur (dépôt public sans PAT ou saisir un PAT ci-dessous)</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {githubStatus?.envTokenConfigured && (
                        <button
                          type="button"
                          onClick={() => {
                            setUseCustomImportPat((v) => !v);
                            setGithubToken('');
                            setGhVerifyResult(null);
                          }}
                          className="text-[11px] font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                        >
                          {useCustomImportPat ? 'Utiliser jeton serveur' : 'Utiliser un autre PAT'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={verifyingGh}
                        onClick={() =>
                          void handleVerifyGithub(
                            useCustomImportPat || !githubStatus?.envTokenConfigured ? githubToken : undefined,
                            undefined,
                            useCustomImportPat || !githubStatus?.envTokenConfigured
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <ShieldCheck className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                        <span>{verifyingGh ? 'Test...' : 'Tester GitHub'}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        githubStatus?.envTokenConfigured ? 'text-emerald-500' : 'text-amber-500'
                      }`}
                    />
                    <span>
                      {githubStatus?.envTokenConfigured
                        ? 'Accès GitHub configuré par l’équipe SecOps — indiquez simplement le dépôt à importer.'
                        : 'Importation des dépôts publics active. Pour un dépôt privé, sollicitez le Responsable SecOps.'}
                    </span>
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      URL ou raccourci GitHub (HTTPS, SSH ou propriétaire/dépôt)
                    </label>
                    <input
                      type="text"
                      name="gh_import_url"
                      autoComplete="off"
                      required={sourceMode === 'github'}
                      placeholder={
                        githubStatus?.defaultOrg
                          ? `${githubStatus.defaultOrg}/mon-projet`
                          : 'https://github.com/organisation/mon-projet'
                      }
                      value={githubUrl}
                      onChange={(e) => setGithubUrl(e.target.value)}
                      className="w-full px-3 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Branche {isSecOpsLead && (useCustomImportPat || !githubStatus?.envTokenConfigured) ? '& Jeton PAT' : ''}
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        name="gh_import_branch"
                        autoComplete="off"
                        value={githubBranch}
                        onChange={(e) => setGithubBranch(e.target.value)}
                        placeholder="main"
                        className={`${
                          isSecOpsLead && (useCustomImportPat || !githubStatus?.envTokenConfigured) ? 'w-24' : 'w-full'
                        } px-2.5 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono`}
                      />
                      {isSecOpsLead && (useCustomImportPat || !githubStatus?.envTokenConfigured) && (
                        <input
                          type="password"
                          name="gh_import_pat"
                          autoComplete="new-password"
                          data-lpignore="true"
                          data-1p-ignore="true"
                          value={githubToken}
                          onChange={(e) => setGithubToken(e.target.value)}
                          placeholder="ghp_... (si privé)"
                          className="flex-1 min-w-0 px-2.5 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
                        />
                      )}
                    </div>
                  </div>
                </div>
                {ghVerifyResult && (
                  <div
                    className={`px-3 py-2 rounded-lg border text-[11px] font-mono ${
                      ghVerifyResult.valid
                        ? 'border-emerald-300 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-200'
                        : 'border-red-300 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20 text-red-800 dark:text-red-200'
                    }`}
                  >
                    {ghVerifyResult.message}
                  </div>
                )}
              </div>
            )}

            {/* Deployment Configuration Form */}
            <form onSubmit={handleDeploySubmit} className="pt-4 border-t border-slate-200 dark:border-slate-800/80 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Nom de la plateforme
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Ex: Portail État Civil"
                    value={depName}
                    onChange={(e) => setDepName(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Nom de domaine (FQDN)
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="etatcivil.alger.dz"
                    value={depDomain}
                    onChange={(e) => setDepDomain(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Serveur cible
                  </label>
                  <select
                    value={depNodeId}
                    onChange={(e) => setDepNodeId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                  >
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.name} ({n.wireguardIp || n.host})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Environnement &amp; Proxy
                  </label>
                  <div className="flex gap-2">
                    <select
                      value={depEnv}
                      onChange={(e) => setDepEnv(e.target.value as VaultEnvironment)}
                      className="flex-1 px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                    >
                      <option value="production">Production</option>
                      <option value="staging">Staging</option>
                    </select>
                    <select
                      value={depProxy}
                      onChange={(e) => setDepProxy(e.target.value as 'nginx' | 'traefik')}
                      className="flex-1 px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                    >
                      <option value="nginx">Nginx</option>
                      <option value="traefik">Traefik</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Port hôte Blue (optionnel)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1024}
                      max={64500}
                      placeholder={
                        suggestedPortInfo ? `Auto (${suggestedPortInfo.suggestedPort})` : 'Auto'
                      }
                      value={depPortInput}
                      onChange={(e) => setDepPortInput(e.target.value)}
                      className="w-full px-3 min-h-[40px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono tabular-nums"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Slot Blue :{previewBluePort} · Green :{previewBluePort + 100}
                  </p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Quota CPU (cœurs)
                  </label>
                  <select
                    value={depCpu}
                    onChange={(e) => setDepCpu(e.target.value)}
                    className="w-full px-3 min-h-[40px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                  >
                    <option value="0.5">0.5 vCPU</option>
                    <option value="1.0">1.0 vCPU</option>
                    <option value="2.0">2.0 vCPU</option>
                    <option value="4.0">4.0 vCPU</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Mémoire RAM max (Mo)
                  </label>
                  <select
                    value={depMemMb}
                    onChange={(e) => setDepMemMb(Number(e.target.value))}
                    className="w-full px-3 min-h-[40px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                  >
                    <option value={512}>512 Mo</option>
                    <option value={1024}>1024 Mo (1 Go)</option>
                    <option value={2048}>2048 Mo (2 Go)</option>
                    <option value={4096}>4096 Mo (4 Go)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    URL Sonde /health publique (optionnelle)
                  </label>
                  <input
                    type="url"
                    placeholder="https://portail.alger.dz/health"
                    value={depHealthUrl}
                    onChange={(e) => setDepHealthUrl(e.target.value)}
                    className="w-full px-3 min-h-[40px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                  />
                </div>
              </div>

              {/* Pre-deploy Blueprint & Destination Location Preview */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]/80 p-3.5 text-xs space-y-2">
                <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
                  <FolderOpen className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span>Emplacement et routage prévus après création</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <div className="truncate">
                    <span className="text-slate-400 dark:text-slate-500">Dossier serveur : </span>
                    <span className="text-slate-900 dark:text-slate-100">.git-sync-workspaces/&lt;id-projet&gt;/</span>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-400 dark:text-slate-500">
                      {effectiveNodeObj?.authMethod === 'ed25519-key' ? 'Dossier SSH distant : ' : 'Exécution : '}
                    </span>
                    <span className="text-cyan-700 dark:text-cyan-300">
                      {effectiveNodeObj?.authMethod === 'ed25519-key'
                        ? `/opt/secops-apps/${previewSlug}`
                        : `Local (${effectiveNodeObj?.name || 'Serveur local'})`}
                    </span>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-400 dark:text-slate-500">Proxy &amp; Ports : </span>
                    <span className="text-slate-900 dark:text-slate-100">
                      {depDomain.trim() || `${previewSlug}.alger.dz`} → :{previewBluePort} / :{previewBluePort + 100}
                    </span>
                  </div>
                </div>
              </div>

              {sourceMode === 'template' && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#06090F] p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label className="inline-flex items-center gap-2.5 text-xs font-semibold text-slate-900 dark:text-slate-100 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={createGithubRepo}
                        onChange={(e) => setCreateGithubRepo(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600 text-cyan-600"
                      />
                      <GitBranch className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                      <span>Créer automatiquement un dépôt sur GitHub et pousser le projet</span>
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={installDependencies}
                        onChange={(e) => setInstallDependencies(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600 text-cyan-600"
                      />
                      <PackageCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Installer les dépendances locales (npm / composer)</span>
                    </label>
                  </div>

                  {createGithubRepo && (
                    <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-3">
                      {isSecOpsLead ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-1.5 text-[11px] font-mono">
                            {githubStatus?.envTokenConfigured ? (
                              <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Jeton serveur GITHUB_TOKEN actif
                                  {githubStatus.githubUsername ? ` (@${githubStatus.githubUsername})` : ''}
                                </span>
                              </span>
                            ) : (
                              <span className="text-amber-700 dark:text-amber-300">
                                Aucun GITHUB_TOKEN serveur — saisissez un PAT avec scope repo
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            {githubStatus?.envTokenConfigured && (
                              <button
                                type="button"
                                onClick={() => {
                                  setUseCustomAutoPat((v) => !v);
                                  setAutoGithubPat('');
                                  setGhVerifyResult(null);
                                }}
                                className="text-[11px] font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                              >
                                {useCustomAutoPat ? 'Utiliser jeton serveur' : 'Utiliser un autre PAT'}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={verifyingGh}
                              onClick={() =>
                                void handleVerifyGithub(
                                  useCustomAutoPat || !githubStatus?.envTokenConfigured ? autoGithubPat : undefined,
                                  githubOrg,
                                  useCustomAutoPat || !githubStatus?.envTokenConfigured
                                )
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <ShieldCheck className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                              <span>{verifyingGh ? 'Vérification...' : 'Tester connexion GitHub'}</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                          <CheckCircle2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              githubStatus?.envTokenConfigured ? 'text-emerald-500' : 'text-amber-500'
                            }`}
                          />
                          <span>
                            {githubStatus?.envTokenConfigured ? (
                              <>
                                Publication automatique activée
                                {githubStatus.defaultOrg ? (
                                  <>
                                    {' '}vers <strong>{githubStatus.defaultOrg}</strong>
                                  </>
                                ) : (
                                  ' sur GitHub'
                                )}
                                .
                              </>
                            ) : (
                              'La publication automatique sera disponible dès que le Responsable SecOps aura relié l’organisation.'
                            )}
                          </span>
                        </div>
                      )}

                      <div className={`grid grid-cols-1 sm:grid-cols-2 ${isSecOpsLead ? 'lg:grid-cols-3' : ''} gap-3`}>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            {isSecOpsLead ? 'Nom du dépôt GitHub' : 'Nom du projet sur GitHub'}
                          </label>
                          <input
                            type="text"
                            name="gh_new_repo_slug"
                            autoComplete="off"
                            data-lpignore="true"
                            data-1p-ignore="true"
                            value={githubRepoName}
                            onChange={(e) => setGithubRepoName(e.target.value)}
                            placeholder={suggestedSlug || 'mon-projet-backend'}
                            className="w-full px-3 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
                          />
                          <div className="mt-1 text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                            github.com/{githubOrg.trim().replace(/^@/, '') || githubStatus?.defaultOrg || githubStatus?.githubUsername || 'organisation'}/
                            {(githubRepoName.trim() || suggestedSlug || 'nouveau-projet')
                              .toLowerCase()
                              .replace(/[^a-z0-9._-]+/g, '-')
                              .replace(/^-+|-+$/g, '')}
                          </div>
                        </div>

                        {isSecOpsLead && (
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                                Propriétaire / Organisation (optionnel)
                              </label>
                              {onOpenOrgWizard && (
                                <button
                                  type="button"
                                  onClick={onOpenOrgWizard}
                                  className="text-[10px] font-semibold text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                                >
                                  Assistant Org
                                </button>
                              )}
                            </div>
                            <input
                              type="text"
                              name="secops_gh_org_target"
                              autoComplete="off"
                              data-lpignore="true"
                              data-1p-ignore="true"
                              value={githubOrg}
                              onChange={(e) => setGithubOrg(e.target.value)}
                              placeholder={
                                githubStatus?.defaultOrg
                                  ? `Défaut : ${githubStatus.defaultOrg}`
                                  : githubStatus?.githubUsername
                                    ? `Vide = compte personnel (@${githubStatus.githubUsername})`
                                    : 'Vide = compte personnel'
                              }
                              className="w-full px-3 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
                            />
                            {githubStatus?.orgs && githubStatus.orgs.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => setGithubOrg('')}
                                  className={`px-2 py-0.5 text-[10px] font-mono rounded border cursor-pointer ${
                                    !githubOrg.trim()
                                      ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                                      : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  @{githubStatus.githubUsername || 'perso'}
                                </button>
                                {githubStatus.orgs.map((o) => (
                                  <button
                                    key={o}
                                    type="button"
                                    onClick={() => setGithubOrg(o)}
                                    className={`px-2 py-0.5 text-[10px] font-mono rounded border cursor-pointer ${
                                      githubOrg.trim().toLowerCase() === o.toLowerCase()
                                        ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                                        : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {o}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            Visibilité
                          </label>
                          <button
                            type="button"
                            onClick={() => setGithubPrivate((p) => !p)}
                            className={`w-full inline-flex items-center justify-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg border cursor-pointer ${
                              githubPrivate
                                ? 'border-cyan-500/40 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {githubPrivate ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                            {githubPrivate ? 'Dépôt Privé' : 'Dépôt Public'}
                          </button>
                        </div>
                      </div>

                      {isSecOpsLead && (!githubStatus?.envTokenConfigured || useCustomAutoPat) && (
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                            Jeton GitHub (PAT avec scope <code>repo</code>)
                          </label>
                          <input
                            type="password"
                            name="gh_auto_pat_custom"
                            autoComplete="new-password"
                            data-lpignore="true"
                            data-1p-ignore="true"
                            required={!githubStatus?.envTokenConfigured || useCustomAutoPat}
                            value={autoGithubPat}
                            onChange={(e) => setAutoGithubPat(e.target.value)}
                            placeholder="github_pat_... ou ghp_... (mémoire serveur uniquement)"
                            className="w-full px-3 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
                          />
                        </div>
                      )}

                      {ghVerifyResult && (
                        <div className="space-y-1.5">
                          <div
                            className={`px-3 py-2 rounded-lg border text-[11px] font-mono ${
                              ghVerifyResult.valid && ghVerifyResult.orgAccessible !== false
                                ? 'border-emerald-300 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-200'
                                : 'border-red-300 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20 text-red-800 dark:text-red-200'
                            }`}
                          >
                            {ghVerifyResult.message}
                          </div>
                          {ghVerifyResult.capabilities && ghVerifyResult.capabilities.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                              {ghVerifyResult.capabilities.map((cap) => (
                                <span
                                  key={cap.capability}
                                  title={cap.detail}
                                  className={`px-2 py-0.5 rounded border ${
                                    cap.status === 'granted'
                                      ? 'border-emerald-300 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
                                      : cap.status === 'missing'
                                      ? 'border-red-300 dark:border-red-900 text-red-700 dark:text-red-300'
                                      : 'border-amber-300 dark:border-amber-900 text-amber-700 dark:text-amber-300'
                                  }`}
                                >
                                  {cap.label}: {cap.status === 'granted' ? 'OK' : cap.status === 'missing' ? 'MANQUANT' : 'N/C'}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                <div className="flex flex-wrap items-center gap-4 sm:gap-5 text-xs text-slate-700 dark:text-slate-300">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={depHarden}
                      onChange={(e) => setDepHarden(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-cyan-600"
                    />
                    <span>Durcissement Runtime (non-root, cap_drop ALL)</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={depBackup}
                      onChange={(e) => setDepBackup(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-cyan-600"
                    />
                    <span>Sauvegarde DB &amp; Volume auto</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={depSla}
                      onChange={(e) => setDepSla(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-cyan-600"
                    />
                    <span>Sonde SLA associée</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  {sourceMode === 'template' && (
                    <button
                      type="button"
                      disabled={deploying}
                      onClick={() => void handleStartE2ePipeline()}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 min-h-[42px] text-xs font-semibold rounded-lg border border-cyan-500/40 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-800 dark:text-cyan-300 hover:bg-cyan-100 dark:hover:bg-cyan-950/50 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>Lancer Pipeline E2E (7 étapes)</span>
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={deploying}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 min-h-[42px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <Rocket className="w-4 h-4" />
                    <span>
                      {deploying
                        ? 'Scaffolding & déploiement...'
                        : sourceMode === 'existing'
                        ? 'Déployer ce projet existant'
                        : createGithubRepo && sourceMode === 'template'
                        ? 'Créer sur GitHub & Déployer'
                        : 'Déployer la plateforme en 1 clic'}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </section>

          {lastProvisioned && (
            <section className="rounded-xl border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 p-4 sm:p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-emerald-900 dark:text-emerald-200">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Projet créé et actif : {lastProvisioned.name}</span>
                    {lastProvisioned.githubRepoUrl && (
                      <a
                        href={lastProvisioned.githubRepoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-mono font-semibold rounded-md bg-white/80 dark:bg-[#0C121D] border border-emerald-300 dark:border-emerald-800 text-cyan-700 dark:text-cyan-300 hover:underline"
                      >
                        <span>GitHub</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <p className="text-xs font-mono text-emerald-800/80 dark:text-emerald-300/80 tabular-nums">
                    {lastProvisioned.domain} · {lastProvisioned.proxyEngine.toUpperCase()} · Slot Blue :{lastProvisioned.appPort} / Green :{lastProvisioned.appPort + 100}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setLastProvisioned(null)}
                  aria-label="Fermer le récapitulatif"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Exact Project Location Breakdown */}
              <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-white/90 dark:bg-[#0C121D] p-3.5 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Emplacement exact du projet créé
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                        Dossier serveur (Workspace Git)
                      </div>
                      <div
                        className="font-mono text-xs text-slate-900 dark:text-slate-100 truncate"
                        title={lastProvisioned.absoluteWorkspacePath || lastProvisioned.workspacePath}
                      >
                        {lastProvisioned.workspacePath || `.git-sync-workspaces/${lastProvisioned.repoId}`}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          `prov-ws-${lastProvisioned.id}`,
                          lastProvisioned.absoluteWorkspacePath ||
                            lastProvisioned.workspacePath ||
                            `.git-sync-workspaces/${lastProvisioned.repoId}`
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-[11px] font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                    >
                      {copiedId === `prov-ws-${lastProvisioned.id}` ? (
                        <Check className="w-3 h-3 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>Copier</span>
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                        {lastProvisioned.remoteAppDir
                          ? `Répertoire SSH sur ${lastProvisioned.nodeName}`
                          : `Nœud cible (${lastProvisioned.nodeName})`}
                      </div>
                      <div className="font-mono text-xs text-cyan-700 dark:text-cyan-300 truncate tabular-nums">
                        {lastProvisioned.remoteAppDir ||
                          `127.0.0.1:${lastProvisioned.appPort} → conteneur :${lastProvisioned.containerPort || lastProvisioned.appPort}`}
                      </div>
                    </div>
                    {lastProvisioned.remoteAppDir && (
                      <button
                        type="button"
                        onClick={() =>
                          copyText(`prov-ssh-${lastProvisioned.id}`, lastProvisioned.remoteAppDir || '')
                        }
                        className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-[11px] font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                      >
                        {copiedId === `prov-ssh-${lastProvisioned.id}` ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>Copier</span>
                      </button>
                    )}
                  </div>
                </div>

                {lastProvisioned.scaffoldedFiles && lastProvisioned.scaffoldedFiles.length > 0 && (
                  <div className="pt-1 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      {lastProvisioned.scaffoldedFiles.length} fichier(s) généré(s) (incluant Dockerfile &amp; docker-bake.hcl) :{' '}
                    </span>
                    <span className="break-all">
                      {lastProvisioned.scaffoldedFiles.slice(0, 8).join(', ')}
                      {lastProvisioned.scaffoldedFiles.length > 8
                        ? ` (+${lastProvisioned.scaffoldedFiles.length - 8})`
                        : ''}
                    </span>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Construire l&apos;image Docker à déployer
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] font-mono">
                    <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-cyan-700 dark:text-cyan-300 break-all">
                      docker build -t {lastProvisioned.repoId}:v1.0.0 .
                    </div>
                    <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-cyan-700 dark:text-cyan-300 break-all">
                      docker compose up -d --build
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onNavigate && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        onNavigate({ tab: 'sync', syncSubView: 'files', repoId: lastProvisioned.repoId })
                      }
                      className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg bg-white dark:bg-[#0C121D] border border-emerald-300 dark:border-emerald-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 cursor-pointer"
                    >
                      <FileCode2 className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                      Explorer les fichiers
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onNavigate({ tab: 'sync', syncSubView: 'operations', repoId: lastProvisioned.repoId })
                      }
                      className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg bg-white dark:bg-[#0C121D] border border-emerald-300 dark:border-emerald-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 cursor-pointer"
                    >
                      <GitBranch className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                      Git Sync
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onNavigate({ tab: 'docker', dockerSubView: 'db', repoId: lastProvisioned.repoId })
                      }
                      className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg bg-white dark:bg-[#0C121D] border border-emerald-300 dark:border-emerald-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 cursor-pointer"
                    >
                      <Database className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                      DB &amp; Migrations
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setCicdRepoId(lastProvisioned.repoId);
                    onChangeSubView('cicd');
                  }}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg bg-white dark:bg-[#0C121D] border border-emerald-300 dark:border-emerald-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 cursor-pointer"
                >
                  <GitPullRequest className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                  Pipeline CI/CD
                </button>
                <button
                  type="button"
                  onClick={() => onChangeSubView('bluegreen')}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  Pilotage Blue/Green
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                {lastProvisioned.lastSteps.map((s) => (
                  <div
                    key={s.label}
                    className="p-3 rounded-lg border border-emerald-200 dark:border-emerald-900/50 bg-white/80 dark:bg-[#0C121D]"
                  >
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{s.label}</div>
                    <div className="text-slate-600 dark:text-slate-400 mt-1">{s.detail}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Deployed Projects Management Hub */}
          <section
            id="deployed-platforms-hub"
            className="scroll-mt-20 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  2. Projets Déployés &amp; Emplacements
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Retrouvez l&apos;emplacement exact de chaque projet et accédez en 1 clic à son code, sa synchronisation GitHub, ses conteneurs, ses migrations DB et son coffre .env.
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {filteredDeployments.length}/{deployments.length} projet{deployments.length > 1 ? 's' : ''}
              </span>
            </div>

            {deployments.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'all', label: 'Tous' },
                      { id: 'production', label: 'Production' },
                      { id: 'staging', label: 'Staging' },
                      { id: 'remote-ssh', label: 'SSH Distant' },
                      { id: 'local-docker', label: 'Docker Local' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDepFilter(f.id)}
                      className={`px-3 min-h-[36px] text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 cursor-pointer ${
                        depFilter === f.id
                          ? 'border-cyan-500/50 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={depSearch}
                    onChange={(e) => setDepSearch(e.target.value)}
                    placeholder="Rechercher nom, domaine, dossier..."
                    className="w-full pl-8 pr-3 min-h-[38px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                  />
                </div>
              </div>
            )}

            {deployments.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucun projet orchestré pour le moment. Sélectionnez une stack ci-dessus pour générer un projet complet.
              </div>
            ) : filteredDeployments.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucun projet déployé ne correspond aux filtres sélectionnés.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {filteredDeployments.map((dep) => {
                  const linkedRepo = repos.find((r) => r.repo.id === dep.repoId);
                  const effectiveGithubUrl =
                    dep.githubRepoUrl ||
                    (linkedRepo?.repo.githubOwnerRepo
                      ? `https://github.com/${linkedRepo.repo.githubOwnerRepo}`
                      : null);
                  const isLinkingThis = linkingDepId === dep.id;
                  const isExpanded = expandedDepId === dep.id;
                  const effectiveWsPath =
                    dep.workspacePath ||
                    linkedRepo?.repo.workspacePath ||
                    `.git-sync-workspaces/${dep.repoId}`;
                  const copyWsTarget =
                    dep.absoluteWorkspacePath ||
                    linkedRepo?.repo.absoluteWorkspacePath ||
                    effectiveWsPath;
                  return (
                    <div
                      key={dep.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]/80 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectRepo?.(dep.repoId)}
                              className="font-semibold text-sm text-slate-900 dark:text-slate-100 hover:text-cyan-600 dark:hover:text-cyan-400 text-left cursor-pointer"
                            >
                              {dep.name}
                            </button>
                            <span className="font-mono text-[11px] text-cyan-600 dark:text-cyan-400">
                              {dep.templateId || 'github'}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              :{dep.appPort} / :{dep.appPort + 100}
                            </span>
                          </div>
                          <div className="font-mono text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                            {dep.domain} · {dep.environment} · {dep.nodeName} · slot {dep.activeSlot.toUpperCase()}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {effectiveGithubUrl ? (
                            <a
                              href={effectiveGithubUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-xs font-mono font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] text-cyan-700 dark:text-cyan-300 hover:underline"
                            >
                              <GitBranch className="w-3 h-3" />
                              <span>GitHub</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setLinkingDepId(isLinkingThis ? null : dep.id);
                                setLinkRepoName(dep.repoId);
                                setLinkOrg('');
                                setLinkPrivate(true);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-xs font-semibold rounded-md border border-cyan-500/40 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-100 dark:hover:bg-cyan-950/50 cursor-pointer"
                            >
                              <CloudUpload className="w-3.5 h-3.5" />
                              <span>Publier sur GitHub</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTargetDep(dep)}
                            title={`Supprimer ${dep.name}`}
                            aria-label={`Supprimer ${dep.name}`}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Exact Workspace & Remote Location Row */}
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0C121D] text-[11px] font-mono">
                        <div className="flex items-center gap-2 min-w-0">
                          <FolderOpen className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                          <span className="truncate text-slate-700 dark:text-slate-300" title={copyWsTarget}>
                            {effectiveWsPath}
                          </span>
                          {dep.remoteAppDir && (
                            <span className="hidden sm:inline truncate text-cyan-600 dark:text-cyan-400">
                              → {dep.remoteAppDir}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => copyText(`dep-ws-${dep.id}`, copyWsTarget)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {copiedId === `dep-ws-${dep.id}` ? (
                              <Check className="w-3 h-3 text-emerald-500" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                            <span>Chemin</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setExpandedDepId(isExpanded ? null : dep.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <span>Détails</span>
                            {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] space-y-2 text-[11px]">
                          {dep.remoteAppDir && (
                            <div className="font-mono text-cyan-700 dark:text-cyan-300">
                              SSH distant : {dep.remoteAppDir} ({dep.executionMode})
                            </div>
                          )}
                          {dep.scaffoldedFiles && dep.scaffoldedFiles.length > 0 && (
                            <div className="font-mono text-slate-600 dark:text-slate-400 break-all">
                              <span className="font-semibold text-slate-800 dark:text-slate-200">Fichiers générés : </span>
                              {dep.scaffoldedFiles.join(', ')}
                            </div>
                          )}
                          {dep.lastSteps.length > 0 && (
                            <div className="space-y-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800">
                              {dep.lastSteps.map((st, idx) => (
                                <div key={`${dep.id}-exp-${idx}`} className="flex items-start justify-between gap-2">
                                  <span className="font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                                    {st.label} :
                                  </span>
                                  <span className="text-slate-600 dark:text-slate-400 text-right break-words">
                                    {st.detail}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {isLinkingThis && (
                        <div className="p-3 rounded-lg border border-cyan-500/30 bg-white dark:bg-[#0C121D] space-y-2.5">
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                            <span>
                              {isSecOpsLead
                                ? `Créer le dépôt GitHub et pousser ${dep.name}`
                                : `Publier ${dep.name} sur GitHub${githubStatus?.defaultOrg ? ` (${githubStatus.defaultOrg})` : ''}`}
                            </span>
                            {isSecOpsLead && githubStatus?.envTokenConfigured && (
                              <button
                                type="button"
                                onClick={() => {
                                  setUseCustomLinkPat((v) => !v);
                                  setLinkToken('');
                                }}
                                className="text-[11px] font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                              >
                                {useCustomLinkPat ? 'Utiliser jeton serveur' : 'Autre PAT'}
                              </button>
                            )}
                          </div>
                          <div className={`grid grid-cols-1 ${isSecOpsLead ? 'sm:grid-cols-2' : ''} gap-2`}>
                            <input
                              type="text"
                              name="gh_link_repo_slug"
                              autoComplete="off"
                              value={linkRepoName}
                              onChange={(e) => setLinkRepoName(e.target.value)}
                              placeholder="nom-du-depot"
                              className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                            />
                            {isSecOpsLead && (
                              <input
                                type="text"
                                name="gh_link_org"
                                autoComplete="off"
                                data-lpignore="true"
                                value={linkOrg}
                                onChange={(e) => setLinkOrg(e.target.value)}
                                placeholder={
                                  githubStatus?.defaultOrg
                                    ? `Défaut : ${githubStatus.defaultOrg}`
                                    : githubStatus?.githubUsername
                                      ? `Perso (@${githubStatus.githubUsername})`
                                      : 'Org (optionnelle)'
                                }
                                className="px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                              />
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setLinkPrivate((p) => !p)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-200 dark:border-slate-700 cursor-pointer"
                            >
                              {linkPrivate ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                              {linkPrivate ? 'Privé' : 'Public'}
                            </button>
                            {isSecOpsLead && (!githubStatus?.envTokenConfigured || useCustomLinkPat) && (
                              <input
                                type="password"
                                name="gh_link_pat"
                                autoComplete="new-password"
                                data-lpignore="true"
                                data-1p-ignore="true"
                                value={linkToken}
                                onChange={(e) => setLinkToken(e.target.value)}
                                placeholder="PAT GitHub (scope repo)"
                                className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                              />
                            )}
                            <button
                              type="button"
                              disabled={linkingBusy}
                              onClick={() => handleLinkDepToGithub(dep)}
                              className="ml-auto px-3 py-1.5 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                            >
                              {linkingBusy ? 'Publication...' : isSecOpsLead ? 'Créer & Push' : 'Publier sur GitHub'}
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800/80">
                        {onNavigate && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate({ tab: 'sync', syncSubView: 'files', repoId: dep.repoId })
                              }
                              className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              <FileCode2 className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                              Code &amp; Fichiers
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate({ tab: 'sync', syncSubView: 'operations', repoId: dep.repoId })
                              }
                              className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              <GitBranch className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                              Git Sync
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate({
                                  tab: 'docker',
                                  dockerSubView: 'containers',
                                  repoId: dep.repoId,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              <Container className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                              Docker
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate({ tab: 'docker', dockerSubView: 'db', repoId: dep.repoId })
                              }
                              className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              <Database className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                              DB Studio
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setCicdRepoId(dep.repoId);
                            onSelectRepo?.(dep.repoId);
                            onChangeSubView('cicd');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <GitPullRequest className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                          CI/CD
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setVaultRepoId(dep.repoId);
                            onSelectRepo?.(dep.repoId);
                            onChangeSubView('vault');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 min-h-[34px] text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                        >
                          <Lock className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                          Coffre .env
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : effectiveSubView === 'secops' ? (
        <PipelineAndSecopsPanel
          userRole={userRole}
          repos={repos}
          onRefreshRepos={async () => {
            await Promise.all([loadCoreData(), onRefreshRepos()]);
          }}
          onNotify={onNotify}
        />
      ) : effectiveSubView === 'cicd' ? (
        <div className="space-y-6">
          {/* GitHub Actions CI/CD Workflow Generator & Real Runs */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Pipelines CI/CD Automatisés (.github/workflows/ci-cd.yml)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Génère le pipeline adapté à la stack (lint, tests unitaires, Docker Buildx, preview PR &amp; déploiement SSH) et suit les exécutions GitHub Actions en direct.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={cicdRepoId}
                  onChange={(e) => setCicdRepoId(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                >
                  {repos.length === 0 ? (
                    <option value="">Aucun dépôt</option>
                  ) : (
                    repos.map((r) => (
                      <option key={r.repo.id} value={r.repo.id}>
                        {r.repo.name}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => void loadCicdData()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Actualiser
                </button>
              </div>
            </div>

            {workflowState && (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
                <div className="md:col-span-3 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                    Stack détectée
                  </div>
                  <div className="text-xs font-mono font-bold text-cyan-600 dark:text-cyan-400">
                    {workflowState.detectedTemplate} · :{workflowState.detectedPort} ({workflowState.detectedHealthPath})
                  </div>
                </div>
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Domaine Production / Base Preview
                  </label>
                  <input
                    type="text"
                    value={wfDomain}
                    onChange={(e) => setWfDomain(e.target.value)}
                    placeholder="portail.alger.dz"
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    Branche cible
                  </label>
                  <input
                    type="text"
                    value={wfBranch}
                    onChange={(e) => setWfBranch(e.target.value)}
                    placeholder="main"
                    className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                  />
                </div>
                <div className="md:col-span-4 flex flex-wrap items-end justify-end gap-2">
                  <button
                    type="button"
                    disabled={wfGenerating || !cicdRepoId}
                    onClick={() => void handleGenerateWorkflow(false)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    Générer YAML
                  </button>
                  <button
                    type="button"
                    disabled={wfGenerating || !cicdRepoId}
                    onClick={() => void handleGenerateWorkflow(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                  >
                    <CloudUpload className="w-3.5 h-3.5" />
                    {wfGenerating ? 'Génération...' : 'Générer & Pousser'}
                  </button>
                  {githubRunsData?.githubConnected && (
                    <button
                      type="button"
                      disabled={wfDispatching}
                      onClick={() => void handleDispatchWorkflow()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {wfDispatching ? 'Envoi...' : 'Lancer CI'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {workflowState?.yaml ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 overflow-hidden">
                <div className="px-4 py-2 border-b border-slate-800 flex items-center justify-between text-xs font-mono">
                  <span className="text-cyan-400">{workflowState.filePath}</span>
                  <button
                    type="button"
                    onClick={() => copyText('cicd-yaml', workflowState.yaml)}
                    className="inline-flex items-center gap-1 text-slate-300 hover:text-white cursor-pointer"
                  >
                    {copiedId === 'cicd-yaml' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedId === 'cicd-yaml' ? 'Copié' : 'Copier YAML'}
                  </button>
                </div>
                <pre className="p-4 text-[11px] font-mono leading-relaxed max-h-64 overflow-auto">
                  {workflowState.yaml}
                </pre>
              </div>
            ) : (
              <div className="p-5 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucun fichier <span className="font-mono">.github/workflows/ci-cd.yml</span> détecté dans ce dépôt. Cliquez sur « Générer &amp; Pousser » pour créer le pipeline adapté.
              </div>
            )}

            {/* Real GitHub Actions Runs */}
            <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800/80">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-800 dark:text-slate-200">
                  Exécutions GitHub Actions en direct
                  {githubRunsData?.ownerRepo ? ` (${githubRunsData.ownerRepo})` : ''}
                </span>
                {githubRunsData?.error && (
                  <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400">
                    {githubRunsData.error}
                  </span>
                )}
              </div>

              {githubRunsData && githubRunsData.runs.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3 font-semibold">Workflow</th>
                        <th className="py-2 px-2 font-semibold">Branche / Commit</th>
                        <th className="py-2 px-2 font-semibold">Événement</th>
                        <th className="py-2 px-2 font-semibold">Statut</th>
                        <th className="py-2 px-2 font-semibold">Date</th>
                        <th className="py-2 pl-2 text-right font-semibold">Lien</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono text-[11px]">
                      {githubRunsData.runs.map((run) => {
                        const ok = run.conclusion === 'success';
                        const fail = run.conclusion === 'failure' || run.conclusion === 'cancelled';
                        return (
                          <tr key={run.id}>
                            <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-slate-100">
                              {run.name}
                            </td>
                            <td className="py-2 px-2 text-slate-600 dark:text-slate-300">
                              {run.headBranch} · {run.headSha}
                            </td>
                            <td className="py-2 px-2 text-slate-500 dark:text-slate-400">{run.event}</td>
                            <td className="py-2 px-2">
                              <span
                                className={
                                  ok
                                    ? 'text-emerald-600 dark:text-emerald-400 font-bold'
                                    : fail
                                    ? 'text-red-600 dark:text-red-400 font-bold'
                                    : 'text-amber-600 dark:text-amber-400 font-bold'
                                }
                              >
                                {run.conclusion || run.status}
                              </span>
                            </td>
                            <td className="py-2 px-2 text-slate-500 dark:text-slate-400 tabular-nums">
                              {new Date(run.createdAt).toLocaleString('fr-FR')}
                            </td>
                            <td className="py-2 pl-2 text-right">
                              <a
                                href={run.htmlUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-cyan-600 dark:text-cyan-400 hover:underline"
                              >
                                Voir <ExternalLink className="w-3 h-3" />
                              </a>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {githubRunsData?.githubConnected
                    ? 'Aucune exécution récente remontée par l’API GitHub Actions.'
                    : 'Liez ce dépôt à GitHub pour consulter l’historique en direct des workflows Actions.'}
                </div>
              )}
            </div>
          </section>

          {/* Isolated PR Preview Environments */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Environnements de Prévisualisation par Pull Request (PR Previews)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Chaque PR déploie un conteneur isolé (<span className="font-mono">pr-&lt;N&gt;.domaine</span>), une route Nginx/Traefik dédiée, des secrets staging et se détruit automatiquement à la fermeture via Webhook GitHub (<span className="font-mono">POST /api/webhook/github</span>).
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {previews.length} preview{previews.length > 1 ? 's' : ''} active{previews.length > 1 ? 's' : ''}
              </span>
            </div>

            <form
              onSubmit={handleDeployPreview}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]"
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Numéro PR
                </label>
                <input
                  type="number"
                  min={1}
                  max={999999}
                  required
                  value={prevPrNumber}
                  onChange={(e) => setPrevPrNumber(Number(e.target.value))}
                  className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Branche PR
                </label>
                <input
                  type="text"
                  required
                  value={prevBranch}
                  onChange={(e) => setPrevBranch(e.target.value)}
                  placeholder="feat/auth-jwt"
                  className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Domaine de base
                </label>
                <input
                  type="text"
                  value={prevDomainBase}
                  onChange={(e) => setPrevDomainBase(e.target.value)}
                  placeholder="portail.alger.dz"
                  className="w-full px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Serveur cible
                </label>
                <select
                  value={prevNodeId}
                  onChange={(e) => setPrevNodeId(e.target.value)}
                  className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                >
                  {nodes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Reverse Proxy
                </label>
                <select
                  value={prevProxyEngine}
                  onChange={(e) => setPrevProxyEngine(e.target.value as 'nginx' | 'traefik')}
                  className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                >
                  <option value="nginx">Nginx</option>
                  <option value="traefik">Traefik</option>
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={deployingPreview || !cicdRepoId}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  <GitPullRequest className="w-3.5 h-3.5" />
                  {deployingPreview ? 'Déploiement...' : 'Déployer Preview'}
                </button>
              </div>
            </form>

            {previews.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucun environnement de prévisualisation actif. Lancez-en un manuellement ci-dessus ou configurez le webhook GitHub événement <span className="font-mono">pull_request</span>.
              </div>
            ) : (
              <div className="space-y-3">
                {previews.map((pv) => (
                  <div
                    key={pv.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#06090F]/80 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-mono text-xs font-bold text-cyan-600 dark:text-cyan-400">
                            PR #{pv.prNumber}
                          </span>
                          <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                            {pv.previewDomain}
                          </span>
                          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            ({pv.repoName} · {pv.branch})
                          </span>
                          <span
                            className={`text-xs font-mono font-bold ${
                              pv.status === 'healthy'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : pv.status === 'failed' || pv.status === 'degraded'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-sky-600 dark:text-sky-400'
                            }`}
                          >
                            {pv.status}
                            {pv.healthHttpStatus ? ` (HTTP ${pv.healthHttpStatus})` : ''}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>Nœud : {pv.nodeName}</span>
                          <span>·</span>
                          <span>Mode : {pv.executionMode}</span>
                          <span>·</span>
                          <span>Port : 127.0.0.1:{pv.previewPort}</span>
                          <span>·</span>
                          <span>Proxy : {pv.proxyEngine.toUpperCase()}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={probingPreviewId === pv.id}
                          onClick={() => void handleProbePreview(pv.id)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-cyan-500/40 text-cyan-700 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-950/30 disabled:opacity-50 cursor-pointer"
                        >
                          <Globe className="w-3.5 h-3.5" />
                          {probingPreviewId === pv.id ? 'Sonde...' : 'Tester /health'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedPreviewLogsId((prev) => (prev === pv.id ? null : pv.id))
                          }
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <Terminal className="w-3.5 h-3.5" />
                          Journaux
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDestroyPreview(pv.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Détruire
                        </button>
                      </div>
                    </div>

                    {expandedPreviewLogsId === pv.id && pv.logs.length > 0 && (
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] font-mono text-[11px] text-slate-600 dark:text-slate-300 space-y-1">
                        {pv.logs.map((line, i) => (
                          <div key={`${pv.id}-log-${i}`}>{line}</div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : effectiveSubView === 'bluegreen' ? (
        <div className="space-y-6">
          {/* Blue / Green Zero-Downtime Deployments */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Déploiements Zero-Downtime (Blue / Green avec Healthcheck)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Sauvegarde pré-déploiement, build parallèle v2, vérification /health et bascule proxy sans coupure (rollback instantané si échec).
                </p>
              </div>
              <button
                type="button"
                onClick={() => onChangeSubView('catalog')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Nouvelle plateforme
              </button>
            </div>

            {deployments.length === 0 ? (
              <div className="p-8 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                Aucune plateforme orchestrée pour le moment. Créez-en une depuis l&apos;onglet Déploiement 1-Clic.
              </div>
            ) : (
              <div className="space-y-4">
                {deployments.map((dep) => {
                  const busy = busyDeployId === dep.id;
                  const canRollback = Boolean(dep.greenVersion && dep.blueVersion);
                  return (
                    <div
                      key={dep.id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]/80 p-4 space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                              {dep.name}
                            </span>
                            <span className="font-mono text-xs text-cyan-600 dark:text-cyan-400">
                              {dep.domain}
                            </span>
                            <span
                              className={`text-xs font-mono font-bold ${
                                dep.activeSlot === 'blue'
                                  ? 'text-sky-600 dark:text-sky-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              SLOT {dep.activeSlot.toUpperCase()} ACTIF
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>Nœud: {dep.nodeName}</span>
                            {dep.executionMode && (
                              <>
                                <span>·</span>
                                <span className="text-cyan-600 dark:text-cyan-400 font-semibold">
                                  {dep.executionMode === 'remote-ssh'
                                    ? 'SSH Distant'
                                    : dep.executionMode === 'local-docker'
                                    ? 'Docker Local'
                                    : 'Workspace Prêt'}
                                </span>
                              </>
                            )}
                            <span>·</span>
                            <span>{dep.remoteAppDir || dep.workspacePath || `.git-sync-workspaces/${dep.repoId}`}</span>
                            <span>·</span>
                            <span>Proxy: {dep.proxyEngine.toUpperCase()} :{dep.appPort} / :{dep.appPort + 100}</span>
                            <span>·</span>
                            <span>Quotas: {dep.cpuLimit} vCPU / {dep.memoryLimitMb} Mo</span>
                            <span>·</span>
                            <span>{dep.environment}</span>
                            {dep.targetArchitectures && dep.targetArchitectures.length > 0 && (
                              <>
                                <span>·</span>
                                <span>
                                  {dep.targetArchitectures.map((a) => a.replace('linux/', '')).join('+')}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleBlueGreen(dep.id, false)}
                            className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                            {busy ? 'Bascule...' : 'Déployer v2 (Zero-Downtime)'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleBlueGreen(dep.id, true)}
                            title="Simule une panne /health 503 sur le slot candidat pour vérifier l'annulation automatique"
                            className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800/70 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50 cursor-pointer"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Tester Rollback Auto
                          </button>
                          {canRollback && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRollback(dep.id)}
                              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Basculer slot précédent
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setDeleteTargetDep(dep)}
                            title={`Supprimer ${dep.name}`}
                            aria-label={`Supprimer ${dep.name}`}
                            className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Blue vs Green Slot Comparison */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs font-mono">
                        <div
                          className={`p-3 rounded-lg border ${
                            dep.activeSlot === 'blue'
                              ? 'border-sky-500/60 bg-sky-50/70 dark:bg-sky-950/20'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-sky-700 dark:text-sky-400">
                              SLOT BLUE (:{dep.appPort})
                            </span>
                            <span className="tabular-nums font-semibold">{dep.blueVersion}</span>
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            {dep.activeSlot === 'blue' ? 'Reçoit 100% du trafic proxy' : 'En veille prête au rollback'}
                          </div>
                        </div>
                        <div
                          className={`p-3 rounded-lg border ${
                            dep.activeSlot === 'green'
                              ? 'border-emerald-500/60 bg-emerald-50/70 dark:bg-emerald-950/20'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-emerald-700 dark:text-emerald-400">
                              SLOT GREEN (:{dep.appPort + 100})
                            </span>
                            <span className="tabular-nums font-semibold">
                              {dep.greenVersion || 'Non déployé'}
                            </span>
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            {dep.activeSlot === 'green'
                              ? 'Reçoit 100% du trafic proxy'
                              : dep.greenVersion
                              ? 'En veille prête au rollback'
                              : 'Sera utilisé lors du prochain déploiement v2'}
                          </div>
                        </div>
                      </div>

                      {dep.lastSteps.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
                          {dep.lastSteps.map((st, idx) => (
                            <div
                              key={`${dep.id}-st-${idx}`}
                              className={`p-2.5 rounded-lg border ${
                                st.status === 'error'
                                  ? 'border-red-300 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20'
                                  : st.status === 'rolled-back' || st.status === 'warning'
                                  ? 'border-amber-300 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/20'
                                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D]'
                              }`}
                            >
                              <div className="font-semibold text-slate-800 dark:text-slate-200">
                                {st.label}
                              </div>
                              <div className="text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                                {st.detail}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Runtime Container Hardening */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Durcissement Automatique des Conteneurs (Runtime Hardening)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Applique utilisateur non-root, no-new-privileges:true, cap_drop: ALL, réseau DB interne et socket Docker lecture seule en 1 clic.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadCoreData()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Réanalyser
              </button>
            </div>

            {hardeningItems.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucun fichier docker-compose.yml détecté dans les dépôts actifs.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 pr-3 font-semibold">Manifeste Compose</th>
                      <th className="py-2.5 px-2 font-semibold">Score</th>
                      <th className="py-2.5 px-2 font-semibold">Non-Root</th>
                      <th className="py-2.5 px-2 font-semibold">No-New-Privs</th>
                      <th className="py-2.5 px-2 font-semibold">cap_drop ALL</th>
                      <th className="py-2.5 px-2 font-semibold">Réseau DB</th>
                      <th className="py-2.5 px-2 font-semibold">Quotas</th>
                      <th className="py-2.5 px-2 font-semibold">Socket :ro</th>
                      <th className="py-2.5 pl-3 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                    {hardeningItems.map((item) => {
                      const renderMark = (ok: boolean) =>
                        ok ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold">OK</span>
                        ) : (
                          <span className="text-amber-600 dark:text-amber-400 font-semibold">Manquant</span>
                        );
                      return (
                        <tr key={item.repoId}>
                          <td className="py-3 pr-3 font-mono font-medium text-slate-900 dark:text-slate-100">
                            {item.composeFile}
                          </td>
                          <td className="py-3 px-2 font-mono tabular-nums font-bold">
                            <span
                              className={
                                item.score === 100
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : item.score >= 60
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-red-600 dark:text-red-400'
                              }
                            >
                              {item.score}%
                            </span>
                          </td>
                          <td className="py-3 px-2">{renderMark(item.controls.nonRootUser)}</td>
                          <td className="py-3 px-2">{renderMark(item.controls.noNewPrivileges)}</td>
                          <td className="py-3 px-2">{renderMark(item.controls.capDropAll)}</td>
                          <td className="py-3 px-2">{renderMark(item.controls.internalDbNetwork)}</td>
                          <td className="py-3 px-2">{renderMark(item.controls.resourceLimits)}</td>
                          <td className="py-3 px-2">{renderMark(item.controls.safeDockerSocket)}</td>
                          <td className="py-3 pl-3 text-right">
                            {item.score < 100 ? (
                              <button
                                type="button"
                                disabled={busyHardeningRepo === item.repoId}
                                onClick={() => handleApplyHardening(item.repoId)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                {busyHardeningRepo === item.repoId ? 'Application...' : 'Durcir en 1 clic'}
                              </button>
                            ) : (
                              <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                                Conforme 6/6
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : effectiveSubView === 'vault' ? (
        <div className="space-y-6">
          {/* Encrypted .env Vault */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Coffre de variables .env chiffré (AES-256-GCM)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Les secrets restent isolés hors Git et sont injectés uniquement au démarrage du conteneur.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={vaultRepoId}
                  onChange={(e) => setVaultRepoId(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                >
                  {repos.map((r) => (
                    <option key={r.repo.id} value={r.repo.id}>
                      {r.repo.name}
                    </option>
                  ))}
                </select>
                <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800">
                  {(['production', 'staging'] as const).map((env) => (
                    <button
                      key={env}
                      type="button"
                      onClick={() => setVaultEnv(env)}
                      className={`px-3 py-1 text-xs font-semibold rounded-md capitalize cursor-pointer ${
                        vaultEnv === env
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {env}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={!vaultRepoId}
                  onClick={handleMaterializeEnv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-cyan-500/40 text-cyan-700 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-950/30 cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Générer .env runtime
                </button>
              </div>
            </div>

            <form onSubmit={handleAddEnvVar} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <input
                type="text"
                required
                placeholder="NOM_VARIABLE (ex: JWT_SECRET)"
                value={newEnvKey}
                onChange={(e) => setNewEnvKey(e.target.value.toUpperCase())}
                className="sm:col-span-4 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
              <input
                type="password"
                required
                placeholder="Valeur secrète (chiffrée AES-256-GCM)"
                value={newEnvVal}
                onChange={(e) => setNewEnvVal(e.target.value)}
                className="sm:col-span-6 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
              <button
                type="submit"
                disabled={savingEnv || !vaultRepoId}
                className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Sceller
              </button>
            </form>

            {vaultEntries.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 rounded-lg border border-dashed border-slate-200 dark:border-slate-800">
                Aucune variable dans le coffre {vaultEnv} pour ce projet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-4 font-semibold">Clé</th>
                      <th className="py-2 px-4 font-semibold">Valeur (masquée par défaut)</th>
                      <th className="py-2 px-4 font-semibold">Dernière MàJ</th>
                      <th className="py-2 pl-4 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono">
                    {vaultEntries.map((entry) => {
                      const revealed = revealedValues[entry.key];
                      return (
                        <tr key={entry.key}>
                          <td className="py-2.5 pr-4 font-semibold text-slate-900 dark:text-slate-100">
                            {entry.key}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 break-all">
                            {revealed !== undefined ? revealed : entry.maskedValue}
                          </td>
                          <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400 tabular-nums">
                            {new Date(entry.updatedAt).toLocaleString('fr-FR')}
                          </td>
                          <td className="py-2.5 pl-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => handleToggleReveal(entry.key)}
                              title={revealed !== undefined ? 'Masquer' : 'Déchiffrer et afficher'}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 mr-1.5 cursor-pointer"
                            >
                              {revealed !== undefined ? (
                                <>
                                  <EyeOff className="w-3 h-3" /> Masquer
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3 h-3" /> Révéler
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteEnv(entry.key)}
                              aria-label="Supprimer variable"
                              className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Pre-Push Secret Leak Scanner */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Détection de fuite de secrets avant git push
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Contrôle automatique exécuté avant chaque Push / Sync bidirectionnelle (fichiers .env non ignorés, clés PEM, jetons GitHub/AWS/API).
                </p>
              </div>
              <button
                type="button"
                disabled={scanningLeaks || !vaultRepoId}
                onClick={handleScanLeaks}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
              >
                <ScanSearch className="w-4 h-4" />
                {scanningLeaks ? 'Analyse en cours...' : 'Scanner les fuites maintenant'}
              </button>
            </div>

            {scanResult && (
              <div
                className={`p-4 rounded-xl border ${
                  scanResult.clean
                    ? 'border-emerald-300 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20'
                    : 'border-red-300 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold">
                  {scanResult.clean ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-emerald-800 dark:text-emerald-200">
                        Dépôt sain : aucune fuite de secret ou clé privée détectée ({new Date(scanResult.scannedAt).toLocaleTimeString('fr-FR')}).
                      </span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400" />
                      <span className="text-red-800 dark:text-red-200">
                        {scanResult.findings.length} anomalie(s) détectée(s) — le push Git bloquera automatiquement les secrets critiques.
                      </span>
                    </>
                  )}
                </div>

                {scanResult.findings.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {scanResult.findings.map((f, idx) => (
                      <div
                        key={`${f.file}-${f.line}-${idx}`}
                        className="p-2.5 rounded-lg bg-white dark:bg-[#0C121D] border border-red-200 dark:border-red-900/40 text-xs font-mono"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-red-700 dark:text-red-300">
                            {f.file}:{f.line} — {f.rule}
                          </span>
                          <span className="uppercase text-[10px] font-bold text-red-600 dark:text-red-400">
                            {f.severity}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 truncate">
                          {f.snippet}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      ) : effectiveSubView === 'guide' ? (
        <BackendGuideView
          repos={repos}
          activeRepoId={activeRepoId}
          onNavigate={(target) => {
            if (onNavigate) {
              onNavigate(target);
            } else if (target.deploySubView) {
              onChangeSubView(target.deploySubView);
            }
          }}
          onNotify={onNotify}
        />
      ) : (
        <div className="space-y-6">
          {/* Multi-Server Linux Nodes (SSH Ed25519) */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-6 space-y-5">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Gestion Multi-Serveurs Linux (Nœuds distants SSH Ed25519 / WireGuard)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Enregistrez plusieurs machines pour choisir la cible de déploiement. Une clé Ed25519 dédiée (stockée chiffrée) est générée par nœud.
              </p>
            </div>

            <form
              onSubmit={handleAddNode}
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]"
            >
              <input
                type="text"
                required
                placeholder="Nom (ex: Edge-Alger-02)"
                value={nodeName}
                onChange={(e) => setNodeName(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
              />
              <select
                value={nodeRole}
                onChange={(e) => setNodeRole(e.target.value as NodeRole)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
              >
                <option value="web-edge">Web / Reverse Proxy</option>
                <option value="database">Base de données</option>
                <option value="staging">Pré-production</option>
                <option value="backup">Stockage / Backup</option>
              </select>
              <input
                type="text"
                required
                placeholder="IP / Hôte (ex: 192.168.117.144)"
                value={nodeHost}
                onChange={(e) => setNodeHost(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
              />
              <input
                type="text"
                placeholder="IP WireGuard (opt.)"
                value={nodeWgIp}
                onChange={(e) => setNodeWgIp(e.target.value)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={nodeSshUser}
                  onChange={(e) => setNodeSshUser(e.target.value)}
                  placeholder="User"
                  className="flex-1 min-w-0 px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
                />
                <input
                  type="number"
                  value={nodeSshPort}
                  onChange={(e) => setNodeSshPort(Number(e.target.value))}
                  className="w-16 px-2 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono tabular-nums"
                />
              </div>
              <button
                type="submit"
                disabled={addingNode}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {addingNode ? 'Ajout...' : 'Ajouter nœud'}
              </button>
            </form>

            <div className="space-y-3">
              {nodes.map((node) => {
                const diag = nodeDiagnostics[node.id];
                const caps = node.capabilities;
                return (
                  <div
                    key={node.id}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#06090F]/70 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                            {node.name}
                          </span>
                          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                            {node.sshUser}@{node.wireguardIp || node.host}:{node.sshPort}
                          </span>
                          <span
                            className={`text-xs font-mono font-bold ${
                              node.status === 'online'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : node.status === 'offline'
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {node.status === 'online'
                              ? `En ligne (${node.lastLatencyMs} ms)`
                              : node.status === 'offline'
                              ? 'Injoignable'
                              : 'Non testé'}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          Rôle: {node.role}
                          {node.publicKeyFingerprint ? ` · Clé Ed25519 ${node.publicKeyFingerprint}` : ''}
                          {node.knownHostFingerprint ? ` · Hôte TOFU ${node.knownHostFingerprint}` : ''}
                          {node.lastBanner ? ` · ${node.lastBanner}` : ''}
                        </div>
                        {caps && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] font-mono">
                            <span className={caps.sshAuthOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                              SSH Auth: {caps.sshAuthOk ? 'OK' : 'En attente'}
                            </span>
                            <span className={caps.dockerAvailable ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                              Docker: {caps.dockerAvailable ? 'Oui' : 'Non'}
                            </span>
                            <span className={caps.composeAvailable ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                              Compose: {caps.composeAvailable ? 'Oui' : 'Non'}
                            </span>
                            <span className={caps.nginxAvailable ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                              Nginx: {caps.nginxAvailable ? 'Oui' : 'Non'}
                            </span>
                            <span className={caps.traefikAvailable ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}>
                              Traefik: {caps.traefikAvailable ? 'Oui' : 'Non'}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {node.publicKeyText && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedKeyNodeId((prev) => (prev === node.id ? null : node.id))
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              Clé OpenSSH Ed25519
                            </button>
                            <button
                              type="button"
                              disabled={regeneratingNodeId === node.id}
                              onClick={() => void handleRegenerateNodeKey(node.id)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              {regeneratingNodeId === node.id ? 'Rotation...' : 'Régénérer'}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          disabled={testingNodeId === node.id}
                          onClick={() => handleTestNode(node.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-cyan-500/40 text-cyan-700 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-950/30 disabled:opacity-50 cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${testingNodeId === node.id ? 'animate-spin' : ''}`}
                          />
                          Tester SSH
                        </button>
                        {node.id !== 'node-local-primary' && (
                          <button
                            type="button"
                            onClick={() => handleDeleteNode(node.id)}
                            aria-label="Supprimer nœud"
                            className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Remote SSH Diagnostic Toolbar */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/80 dark:border-slate-800/80 text-[11px]">
                      <span className="font-semibold text-slate-500 dark:text-slate-400 mr-1">
                        Diagnostic {node.authMethod === 'local-host' ? 'local' : 'SSH'} :
                      </span>
                      {(
                        [
                          ['system-info', 'Système & RAM'],
                          ['docker-ps', 'docker ps'],
                          ['nginx-test', 'nginx -t'],
                          ['disk-space', 'Disque (df -h)'],
                          ['listening-ports', 'Ports (ss)'],
                        ] as ReadonlyArray<[NodeDiagnosticCommand, string]>
                      ).map(([cmdKey, label]) => {
                        const isRunning = diagBusyKey === `${node.id}:${cmdKey}`;
                        return (
                          <button
                            key={cmdKey}
                            type="button"
                            disabled={diagBusyKey !== null}
                            onClick={() => void handleExecNodeDiagnostic(node.id, cmdKey)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono disabled:opacity-50 cursor-pointer"
                          >
                            <Terminal className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                            {isRunning ? '...' : label}
                          </button>
                        );
                      })}
                    </div>

                    {diag && (
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 font-mono text-[11px] space-y-1.5">
                        <div className="flex items-center justify-between text-slate-400">
                          <span>$ {diag.commandLabel}</span>
                          <span
                            className={
                              diag.exitCode === 0 ? 'text-emerald-400' : 'text-amber-400'
                            }
                          >
                            exit {diag.exitCode} · {diag.durationMs} ms
                          </span>
                        </div>
                        {diag.stdout && (
                          <pre className="whitespace-pre-wrap break-all text-slate-200 max-h-44 overflow-auto">
                            {diag.stdout}
                          </pre>
                        )}
                        {diag.stderr && (
                          <pre className="whitespace-pre-wrap break-all text-amber-300 max-h-32 overflow-auto">
                            {diag.stderr}
                          </pre>
                        )}
                      </div>
                    )}

                    {expandedKeyNodeId === node.id && node.publicKeyText && (
                      <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] space-y-2">
                        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                          <span>
                            Clé publique OpenSSH Ed25519 (à coller dans <span className="font-mono">~/.ssh/authorized_keys</span> sur {node.host})
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(node.id, node.publicKeyText || '')}
                            className="inline-flex items-center gap-1 text-cyan-600 dark:text-cyan-400 cursor-pointer"
                          >
                            {copiedId === node.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                            {copiedId === node.id ? 'Copié' : 'Copier'}
                          </button>
                        </div>
                        <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-400 overflow-x-auto whitespace-pre-wrap break-all">
                          {node.publicKeyText}
                        </pre>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Sovereign MinIO S3 Backup Externalization */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Stockage Souverain MinIO (S3 compatible — Signature AWS SigV4)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Externalisez automatiquement les archives .sql.gz et .tar.gz vers votre serveur MinIO interne de la Wilaya.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={testingMinio}
                  onClick={handleTestMinio}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <HardDrive className="w-3.5 h-3.5" />
                  {testingMinio ? 'Test...' : 'Tester connexion S3'}
                </button>
                <button
                  type="button"
                  disabled={syncingMinio}
                  onClick={handleSyncMinio}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  <CloudUpload className="w-3.5 h-3.5" />
                  {syncingMinio ? 'Transfert...' : 'Synchroniser sauvegardes vers MinIO'}
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveMinio} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="lg:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Endpoint MinIO (LAN / WireGuard / HTTPS)
                </label>
                <input
                  type="url"
                  required
                  value={minioEndpoint}
                  onChange={(e) => setMinioEndpoint(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Bucket S3
                </label>
                <input
                  type="text"
                  required
                  value={minioBucket}
                  onChange={(e) => setMinioBucket(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Access Key
                </label>
                <input
                  type="text"
                  required
                  value={minioAccess}
                  onChange={(e) => setMinioAccess(e.target.value)}
                  placeholder="minioadmin"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Secret Key {minioConfig?.hasSecretKey ? '(chiffrée)' : ''}
                </label>
                <input
                  type="password"
                  value={minioSecret}
                  onChange={(e) => setMinioSecret(e.target.value)}
                  placeholder={minioConfig?.hasSecretKey ? '•••••••• (inchangée)' : 'Secret MinIO'}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                />
              </div>
              <div className="lg:col-span-5 flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-4 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={minioAutoSync}
                      onChange={(e) => setMinioAutoSync(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-cyan-600"
                    />
                    <span>Externaliser automatiquement après chaque dump DB</span>
                  </label>
                  {minioConfig?.lastTestMessage && (
                    <span
                      className={`font-mono ${
                        minioConfig.lastTestOk
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {minioConfig.lastTestMessage}
                    </span>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={savingMinio}
                  className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {savingMinio ? 'Enregistrement...' : 'Enregistrer configuration MinIO'}
                </button>
              </div>
            </form>

            {minioLogs.length > 0 && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-2">
                <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Journal des transferts S3 ({minioLogs.length})
                </div>
                <div className="max-h-52 overflow-y-auto space-y-1.5 font-mono text-[11px]">
                  {minioLogs.map((l) => (
                    <div
                      key={l.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-[#06090F] border border-slate-200/80 dark:border-slate-800/80"
                    >
                      <span
                        className={
                          l.status === 'success'
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'text-red-600 dark:text-red-400 font-semibold'
                        }
                      >
                        {l.status === 'success' ? 'OK' : 'ERREUR'} · {l.fileName} ({formatBytes(l.sizeBytes)})
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 truncate max-w-md">
                        {l.message}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      <DeleteProjectModal
        target={
          deleteTargetDep
            ? {
                mode: 'deployment',
                deployment: deleteTargetDep,
                linkedRepo: repos.find((r) => r.repo.id === deleteTargetDep.repoId) || null,
              }
            : null
        }
        githubStatus={githubStatus}
        onClose={() => setDeleteTargetDep(null)}
        onDeleted={async (_res, deletedRepoId) => {
          if (
            lastProvisioned &&
            (lastProvisioned.id === deleteTargetDep?.id || lastProvisioned.repoId === deletedRepoId)
          ) {
            setLastProvisioned(null);
          }
          setDeleteTargetDep(null);
          await Promise.all([loadCoreData(), onRefreshRepos()]);
        }}
        onNotify={onNotify}
      />
    </div>
  );
}
