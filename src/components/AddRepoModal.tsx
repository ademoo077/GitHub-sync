import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  ComponentCatalogItem,
  ComponentCredentials,
  ComponentEnvironment,
  ComponentType,
  GithubConfigStatus,
  GithubVerifyResult,
  OperatorRole,
  ProjectComponentView,
  ProjectWithCounts,
  RepoCreationDefaults,
  RepoCreationProgressEvent,
  RepoCreationStepKey,
  RepoQuickstart,
  RepoStatusDetail,
} from '../types';
import {
  type CreationProgressRow,
  RepoCreationProgress,
} from './RepoCreationProgress';
import { StackTileSelector, type StackTileItem } from './StackTileSelector';

interface AddRepoModalProps {
  open: boolean;
  userRole?: OperatorRole;
  defaultProjectId?: string;
  onClose: () => void;
  onOpenOrgWizard?: () => void;
  onRepoCreated?: (repo: RepoStatusDetail) => Promise<void> | void;
  onComponentCreated?: (component: ProjectComponentView) => Promise<void> | void;
  onSubmit?: (payload: {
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
  }) => Promise<void>;
}

const LAST_FRAMEWORK_KEY = 'secops_last_framework';
const LAST_COMPONENT_KEY = 'secops_last_component_type';

const SHORT_NAMES: Record<string, string> = {
  'laravel-php': 'Laravel',
  'nestjs-node': 'NestJS',
  'python-fastapi': 'FastAPI',
  'java-springboot': 'Spring Boot',
  'go-microservice': 'Go',
  'nextjs-node': 'Next.js',
  'react-vite': 'React',
  'vue-vite': 'Vue',
  'angular-spa': 'Angular',
};

const FALLBACK_SERVICES: ComponentCatalogItem[] = [
  {
    type: 'postgres',
    shortName: 'PostgreSQL',
    image: 'postgres:18.7-alpine',
    volumeMountPath: '/var/lib/postgresql',
    cpuLimit: '1.0',
    memoryLimitMb: 1024,
    healthcheckSummary: 'pg_isready (10s)',
  },
  {
    type: 'redis',
    shortName: 'Redis',
    image: 'redis:8.2.13-alpine',
    volumeMountPath: '/data',
    cpuLimit: '0.5',
    memoryLimitMb: 512,
    healthcheckSummary: 'redis-cli ping (10s)',
  },
  {
    type: 's3',
    shortName: 'Stockage S3',
    engineLabel: 'Garage S3 (remplace MinIO archivé)',
    image: 'dxflrs/garage:v2.6.0',
    volumeMountPath: '/var/lib/garage/data',
    cpuLimit: '0.5',
    memoryLimitMb: 512,
    healthcheckSummary: 'garage status (15s)',
  },
];

const AUTH_MODE_LABELS: Record<string, string> = {
  'github-app': 'GitHub App (JWT RS256)',
  'fine-grained-pat': 'PAT Fine-grained',
  'classic-pat': 'PAT Classique',
  none: 'Non configuré',
};

function buildInitialSteps(isGithubCreate: boolean): CreationProgressRow[] {
  const rows: CreationProgressRow[] = [
    { key: 'validate', label: 'Vérification des droits et des paramètres', status: 'pending' },
    {
      key: 'github_repo',
      label: isGithubCreate ? 'Création du dépôt privé sur GitHub' : 'Initialisation du dépôt local',
      status: 'pending',
    },
    { key: 'scaffold', label: 'Application du modèle officiel et de la surcouche', status: 'pending' },
    { key: 'branches', label: 'Création des branches main et develop', status: 'pending' },
  ];
  if (isGithubCreate) {
    rows.push({
      key: 'push_and_protect',
      label: 'Publication initiale et protection de main',
      status: 'pending',
    });
  }
  return rows;
}

function slugifyRepoName(input: string): string {
  return (
    input
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'mon-depot'
  );
}

export function AddRepoModal({
  open,
  userRole,
  defaultProjectId,
  onClose,
  onOpenOrgWizard,
  onRepoCreated,
  onComponentCreated,
}: AddRepoModalProps) {
  const isSecOpsLead = !userRole || userRole === 'secops-lead';

  const [defaults, setDefaults] = useState<RepoCreationDefaults | null>(null);
  const [servicesCatalog, setServicesCatalog] = useState<ComponentCatalogItem[]>(FALLBACK_SERVICES);
  const [projects, setProjects] = useState<ProjectWithCounts[]>([]);
  const [loadingDefaults, setLoadingDefaults] = useState(false);

  // SecOps-lead category tabs: Backend | Frontend | Services
  const [leadTab, setLeadTab] = useState<'backend' | 'frontend' | 'services'>('backend');

  // Core 2-field form
  const [templateId, setTemplateId] = useState('');
  const [serviceType, setServiceType] = useState<ComponentType>(() => {
    try {
      const saved = window.localStorage.getItem(LAST_COMPONENT_KEY);
      if (saved === 'postgres' || saved === 'redis' || saved === 's3') return saved;
    } catch {
      // ignore
    }
    return 'postgres';
  });
  const [serviceEnv, setServiceEnv] = useState<ComponentEnvironment>('staging');
  const [repoName, setRepoName] = useState('');

  // Advanced options (secops-lead only)
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [mode, setMode] = useState<'github' | 'github-create' | 'sandbox'>('github-create');
  const [projectId, setProjectId] = useState(defaultProjectId || 'proj-default');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [description, setDescription] = useState('');
  const [privateRepo, setPrivateRepo] = useState(true);
  const [org, setOrg] = useState('');
  const [branch, setBranch] = useState('main');
  const [token, setToken] = useState('');
  const [useCustomPat, setUseCustomPat] = useState(false);

  // Lead GitHub auth drawer
  const [githubStatus, setGithubStatus] = useState<GithubConfigStatus | null>(null);
  const [verifyResult, setVerifyResult] = useState<GithubVerifyResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [showAuthConfig, setShowAuthConfig] = useState(false);
  const [appId, setAppId] = useState('');
  const [installationId, setInstallationId] = useState('');
  const [privateKeyPem, setPrivateKeyPem] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [globalPatInput, setGlobalPatInput] = useState('');
  const [defaultOrgInput, setDefaultOrgInput] = useState('');
  const [savingAuthConfig, setSavingAuthConfig] = useState(false);
  const [authConfigMsg, setAuthConfigMsg] = useState<string | null>(null);

  // Creation progress & result state
  const [view, setView] = useState<'form' | 'progress' | 'service-created'>('form');
  const [progressSteps, setProgressSteps] = useState<CreationProgressRow[]>([]);
  const [createdResult, setCreatedResult] = useState<{
    repo: RepoStatusDetail;
    quickstart: RepoQuickstart;
  } | null>(null);
  const [createdService, setCreatedService] = useState<{
    component: ProjectComponentView;
    credentials: ComponentCredentials;
  } | null>(null);
  const [copiedEnv, setCopiedEnv] = useState(false);
  const [creationError, setCreationError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [completingBranches, setCompletingBranches] = useState(false);

  const loadBootstrapData = useCallback(async () => {
    setLoadingDefaults(true);
    try {
      const [defsRes, projRes, svcRes] = await Promise.all([
        api.getRepoCreationDefaults(),
        api.listProjects().catch(() => ({ projects: [] as ProjectWithCounts[] })),
        isSecOpsLead
          ? api.getComponentCatalog().catch(() => ({ catalog: FALLBACK_SERVICES }))
          : Promise.resolve({ catalog: FALLBACK_SERVICES }),
      ]);
      setDefaults(defsRes);
      setProjects(projRes.projects);
      if (svcRes.catalog?.length) setServicesCatalog(svcRes.catalog);
      if (defsRes.defaultOrg) {
        setDefaultOrgInput(defsRes.defaultOrg);
        setOrg((prev) => (prev.trim() ? prev : defsRes.defaultOrg || ''));
      }

      if (defsRes.templates.length > 0) {
        let preferred = '';
        try {
          preferred = window.localStorage.getItem(LAST_FRAMEWORK_KEY) || '';
        } catch {
          preferred = '';
        }
        const match = defsRes.templates.find((t) => t.id === preferred);
        const chosen = match || defsRes.templates[0];
        setTemplateId(chosen.id);
        if (isSecOpsLead) {
          setLeadTab(chosen.kind === 'frontend' ? 'frontend' : 'backend');
        }
      }

      if (isSecOpsLead) {
        const gh = await api.getGithubStatus().catch(() => null);
        setGithubStatus(gh);
        if (gh?.defaultOrg) {
          setDefaultOrgInput(gh.defaultOrg);
          setOrg((prev) => (prev.trim() ? prev : gh.defaultOrg || ''));
        }
      } else {
        setGithubStatus(null);
      }
    } catch {
      setDefaults(null);
    } finally {
      setLoadingDefaults(false);
    }
  }, [isSecOpsLead]);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setProgressSteps([]);
    setCreatedResult(null);
    setCreatedService(null);
    setCopiedEnv(false);
    setCreationError(null);
    setFormError(null);
    setVerifyResult(null);
    setUseCustomPat(false);
    setToken('');
    setRepoName('');
    setAuthConfigMsg(null);
    setShowAdvanced(false);
    setServiceEnv('staging');
    setProjectId(defaultProjectId || 'proj-default');
    void loadBootstrapData();
  }, [open, defaultProjectId, loadBootstrapData]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const isServiceMode = isSecOpsLead && leadTab === 'services';

  const effectiveMode: 'github' | 'github-create' | 'sandbox' = isSecOpsLead
    ? mode
    : defaults?.githubReady
      ? 'github-create'
      : 'sandbox';

  const allTemplates = defaults?.templates || [];
  const visibleTemplates = isSecOpsLead
    ? allTemplates.filter((t) => t.kind === leadTab)
    : allTemplates;

  const templateTiles: StackTileItem[] = visibleTemplates.map((t) => {
    const shortName = t.shortName || SHORT_NAMES[t.id] || t.name.split('/')[0].trim();
    return {
      id: t.id,
      shortName,
      ariaLabel: shortName,
      info: isSecOpsLead
        ? {
            title: t.name,
            stackLabel: t.stackLabel,
            defaultPort: t.defaultPort,
            runtimeImage: t.runtimeImage,
            cpu: t.recommendedCpu,
            memoryMb: t.recommendedMemoryMb,
            architectures: t.targetArchitectures,
            description: t.description,
          }
        : undefined,
    };
  });

  const serviceTiles: StackTileItem[] = servicesCatalog.map((item) => ({
    id: item.type,
    shortName: item.shortName,
    ariaLabel: item.shortName,
    info: isSecOpsLead
      ? {
          title: item.engineLabel ? `${item.shortName} — ${item.engineLabel}` : item.shortName,
          runtimeImage: item.image,
          cpu: item.cpuLimit,
          memoryMb: item.memoryLimitMb,
          volumeMountPath: item.volumeMountPath,
          healthcheck: item.healthcheckSummary,
        }
      : undefined,
  }));

  const slugPreview = slugifyRepoName(repoName);

  const handleSelectLeadTab = (next: 'backend' | 'frontend' | 'services') => {
    setLeadTab(next);
    setFormError(null);
    if (next === 'backend' || next === 'frontend') {
      const first = allTemplates.find((t) => t.kind === next);
      if (first) setTemplateId(first.id);
    }
  };

  const handleProgressEvent = (ev: RepoCreationProgressEvent) => {
    if (ev.step === 'done') {
      if (ev.status === 'failed') {
        setCreationError(ev.error || 'Échec de la création du dépôt.');
        setProgressSteps((prev) =>
          prev.map((row) => (row.status === 'running' ? { ...row, status: 'failed' } : row))
        );
      }
      return;
    }

    setProgressSteps((prev) => {
      const idx = prev.findIndex((r) => r.key === ev.step);
      const updatedRow: CreationProgressRow = {
        key: ev.step as RepoCreationStepKey,
        label: ev.label,
        status: ev.status,
        detail: ev.detail,
      };
      if (idx === -1) return [...prev, updatedRow];
      const next = [...prev];
      next[idx] = updatedRow;
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = repoName.trim();

    if (isServiceMode) {
      if (trimmedName.length < 2) {
        setFormError('Saisissez un nom (au moins 2 caractères).');
        return;
      }
      setSubmitting(true);
      try {
        try {
          window.localStorage.setItem(LAST_COMPONENT_KEY, serviceType);
        } catch {
          // ignore
        }
        const res = await api.createProjectComponent(projectId || defaults?.defaultProjectId || 'proj-default', {
          type: serviceType,
          name: trimmedName,
          environment: serviceEnv,
        });
        setCreatedService(res);
        setView('service-created');
        if (onComponentCreated) await onComponentCreated(res.component);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Création du service impossible.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (effectiveMode !== 'github' && trimmedName.length < 2) {
      setFormError('Saisissez un nom (au moins 2 caractères).');
      return;
    }
    if (effectiveMode === 'github' && !remoteUrl.trim()) {
      setFormError('Saisissez l’URL GitHub du dépôt à cloner.');
      return;
    }

    if (effectiveMode !== 'github' && templateId) {
      try {
        window.localStorage.setItem(LAST_FRAMEWORK_KEY, templateId);
      } catch {
        // ignore
      }
    }

    const payload = {
      mode: effectiveMode,
      name: effectiveMode === 'github' ? displayName.trim() || undefined : displayName.trim() || trimmedName,
      remoteUrl: effectiveMode === 'github' ? remoteUrl.trim() : undefined,
      githubRepoName: effectiveMode === 'github-create' ? trimmedName : undefined,
      description: isSecOpsLead && effectiveMode === 'github-create' ? description.trim() || undefined : undefined,
      privateRepo: isSecOpsLead && effectiveMode === 'github-create' ? privateRepo : true,
      org: isSecOpsLead && effectiveMode === 'github-create' ? org.trim() || undefined : undefined,
      branch: isSecOpsLead && showAdvanced ? branch.trim() || undefined : undefined,
      token:
        isSecOpsLead && (!githubStatus?.envTokenConfigured || useCustomPat)
          ? token.trim() || undefined
          : undefined,
      templateId: effectiveMode !== 'github' && templateId ? templateId : undefined,
      projectId: projectId || defaults?.defaultProjectId || 'proj-default',
    };

    setSubmitting(true);
    setCreationError(null);
    setCreatedResult(null);
    setProgressSteps(buildInitialSteps(effectiveMode === 'github-create'));
    setView('progress');

    try {
      const result = await api.createRepoStream(payload, handleProgressEvent);
      setCreatedResult(result);
      if (onRepoCreated) {
        await onRepoCreated(result.repo);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erreur lors de la création du dépôt';
      setCreationError(message);
      setProgressSteps((prev) =>
        prev.map((row) => (row.status === 'running' ? { ...row, status: 'failed', detail: message } : row))
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryBranches = async () => {
    if (!createdResult) return;
    setCompletingBranches(true);
    try {
      const res = await api.completeBranches(createdResult.repo.repo.id);
      setCreatedResult((prev) => (prev ? { ...prev, repo: res.status } : prev));
    } catch (err) {
      setCreationError(err instanceof Error ? err.message : 'Impossible de finaliser les branches.');
    } finally {
      setCompletingBranches(false);
    }
  };

  const handleOpenCreatedRepo = (repo: RepoStatusDetail) => {
    setRepoName('');
    setDisplayName('');
    setDescription('');
    setRemoteUrl('');
    setToken('');
    setUseCustomPat(false);
    setView('form');
    setCreatedResult(null);
    if (onRepoCreated) {
      void onRepoCreated(repo);
    }
    onClose();
  };

  const handleVerifyGithub = async () => {
    setVerifying(true);
    try {
      const res = await api.verifyGithubConnection({
        token: !githubStatus?.envTokenConfigured || useCustomPat ? token.trim() || undefined : undefined,
        org: effectiveMode === 'github-create' ? org.trim() || undefined : undefined,
      });
      setVerifyResult(res);
    } catch (err) {
      setVerifyResult({
        valid: false,
        username: null,
        scopes: [],
        orgs: [],
        orgAccessible: null,
        message: err instanceof Error ? err.message : 'Vérification impossible',
      });
    } finally {
      setVerifying(false);
    }
  };

  const handleSaveGithubApp = async () => {
    setAuthConfigMsg(null);
    setFormError(null);
    setSavingAuthConfig(true);
    try {
      const res = await api.saveGithubAppConfig({
        appId: appId.trim(),
        installationId: installationId.trim(),
        privateKeyPem: privateKeyPem.trim(),
        webhookSecret: webhookSecret.trim() || undefined,
      });
      setVerifyResult(res);
      setPrivateKeyPem('');
      setWebhookSecret('');
      setAuthConfigMsg('GitHub App enregistrée et chiffrée (AES-256-GCM).');
      await loadBootstrapData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Configuration GitHub App échouée');
    } finally {
      setSavingAuthConfig(false);
    }
  };

  const handleDeleteGithubApp = async () => {
    setAuthConfigMsg(null);
    setSavingAuthConfig(true);
    try {
      await api.deleteGithubAppConfig();
      setVerifyResult(null);
      setAuthConfigMsg('Configuration GitHub App supprimée.');
      await loadBootstrapData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Suppression GitHub App échouée');
    } finally {
      setSavingAuthConfig(false);
    }
  };

  const handleSaveGlobalPat = async () => {
    if (!globalPatInput.trim()) return;
    setAuthConfigMsg(null);
    setFormError(null);
    setSavingAuthConfig(true);
    try {
      const res = await api.saveGlobalGithubPat(globalPatInput.trim());
      setVerifyResult(res);
      setGlobalPatInput('');
      setAuthConfigMsg('PAT global enregistré chiffré (AES-256-GCM).');
      await loadBootstrapData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Enregistrement PAT impossible');
    } finally {
      setSavingAuthConfig(false);
    }
  };

  const handleDeleteGlobalPat = async () => {
    setAuthConfigMsg(null);
    setSavingAuthConfig(true);
    try {
      await api.deleteGlobalGithubPat();
      setVerifyResult(null);
      setAuthConfigMsg('PAT global chiffré supprimé.');
      await loadBootstrapData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Suppression PAT impossible');
    } finally {
      setSavingAuthConfig(false);
    }
  };

  const handleSaveDefaultOrg = async () => {
    if (!defaultOrgInput.trim()) return;
    setAuthConfigMsg(null);
    setFormError(null);
    setSavingAuthConfig(true);
    try {
      const res = await api.saveDefaultGithubOrg(defaultOrgInput.trim());
      if (res.verify) setVerifyResult(res.verify);
      setOrg(res.defaultOrg);
      setAuthConfigMsg(`Organisation par défaut liée : @${res.defaultOrg}`);
      await loadBootstrapData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Enregistrement organisation impossible');
    } finally {
      setSavingAuthConfig(false);
    }
  };

  const handleDeleteDefaultOrg = async () => {
    setAuthConfigMsg(null);
    setSavingAuthConfig(true);
    try {
      await api.deleteDefaultGithubOrg();
      setDefaultOrgInput('');
      setAuthConfigMsg('Organisation par défaut retirée.');
      await loadBootstrapData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Suppression organisation impossible');
    } finally {
      setSavingAuthConfig(false);
    }
  };

  const activeAuthMode = verifyResult?.authMode || githubStatus?.authMode || 'none';
  const displayedMissing = verifyResult?.missingCapabilities || githubStatus?.missingCapabilities || [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-repo-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] shadow-xl">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 sticky top-0 bg-white dark:bg-[#0C121D] z-10">
          <h2
            id="add-repo-modal-title"
            className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
          >
            {view === 'service-created'
              ? 'Service créé'
              : isServiceMode
                ? 'Nouveau service'
                : 'Nouveau dépôt'}
          </h2>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Fermer"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {view === 'progress' ? (
          <RepoCreationProgress
            steps={progressSteps}
            result={createdResult}
            error={creationError}
            completingBranches={completingBranches}
            onRetryBranches={handleRetryBranches}
            onBackToForm={() => setView('form')}
            onOpenRepo={handleOpenCreatedRepo}
          />
        ) : view === 'service-created' && createdService ? (
          <div className="p-5 space-y-4">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              {createdService.component.name} · {createdService.component.environment} ·{' '}
              <span className="font-mono tabular-nums">
                {createdService.component.host}:{createdService.component.port}
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Bloc .env
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(createdService.credentials.envBlock).catch(() => {});
                    setCopiedEnv(true);
                    setTimeout(() => setCopiedEnv(false), 1800);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 min-h-[32px] text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {copiedEnv ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedEnv ? 'Copié' : 'Copier le bloc .env'}</span>
                </button>
              </div>
              <pre className="text-[11px] font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed">
                {createdService.credentials.envBlock}
              </pre>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
              >
                Terminer
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} autoComplete="off" className="p-5 space-y-4">
            {/* secops-lead category tabs: Backend | Frontend | Services (hidden for developers) */}
            {isSecOpsLead && (
              <div
                role="tablist"
                aria-label="Catégorie"
                className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800"
              >
                {(
                  [
                    { id: 'backend', label: 'Backend' },
                    { id: 'frontend', label: 'Frontend' },
                    { id: 'services', label: 'Services' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={leadTab === tab.id}
                    onClick={() => handleSelectLeadTab(tab.id)}
                    className={`min-h-[34px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      leadTab === tab.id
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            {!isSecOpsLead && defaults && !defaults.githubReady && (
              <div className="flex items-start gap-2 text-xs rounded-lg px-3 py-2 border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Demandez au responsable SecOps de connecter GitHub (création locale activée en attendant).
                </span>
              </div>
            )}

            {isServiceMode ? (
              <>
                <StackTileSelector
                  items={serviceTiles}
                  value={serviceType}
                  onChange={(id) => setServiceType(id as ComponentType)}
                  label="Service"
                  showInfoButton={isSecOpsLead}
                  columnsClassName="grid-cols-3"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2 space-y-1.5">
                    <label
                      htmlFor="add-repo-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Nom
                    </label>
                    <input
                      id="add-repo-name"
                      type="text"
                      required
                      autoFocus
                      value={repoName}
                      onChange={(e) => setRepoName(e.target.value)}
                      placeholder={
                        serviceType === 'postgres'
                          ? 'db-principale'
                          : serviceType === 'redis'
                            ? 'cache-sessions'
                            : 'fichiers-medias'
                      }
                      className="w-full min-h-[42px] px-3 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="add-service-env"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Environnement
                    </label>
                    <select
                      id="add-service-env"
                      value={serviceEnv}
                      onChange={(e) => setServiceEnv(e.target.value as ComponentEnvironment)}
                      className="w-full min-h-[42px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                    >
                      <option value="staging">Staging</option>
                      <option value="production">Production</option>
                    </select>
                  </div>
                </div>
              </>
            ) : effectiveMode !== 'github' ? (
              <>
                {loadingDefaults && templateTiles.length === 0 ? (
                  <div className="h-[88px] rounded-xl bg-slate-100 dark:bg-slate-900 animate-pulse" />
                ) : (
                  <StackTileSelector
                    items={templateTiles}
                    value={templateId}
                    onChange={(id) => {
                      setTemplateId(id);
                      try {
                        window.localStorage.setItem(LAST_FRAMEWORK_KEY, id);
                      } catch {
                        // ignore
                      }
                    }}
                    label="Framework"
                    showInfoButton={isSecOpsLead}
                  />
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="add-repo-name"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Nom
                  </label>
                  <input
                    id="add-repo-name"
                    type="text"
                    required
                    autoFocus
                    value={repoName}
                    onChange={(e) => setRepoName(e.target.value)}
                    placeholder={
                      defaults?.allowedKind === 'frontend' ? 'portail-web' : 'api-portail'
                    }
                    className="w-full min-h-[42px] px-3 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                  />
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    URL ou raccourci GitHub
                  </label>
                  <input
                    type="text"
                    required
                    value={remoteUrl}
                    onChange={(e) => setRemoteUrl(e.target.value)}
                    placeholder="https://github.com/org/mon-depot ou org/mon-depot"
                    className="w-full min-h-[42px] px-3 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Nom affiché (optionnel)"
                    className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="main"
                    className="w-full min-h-[40px] px-3 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            )}

            {isSecOpsLead && !isServiceMode && (
              <div className="border-t border-slate-200 dark:border-slate-800 pt-2.5">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  Options avancées (SecOps)
                </button>

                {showAdvanced && (
                  <div className="mt-3.5 space-y-3.5">
                    <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setMode('github-create')}
                        className={`min-h-[34px] px-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                          mode === 'github-create'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Créer sur GitHub
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('github')}
                        className={`min-h-[34px] px-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                          mode === 'github'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Cloner
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode('sandbox')}
                        className={`min-h-[34px] px-2 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                          mode === 'sandbox'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Sandbox local
                      </button>
                    </div>

                    {projects.length > 0 && (
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
                          Projet cible
                        </label>
                        <select
                          value={projectId}
                          onChange={(e) => setProjectId(e.target.value)}
                          className="w-full min-h-[36px] px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                        >
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {mode === 'github-create' && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          type="text"
                          value={org}
                          onChange={(e) => setOrg(e.target.value)}
                          placeholder={defaults?.defaultOrg || 'Organisation GitHub'}
                          className="w-full min-h-[36px] px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => setPrivateRepo((p) => !p)}
                          className={`w-full min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3 text-xs font-medium rounded-lg border cursor-pointer ${
                            privateRepo
                              ? 'border-cyan-500/40 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                              : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {privateRepo ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          {privateRepo ? 'Privé' : 'Public'}
                        </button>
                      </div>
                    )}

                    {mode !== 'sandbox' && (
                      <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                          <span>
                            {githubStatus?.githubAppConfigured
                              ? `GitHub App active`
                              : githubStatus?.envTokenConfigured
                                ? `Auth active`
                                : 'Aucune auth GitHub'}
                            {' · '}
                            <span className="font-mono">{AUTH_MODE_LABELS[activeAuthMode] || activeAuthMode}</span>
                          </span>
                          <div className="flex flex-wrap items-center gap-3">
                            {onOpenOrgWizard && (
                              <button
                                type="button"
                                onClick={onOpenOrgWizard}
                                className="inline-flex items-center gap-1 text-xs font-medium text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer"
                              >
                                <Building2 className="w-3.5 h-3.5" />
                                Assistant Org
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setShowAuthConfig((v) => !v)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:underline cursor-pointer"
                            >
                              <KeyRound className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                              App / PAT
                            </button>
                            <button
                              type="button"
                              disabled={verifying}
                              onClick={handleVerifyGithub}
                              className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:underline cursor-pointer"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                              {verifying ? 'Test...' : 'Tester'}
                            </button>
                          </div>
                        </div>

                        {displayedMissing.length > 0 && (
                          <div className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-lg px-3 py-2">
                            Droits manquants : <strong>{displayedMissing.join(', ')}</strong>.
                          </div>
                        )}

                        {verifyResult && (
                          <div
                            className={`text-xs font-mono px-3 py-2 rounded-lg border ${
                              verifyResult.valid && verifyResult.orgAccessible !== false
                                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-200'
                                : 'border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20 text-red-800 dark:text-red-200'
                            }`}
                          >
                            {verifyResult.message}
                          </div>
                        )}

                        {(!githubStatus?.envTokenConfigured || useCustomPat) && (
                          <input
                            type="password"
                            autoComplete="new-password"
                            value={token}
                            onChange={(e) => setToken(e.target.value)}
                            placeholder="PAT ponctuel (mémoire serveur uniquement)"
                            className="w-full min-h-[36px] px-3 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                          />
                        )}
                        {githubStatus?.envTokenConfigured && (
                          <button
                            type="button"
                            onClick={() => {
                              setUseCustomPat((v) => !v);
                              setToken('');
                            }}
                            className="text-xs text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer"
                          >
                            {useCustomPat ? 'Utiliser la configuration serveur' : 'Utiliser un autre PAT'}
                          </button>
                        )}

                        {showAuthConfig && (
                          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] space-y-2">
                            <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-200">
                              <span>GitHub App &amp; PAT chiffré</span>
                              {githubStatus?.githubAppConfigured && (
                                <button
                                  type="button"
                                  disabled={savingAuthConfig}
                                  onClick={handleDeleteGithubApp}
                                  className="inline-flex items-center gap-1 text-xs text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Retirer App
                                </button>
                              )}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="text"
                                value={appId}
                                onChange={(e) => setAppId(e.target.value)}
                                placeholder="GitHub App ID"
                                className="px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                              />
                              <input
                                type="text"
                                value={installationId}
                                onChange={(e) => setInstallationId(e.target.value)}
                                placeholder="Installation ID"
                                className="px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                              />
                            </div>
                            <textarea
                              rows={2}
                              value={privateKeyPem}
                              onChange={(e) => setPrivateKeyPem(e.target.value)}
                              placeholder="Clé privée RSA (PEM)"
                              className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                            />
                            <div className="flex flex-wrap gap-2">
                              <input
                                type="password"
                                value={webhookSecret}
                                onChange={(e) => setWebhookSecret(e.target.value)}
                                placeholder="Webhook secret"
                                className="flex-1 min-w-[140px] px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                              />
                              <button
                                type="button"
                                disabled={savingAuthConfig || !appId.trim() || !installationId.trim() || !privateKeyPem.trim()}
                                onClick={handleSaveGithubApp}
                                className="px-3 py-1.5 text-xs font-medium rounded bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                              >
                                Sauver App
                              </button>
                            </div>
                            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2 items-center">
                              <input
                                type="password"
                                value={globalPatInput}
                                onChange={(e) => setGlobalPatInput(e.target.value)}
                                placeholder="PAT global chiffré"
                                className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                              />
                              <button
                                type="button"
                                disabled={savingAuthConfig || !globalPatInput.trim()}
                                onClick={handleSaveGlobalPat}
                                className="px-3 py-1.5 text-xs font-medium rounded border border-slate-300 dark:border-slate-700 disabled:opacity-50 cursor-pointer"
                              >
                                Sauver PAT
                              </button>
                              {githubStatus?.globalPatStored && (
                                <button
                                  type="button"
                                  disabled={savingAuthConfig}
                                  onClick={handleDeleteGlobalPat}
                                  className="text-xs text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                                >
                                  Effacer
                                </button>
                              )}
                            </div>
                            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2 items-center">
                              <input
                                type="text"
                                value={defaultOrgInput}
                                onChange={(e) => setDefaultOrgInput(e.target.value)}
                                placeholder="Organisation par défaut"
                                className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                              />
                              <button
                                type="button"
                                disabled={savingAuthConfig || !defaultOrgInput.trim()}
                                onClick={handleSaveDefaultOrg}
                                className="px-3 py-1.5 text-xs font-medium rounded bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                              >
                                Lier org
                              </button>
                              {githubStatus?.defaultOrg && (
                                <button
                                  type="button"
                                  disabled={savingAuthConfig}
                                  onClick={handleDeleteDefaultOrg}
                                  className="text-xs text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                                >
                                  Retirer
                                </button>
                              )}
                            </div>
                            {authConfigMsg && (
                              <div className="text-xs font-mono text-emerald-700 dark:text-emerald-300">
                                {authConfigMsg}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      .git-sync-workspaces/{slugPreview}/
                    </div>
                  </div>
                )}
              </div>
            )}

            {formError && (
              <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
                {formError}
              </div>
            )}

            <div className="pt-1 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting || loadingDefaults}
                className="px-5 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
              >
                {isServiceMode
                  ? 'Créer'
                  : effectiveMode === 'github'
                    ? 'Cloner'
                    : 'Créer'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
