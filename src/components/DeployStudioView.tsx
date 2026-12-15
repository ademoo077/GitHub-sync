import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  BookOpen,
  Check,
  CheckCircle2,
  CloudUpload,
  Copy,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  ScanSearch,
  Server,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type {
  DeployTemplateInfo,
  MinioConfigView,
  MinioSyncLog,
  NodeRole,
  OperatorRole,
  PlatformDeploymentRecord,
  RepoStatusDetail,
  RuntimeHardeningReportItem,
  SecretScanResult,
  ServerNode,
  StackTemplateId,
  VaultEntryView,
  VaultEnvironment,
} from '../types';

import { BackendGuideView, type GuideNavigateTarget } from './BackendGuideView';

export type DeploySubView = 'catalog' | 'bluegreen' | 'vault' | 'nodes' | 'guide';

interface DeployStudioViewProps {
  userRole: OperatorRole;
  repos: RepoStatusDetail[];
  activeRepoId: string;
  subView: DeploySubView;
  onChangeSubView: (v: DeploySubView) => void;
  onNavigate?: (target: GuideNavigateTarget) => void;
  onRefreshRepos: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function DeployStudioView({
  userRole,
  repos,
  activeRepoId,
  subView,
  onChangeSubView,
  onNavigate,
  onRefreshRepos,
  onNotify,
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
  const [sourceMode, setSourceMode] = useState<'template' | 'github'>('template');
  const [selectedTemplate, setSelectedTemplate] = useState<StackTemplateId>('nestjs-node');
  const [githubUrl, setGithubUrl] = useState('');
  const [githubBranch, setGithubBranch] = useState('main');
  const [githubToken, setGithubToken] = useState('');
  const [depName, setDepName] = useState('');
  const [depDomain, setDepDomain] = useState('');
  const [depEnv, setDepEnv] = useState<VaultEnvironment>('production');
  const [depNodeId, setDepNodeId] = useState('node-local-primary');
  const [depProxy, setDepProxy] = useState<'nginx' | 'traefik'>('nginx');
  const [depCpu, setDepCpu] = useState('1.0');
  const [depMemMb, setDepMemMb] = useState(1024);
  const [depHarden, setDepHarden] = useState(true);
  const [depBackup, setDepBackup] = useState(true);
  const [depSla, setDepSla] = useState(true);
  const [depHealthUrl, setDepHealthUrl] = useState('');
  const [deploying, setDeploying] = useState(false);
  const [lastProvisioned, setLastProvisioned] = useState<PlatformDeploymentRecord | null>(null);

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
  const [expandedKeyNodeId, setExpandedKeyNodeId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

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
      const [tplRes, depRes, hardRes, nodeRes, s3Res] = await Promise.all([
        api.listDeployTemplates(),
        api.listDeployments(),
        api.inspectRuntimeHardening(),
        api.listServerNodes(),
        isSecOpsLead ? api.getMinioOverview() : Promise.resolve(null),
      ]);
      setTemplates(tplRes.templates);
      setDeployments(depRes.deployments);
      setHardeningItems(hardRes.items);
      setNodes(nodeRes.nodes);
      if (nodeRes.nodes.length > 0) {
        setDepNodeId((prev) =>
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
    if (!isSecOpsLead && subView === 'nodes') {
      onChangeSubView('catalog');
    }
  }, [isSecOpsLead, onChangeSubView, subView]);

  useEffect(() => {
    if (!vaultRepoId && repos.length > 0) {
      setVaultRepoId(activeRepoId || repos[0].repo.id);
    }
  }, [activeRepoId, repos, vaultRepoId]);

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

  const handleDeploySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depName.trim() || !depDomain.trim()) {
      onNotify('Nom de la plateforme et domaine requis.', true);
      return;
    }
    setDeploying(true);
    try {
      const { deployment } = await api.deployPlatform({
        sourceMode,
        templateId: sourceMode === 'template' ? selectedTemplate : undefined,
        githubUrl: sourceMode === 'github' ? githubUrl.trim() : undefined,
        branch: sourceMode === 'github' ? githubBranch.trim() : undefined,
        token: sourceMode === 'github' && githubToken.trim() ? githubToken.trim() : undefined,
        name: depName.trim(),
        domain: depDomain.trim(),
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
      setDepName('');
      setDepDomain('');
      setGithubUrl('');
      setGithubToken('');
      setDepHealthUrl('');
      await Promise.all([loadCoreData(), onRefreshRepos()]);
      onNotify(`Plateforme ${deployment.name} déployée sur ${deployment.domain}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Échec du déploiement', true);
    } finally {
      setDeploying(false);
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

  const handleDeleteDeployment = async (id: string) => {
    try {
      await api.removeDeployment(id);
      await loadCoreData();
      onNotify('Fiche de déploiement retirée.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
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
    { key: 'catalog', label: 'Déploiement 1-Clic', icon: Rocket },
    { key: 'bluegreen', label: 'Blue/Green & Durcissement', icon: ArrowRightLeft },
    { key: 'vault', label: 'Coffre .env & Anti-Fuite', icon: Lock },
    ...(isSecOpsLead
      ? [{ key: 'nodes' as const, label: 'Multi-Serveurs & MinIO S3', icon: Server }]
      : []),
    { key: 'guide', label: 'Guide & Vérification', icon: BookOpen },
  ];

  const hardenedCount = hardeningItems.filter((i) => i.score === 100).length;
  const onlineNodesCount = nodes.filter((n) => n.status === 'online').length;
  const effectiveSubView: DeploySubView = !isSecOpsLead && subView === 'nodes' ? 'catalog' : subView;

  return (
    <div className="space-y-6">
      {/* Studio Overview Strip */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Orchestrateur Multi-Plateforme &amp; Production Backend
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Déploiement multi-stacks (NestJS, FastAPI, Go, Spring Boot, Laravel, Next.js), bascule Zero-Downtime Blue/Green et coffre chiffré .env.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-right font-mono tabular-nums">
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Plateformes</div>
              <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                {deployments.length}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Compose 100% durci</div>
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
            {isSecOpsLead ? (
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Stockage MinIO</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {minioConfig?.configured ? 'Actif' : 'À configurer'}
                </div>
              </div>
            ) : (
              <div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Stacks prêtes</div>
                <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {templates.length}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Sub-navigation bar */}
        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap gap-1.5">
          {subTabs.map(({ key, label, icon: Icon }) => {
            const active = subView === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => onChangeSubView(key)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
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

      {loading ? (
        <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse" />
      ) : effectiveSubView === 'catalog' ? (
        <div className="space-y-6">
          {/* Source Selector & Stack Catalog */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  1. Choisir la source ou le modèle de plateforme
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Génère automatiquement le code starter, Dockerfile multi-stage, docker-bake.hcl (multi-arch), docker-compose.yml durci et coffre .env.
                </p>
              </div>
              <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSourceMode('template')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    sourceMode === 'template'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Catalogue ({templates.length} Stacks)
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('github')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    sourceMode === 'github'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Depuis GitHub
                </button>
              </div>
            </div>

            {sourceMode === 'template' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {templates.map((tpl) => {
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
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                            {tpl.name}
                          </div>
                          <span className="text-[11px] font-mono text-cyan-700 dark:text-cyan-400 tabular-nums shrink-0">
                            :{tpl.defaultPort}
                          </span>
                        </div>
                        <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {tpl.stackLabel}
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
                          <span className="shrink-0">{tpl.recommendedCpu} vCPU · {tpl.recommendedMemoryMb} Mo</span>
                        </div>
                        <div className="text-[10px] text-slate-400 dark:text-slate-500">
                          Arch: {tpl.targetArchitectures.map((a) => a.replace('linux/', '')).join(' · ')}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F]">
                <div className="md:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    URL du dépôt GitHub (HTTPS)
                  </label>
                  <input
                    type="url"
                    required={sourceMode === 'github'}
                    placeholder="https://github.com/wilaya-alger/portail-service"
                    value={githubUrl}
                    onChange={(e) => setGithubUrl(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Branche &amp; Jeton PAT (optionnel)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={githubBranch}
                      onChange={(e) => setGithubBranch(e.target.value)}
                      placeholder="main"
                      className="w-24 px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
                    />
                    <input
                      type="password"
                      value={githubToken}
                      onChange={(e) => setGithubToken(e.target.value)}
                      placeholder="ghp_... (si privé)"
                      className="flex-1 min-w-0 px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] font-mono"
                    />
                  </div>
                </div>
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Quota CPU (cœurs)
                  </label>
                  <select
                    value={depCpu}
                    onChange={(e) => setDepCpu(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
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
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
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
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
                <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700 dark:text-slate-300">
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

                <button
                  type="submit"
                  disabled={deploying}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Rocket className="w-4 h-4" />
                  <span>{deploying ? 'Déploiement en cours...' : 'Déployer la plateforme en 1 clic'}</span>
                </button>
              </div>
            </form>
          </section>

          {lastProvisioned && (
            <section className="rounded-xl border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-emerald-900 dark:text-emerald-200">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Plateforme prête : {lastProvisioned.name} ({lastProvisioned.domain})</span>
                </div>
                <button
                  type="button"
                  onClick={() => onChangeSubView('bluegreen')}
                  className="text-xs font-semibold text-cyan-700 dark:text-cyan-400 underline cursor-pointer"
                >
                  Ouvrir le pilotage Blue/Green →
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
        </div>
      ) : effectiveSubView === 'bluegreen' ? (
        <div className="space-y-6">
          {/* Blue / Green Zero-Downtime Deployments */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-4">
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
                              ● SLOT {dep.activeSlot.toUpperCase()} ACTIF
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>Nœud: {dep.nodeName}</span>
                            <span>·</span>
                            <span>Proxy: {dep.proxyEngine.toUpperCase()} :{dep.appPort}</span>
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
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                            {busy ? 'Bascule...' : 'Déployer v2 (Zero-Downtime)'}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleBlueGreen(dep.id, true)}
                            title="Simule une panne /health 503 sur le slot candidat pour vérifier l'annulation automatique"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800/70 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50 cursor-pointer"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Tester Rollback Auto
                          </button>
                          {canRollback && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleRollback(dep.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Basculer slot précédent
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteDeployment(dep.id)}
                            aria-label="Retirer"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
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
                            <span className="font-bold text-sky-700 dark:text-sky-400">SLOT BLUE</span>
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
                            <span className="font-bold text-emerald-700 dark:text-emerald-400">SLOT GREEN</span>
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
                                st.status === 'rolled-back'
                                  ? 'border-amber-300 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/20'
                                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D]'
                              }`}
                            >
                              <div className="font-semibold text-slate-800 dark:text-slate-200">
                                {st.label}
                              </div>
                              <div className="text-slate-500 dark:text-slate-400 mt-0.5">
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
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-4">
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
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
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
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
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
                placeholder="IP / Hôte (ex: 192.168.10.24)"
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
              {nodes.map((node) => (
                <div
                  key={node.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#06090F]/70 space-y-2.5"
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
                            ? `● En ligne (${node.lastLatencyMs} ms)`
                            : node.status === 'offline'
                            ? '● Injoignable'
                            : '● Non testé'}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        Rôle: {node.role}
                        {node.publicKeyFingerprint ? ` · Clé Ed25519 ${node.publicKeyFingerprint}` : ''}
                        {node.lastBanner ? ` · ${node.lastBanner}` : ''}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {node.publicKeyText && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedKeyNodeId((prev) => (prev === node.id ? null : node.id))
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          Clé publique Ed25519
                        </button>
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

                  {expandedKeyNodeId === node.id && node.publicKeyText && (
                    <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] space-y-2">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                        <span>Clé publique PEM (à autoriser sur le serveur cible)</span>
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
              ))}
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
    </div>
  );
}
