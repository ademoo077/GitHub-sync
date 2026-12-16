import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileWarning,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type {
  OperatorRole,
  ProvisioningPipelineRun,
  RepoStatusDetail,
  SecopsOverviewResponse,
  SecopsProjectRequest,
  SecopsSecurityPolicy,
  SecopsWaiverRule,
  SecopsWorkflowState,
} from '../types';

interface PipelineAndSecopsPanelProps {
  userRole: OperatorRole;
  repos: RepoStatusDetail[];
  onRefreshRepos: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

const STEP_STATUS_BADGE: Record<string, string> = {
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  warning: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  failed: 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300',
  running: 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/50 dark:text-cyan-300',
  pending: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
  skipped: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
};

const STATE_BADGE: Record<SecopsWorkflowState, string> = {
  requested: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  'secops-approved': 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/50 dark:text-cyan-300',
  rejected: 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300',
  provisioned: 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300',
  'pr-open': 'bg-violet-100 text-violet-800 dark:bg-violet-950/50 dark:text-violet-300',
  scanned: 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300',
  'deploy-approved': 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  deployed: 'bg-emerald-200 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-200',
  monitored: 'bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-300',
};

export function PipelineAndSecopsPanel({
  userRole,
  repos,
  onRefreshRepos,
  onNotify,
}: PipelineAndSecopsPanelProps) {
  const isSecOpsLead = userRole === 'secops-lead';

  const [pipelines, setPipelines] = useState<ProvisioningPipelineRun[]>([]);
  const [secopsOverview, setSecopsOverview] = useState<SecopsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Resume modal/inline override state
  const [resumeTargetId, setResumeTargetId] = useState<string | null>(null);
  const [resumePat, setResumePat] = useState('');
  const [resumeWebhookUrl, setResumeWebhookUrl] = useState('');

  // Confirmed cleanup state
  const [cleanupTarget, setCleanupTarget] = useState<ProvisioningPipelineRun | null>(null);
  const [cleanupLocal, setCleanupLocal] = useState(true);
  const [cleanupGithub, setCleanupGithub] = useState(false);

  // New SecOps request form
  const [reqProjectName, setReqProjectName] = useState('');
  const [reqDomain, setReqDomain] = useState('');
  const [reqTemplateId, setReqTemplateId] = useState('nestjs-node');
  const [reqJustification, setReqJustification] = useState('');

  // SecOps scan form
  const [scanRepoId, setScanRepoId] = useState('');
  const [scanCritical, setScanCritical] = useState(0);
  const [scanHigh, setScanHigh] = useState(0);
  const [scanSecrets, setScanSecrets] = useState(0);
  const [scanCodeqlOk, setScanCodeqlOk] = useState(true);
  const [scanSbomOk, setScanSbomOk] = useState(true);

  // Policy edit state
  const [policyDraft, setPolicyDraft] = useState<SecopsSecurityPolicy | null>(null);

  // Waiver form
  const [waiverRepoId, setWaiverRepoId] = useState('*');
  const [waiverRule, setWaiverRule] = useState<SecopsWaiverRule>('high-vuln');
  const [waiverReason, setWaiverReason] = useState('');
  const [waiverDays, setWaiverDays] = useState(7);

  // Rejection reason map
  const [rejectReasonMap, setRejectReasonMap] = useState<Record<string, string>>({});

  const loadData = useCallback(async () => {
    try {
      const [pipeRes, secRes] = await Promise.all([
        api.listPipelines(),
        api.getSecopsOverview(),
      ]);
      setPipelines(pipeRes.pipelines);
      setSecopsOverview(secRes);
      setPolicyDraft(secRes.policy);
      if (!scanRepoId && repos.length > 0) {
        setScanRepoId(repos[0].repo.id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur chargement gouvernance SecOps', true);
    } finally {
      setLoading(false);
    }
  }, [onNotify, repos, scanRepoId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleResumePipeline = async (pipeId: string) => {
    setBusyId(pipeId);
    try {
      const res = await api.resumePipeline(pipeId, {
        githubToken: resumePat.trim() || undefined,
        webhookBaseUrl: resumeWebhookUrl.trim() || undefined,
      });
      setResumeTargetId(null);
      setResumePat('');
      setResumeWebhookUrl('');
      await Promise.all([loadData(), onRefreshRepos()]);
      onNotify(
        res.pipeline.status === 'failed'
          ? `Pipeline arrêté sur "${res.pipeline.failedStep}"`
          : `Pipeline repris et terminé (${res.pipeline.status}).`,
        res.pipeline.status === 'failed'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Reprise impossible', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCleanup = async () => {
    if (!cleanupTarget) return;
    setBusyId(cleanupTarget.id);
    try {
      const res = await api.cleanupPipeline(cleanupTarget.id, {
        confirm: true,
        deleteLocalWorkspace: cleanupLocal,
        deleteGithubRemote: cleanupGithub,
      });
      setCleanupTarget(null);
      await Promise.all([loadData(), onRefreshRepos()]);
      onNotify(
        res.githubWarning
          ? `Nettoyage effectué (${res.githubWarning})`
          : `Pipeline ${res.pipelineId} nettoyé (local=${res.deletedLocalWorkspace}, github=${res.deletedGithubRepo}).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Nettoyage impossible', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqProjectName.trim() || !reqDomain.trim()) return;
    setBusyId('create-req');
    try {
      await api.createSecopsRequest({
        projectName: reqProjectName.trim(),
        domain: reqDomain.trim(),
        templateId: reqTemplateId,
        justification: reqJustification.trim() || undefined,
      });
      setReqProjectName('');
      setReqDomain('');
      setReqJustification('');
      await loadData();
      onNotify('Demande SecOps soumise (état : requested).');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Création impossible', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleTransition = async (
    reqItem: SecopsProjectRequest,
    targetState: SecopsWorkflowState
  ) => {
    setBusyId(reqItem.id);
    try {
      await api.transitionSecopsRequest(reqItem.id, {
        targetState,
        rejectionReason:
          targetState === 'rejected' ? rejectReasonMap[reqItem.id]?.trim() || 'Non conforme SecOps' : undefined,
      });
      await loadData();
      onNotify(`Demande "${reqItem.projectName}" passée à l'état ${targetState}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Transition refusée', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleRecordScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scanRepoId) return;
    setBusyId('record-scan');
    try {
      await api.recordSecopsScan({
        repoId: scanRepoId,
        source: 'trivy+gitleaks+codeql',
        criticalCount: scanCritical,
        highCount: scanHigh,
        secretLeaks: scanSecrets,
        codeqlPassed: scanCodeqlOk,
        sbomGenerated: scanSbomOk,
      });
      await loadData();
      onNotify('Résultats de scan CI/CD enregistrés et évalués contre la politique SecOps.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Enregistrement scan impossible', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policyDraft) return;
    setBusyId('save-policy');
    try {
      await api.updateSecopsPolicy(policyDraft);
      await loadData();
      onNotify('Politique et seuils SecOps enregistrés.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Mise à jour politique impossible', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateWaiver = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('create-waiver');
    try {
      const expiresAt = new Date(Date.now() + waiverDays * 86400_000).toISOString();
      await api.createSecopsWaiver({
        repoId: waiverRepoId.trim() || '*',
        rule: waiverRule,
        reason: waiverReason.trim(),
        expiresAt,
      });
      setWaiverReason('');
      await loadData();
      onNotify('Dérogation temporaire accordée et journalisée.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Création dérogation refusée', true);
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse" />
    );
  }

  return (
    <div className="space-y-6">
      {/* Phase 3: Resumable E2E Pipelines */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Play className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <span>Pipelines E2E idempotents &amp; reprenables (7 étapes)</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Suivi étape par étape (pré-vérification, scaffold &amp; tests locaux, création/push GitHub, environnements/secrets, webhook, protection de branche et run Actions) avec reprise sans orphelin.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Actualiser</span>
          </button>
        </div>

        {pipelines.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
            Aucun pipeline E2E enregistré. Lancez-en un depuis l’onglet <strong>Déploiement</strong> via le bouton &laquo; Lancer Pipeline E2E (7 étapes) &raquo;.
          </div>
        ) : (
          <div className="space-y-4">
            {pipelines.map((pipe) => (
              <div
                key={pipe.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]/80 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        {pipe.config.name}
                      </span>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {pipe.config.domain}
                      </span>
                      <span
                        className={`px-2 py-0.5 text-[11px] font-semibold rounded-md ${
                          pipe.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                            : pipe.status === 'failed'
                            ? 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300'
                            : pipe.status === 'completed-with-warnings'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                            : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {pipe.status}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      <span>ID: {pipe.id}</span>
                      <span>Stack: {pipe.config.templateId}</span>
                      {pipe.state.githubOwnerRepo && (
                        <a
                          href={pipe.state.githubHtmlUrl || `https://github.com/${pipe.state.githubOwnerRepo}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-cyan-600 dark:text-cyan-400 hover:underline"
                        >
                          <span>{pipe.state.githubOwnerRepo}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {pipe.state.allocatedPort && <span>Port: :{pipe.state.allocatedPort}</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {pipe.status !== 'cleaned-up' && (
                      <button
                        type="button"
                        disabled={busyId === pipe.id}
                        onClick={() =>
                          setResumeTargetId((prev) => (prev === pipe.id ? null : pipe.id))
                        }
                        className="inline-flex items-center gap-1.5 px-3 min-h-[34px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reprendre</span>
                      </button>
                    )}
                    {pipe.status !== 'cleaned-up' && (
                      <button
                        type="button"
                        onClick={() => {
                          setCleanupTarget(pipe);
                          setCleanupLocal(true);
                          setCleanupGithub(false);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 min-h-[34px] text-xs font-semibold rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Nettoyer</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* 7-Step Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
                  {pipe.steps.map((step, idx) => (
                    <div
                      key={step.key}
                      className="p-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0C121D] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {idx + 1}. {step.title}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-mono rounded ${
                            STEP_STATUS_BADGE[step.status] || STEP_STATUS_BADGE.pending
                          }`}
                        >
                          {step.status}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug break-words">
                        {step.detail || 'En attente'}
                      </p>
                    </div>
                  ))}
                </div>

                {resumeTargetId === pipe.id && (
                  <div className="p-3 rounded-lg border border-cyan-200 dark:border-cyan-900/50 bg-cyan-50/50 dark:bg-cyan-950/20 space-y-2.5">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Reprendre le pipeline {pipe.id} depuis l’étape en échec ({pipe.failedStep || 'auto'})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="password"
                        value={resumePat}
                        onChange={(e) => setResumePat(e.target.value)}
                        placeholder="PAT GitHub optionnel si App/serveur non défini"
                        className="px-3 min-h-[36px] text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                      />
                      <input
                        type="url"
                        value={resumeWebhookUrl}
                        onChange={(e) => setResumeWebhookUrl(e.target.value)}
                        placeholder="URL publique webhook (optionnelle, ex: https://secops.alger.dz)"
                        className="px-3 min-h-[36px] text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                      />
                    </div>
                    <div className="flex items-center gap-2 justify-end">
                      <button
                        type="button"
                        onClick={() => setResumeTargetId(null)}
                        className="px-3 py-1.5 text-xs font-semibold rounded-md border border-slate-200 dark:border-slate-700 cursor-pointer"
                      >
                        Annuler
                      </button>
                      <button
                        type="button"
                        disabled={busyId === pipe.id}
                        onClick={() => void handleResumePipeline(pipe.id)}
                        className="px-3 py-1.5 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                      >
                        {busyId === pipe.id ? 'Reprise en cours...' : 'Lancer la reprise'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Phase 4: Collaboration Backend <-> SecOps + Security Gates + Waivers */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Left/Center 2 cols: Project Approval Workflow & CI Scan Gate */}
        <section className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>Workflow Backend ↔ SecOps &amp; Contrôle Sécurité CI</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Demandes de projets, validation stricte côté serveur ({isSecOpsLead ? 'Rôle Responsable SecOps : approbations actives' : 'Rôle Dev Backend : soumission uniquement'}), résultats CodeQL/Gitleaks/Trivy/SBOM.
              </p>
            </div>
          </div>

          {/* Open new request */}
          <form
            onSubmit={handleCreateRequest}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]"
          >
            <input
              type="text"
              required
              value={reqProjectName}
              onChange={(e) => setReqProjectName(e.target.value)}
              placeholder="Nom projet (ex: api-urbanisme)"
              className="px-3 min-h-[36px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            />
            <input
              type="text"
              required
              value={reqDomain}
              onChange={(e) => setReqDomain(e.target.value)}
              placeholder="Domaine (ex: urbanisme.alger.dz)"
              className="px-3 min-h-[36px] text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            />
            <select
              value={reqTemplateId}
              onChange={(e) => setReqTemplateId(e.target.value)}
              className="px-3 min-h-[36px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            >
              <option value="nestjs-node">NestJS 12</option>
              <option value="laravel-php">Laravel 13</option>
              <option value="nextjs-node">Next.js 16.5</option>
              <option value="python-fastapi">FastAPI</option>
              <option value="go-microservice">Go 1.27</option>
              <option value="java-springboot">Spring Boot 4.2</option>
            </select>
            <button
              type="submit"
              disabled={busyId === 'create-req'}
              className="px-3 min-h-[36px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
            >
              Ouvrir demande
            </button>
            <input
              type="text"
              value={reqJustification}
              onChange={(e) => setReqJustification(e.target.value)}
              placeholder="Justification fonctionnelle / périmètre réseau (optionnel)"
              className="sm:col-span-4 px-3 min-h-[34px] text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            />
          </form>

          {/* Requests List */}
          <div className="space-y-3">
            {(secopsOverview?.requests || []).length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-500 dark:text-slate-400 rounded-xl border border-dashed border-slate-200 dark:border-slate-800">
                Aucune demande SecOps enregistrée.
              </div>
            ) : (
              secopsOverview?.requests.map((r) => (
                <div
                  key={r.id}
                  className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#06090F]/70 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        {r.projectName}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {r.domain} · {r.templateId}
                      </span>
                      <span className={`px-2 py-0.5 text-[10px] font-mono font-semibold rounded ${STATE_BADGE[r.state]}`}>
                        {r.state}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      par @{r.requestedBy}
                    </span>
                  </div>

                  <p className="text-xs text-slate-600 dark:text-slate-300">{r.justification}</p>

                  {r.rejectionReason && (
                    <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded px-2.5 py-1.5">
                      Motif rejet SecOps : {r.rejectionReason}
                    </div>
                  )}

                  {r.scanSummary && (
                    <div
                      className={`px-3 py-2 rounded-lg border text-[11px] font-mono flex flex-wrap items-center justify-between gap-2 ${
                        r.scanSummary.gatePassed
                          ? 'border-emerald-300 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-200'
                          : 'border-red-300 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/20 text-red-800 dark:text-red-200'
                      }`}
                    >
                      <span>
                        Scan {r.scanSummary.source} · Critiques:{r.scanSummary.criticalCount} · Élevées:{r.scanSummary.highCount} · Secrets:{r.scanSummary.secretLeaks} · CodeQL:{r.scanSummary.codeqlPassed ? 'OK' : 'KO'} · SBOM:{r.scanSummary.sbomGenerated ? 'OK' : 'KO'}
                      </span>
                      <span className="font-bold">
                        {r.scanSummary.gatePassed ? 'GATE CONFORME' : 'GATE BLOQUÉ'}
                      </span>
                    </div>
                  )}

                  {/* Transitions */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {isSecOpsLead && r.state === 'requested' && (
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void handleTransition(r, 'secops-approved')}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                      >
                        Approuver (SecOps)
                      </button>
                    )}
                    {r.state === 'secops-approved' && (
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void handleTransition(r, 'provisioned')}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer"
                      >
                        Marquer provisionné
                      </button>
                    )}
                    {(r.state === 'provisioned' || r.state === 'scanned') && (
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void handleTransition(r, 'pr-open')}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
                      >
                        Ouvrir PR
                      </button>
                    )}
                    {isSecOpsLead && (r.state === 'scanned' || r.state === 'pr-open') && (
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void handleTransition(r, 'deploy-approved')}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                      >
                        Approuver déploiement
                      </button>
                    )}
                    {r.state === 'deploy-approved' && (
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void handleTransition(r, 'deployed')}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                      >
                        Marquer déployé
                      </button>
                    )}
                    {r.state === 'deployed' && (
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => void handleTransition(r, 'monitored')}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded bg-teal-600 hover:bg-teal-500 text-white cursor-pointer"
                      >
                        Activer supervision SLA
                      </button>
                    )}
                    {isSecOpsLead && r.state !== 'rejected' && r.state !== 'monitored' && (
                      <div className="flex items-center gap-1.5 ml-auto">
                        <input
                          type="text"
                          value={rejectReasonMap[r.id] || ''}
                          onChange={(e) =>
                            setRejectReasonMap((m) => ({ ...m, [r.id]: e.target.value }))
                          }
                          placeholder="Motif rejet..."
                          className="px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                        />
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => void handleTransition(r, 'rejected')}
                          className="px-2.5 py-1 text-[11px] font-semibold rounded border border-red-300 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          Rejeter
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Report CI scan */}
          <form
            onSubmit={handleRecordScan}
            className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] space-y-2.5"
          >
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
              <FileWarning className="w-3.5 h-3.5 text-amber-500" />
              <span>Enregistrer un rapport de scan CI (CodeQL + Gitleaks + Trivy + SBOM)</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-xs">
              <select
                value={scanRepoId}
                onChange={(e) => setScanRepoId(e.target.value)}
                className="col-span-2 px-2.5 min-h-[34px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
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
              <label className="flex flex-col gap-0.5 text-[10px] text-slate-500">
                Critiques
                <input
                  type="number"
                  min={0}
                  value={scanCritical}
                  onChange={(e) => setScanCritical(Number(e.target.value))}
                  className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-slate-500">
                Élevées
                <input
                  type="number"
                  min={0}
                  value={scanHigh}
                  onChange={(e) => setScanHigh(Number(e.target.value))}
                  className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-slate-500">
                Fuites Secrets
                <input
                  type="number"
                  min={0}
                  value={scanSecrets}
                  onChange={(e) => setScanSecrets(Number(e.target.value))}
                  className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                />
              </label>
              <button
                type="submit"
                disabled={!scanRepoId || busyId === 'record-scan'}
                className="px-3 min-h-[34px] font-semibold rounded bg-slate-800 hover:bg-slate-700 dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white cursor-pointer disabled:opacity-50"
              >
                Évaluer
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 dark:text-slate-300">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scanCodeqlOk}
                  onChange={(e) => setScanCodeqlOk(e.target.checked)}
                />
                <span>CodeQL SAST OK</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={scanSbomOk}
                  onChange={(e) => setScanSbomOk(e.target.checked)}
                />
                <span>SBOM CycloneDX généré</span>
              </label>
            </div>
          </form>
        </section>

        {/* Right col: Policy Thresholds, Waivers & Audit Trail */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-6 space-y-5">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Lock className="w-4 h-4 text-amber-500" />
              <span>Politique SecOps &amp; Dérogations</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Seuils bloquants avant mise en production et dérogations datées/justifiées.
            </p>
          </div>

          {policyDraft && (
            <form onSubmit={handleSavePolicy} className="space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Max CVE Critiques
                  </span>
                  <input
                    type="number"
                    min={0}
                    disabled={!isSecOpsLead}
                    value={policyDraft.maxCritical}
                    onChange={(e) =>
                      setPolicyDraft({ ...policyDraft, maxCritical: Number(e.target.value) })
                    }
                    className="mt-1 w-full px-2.5 min-h-[34px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    Max CVE Élevées
                  </span>
                  <input
                    type="number"
                    min={0}
                    disabled={!isSecOpsLead}
                    value={policyDraft.maxHigh}
                    onChange={(e) =>
                      setPolicyDraft({ ...policyDraft, maxHigh: Number(e.target.value) })
                    }
                    className="mt-1 w-full px-2.5 min-h-[34px] rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isSecOpsLead}
                  checked={policyDraft.blockSecretLeak}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, blockSecretLeak: e.target.checked })
                  }
                />
                <span>Bloquer toute fuite Gitleaks</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isSecOpsLead}
                  checked={policyDraft.requireCodeql}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, requireCodeql: e.target.checked })
                  }
                />
                <span>Exiger CodeQL SAST</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isSecOpsLead}
                  checked={policyDraft.requireSbom}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, requireSbom: e.target.checked })
                  }
                />
                <span>Exiger SBOM CycloneDX</span>
              </label>
              {isSecOpsLead && (
                <button
                  type="submit"
                  disabled={busyId === 'save-policy'}
                  className="w-full py-2 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-700 dark:bg-cyan-600 dark:hover:bg-cyan-500 text-white cursor-pointer"
                >
                  Enregistrer les seuils
                </button>
              )}
            </form>
          )}

          {/* Waivers */}
          {isSecOpsLead && (
            <form onSubmit={handleCreateWaiver} className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              <div className="font-semibold text-slate-700 dark:text-slate-200">
                Accorder une dérogation temporaire
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={waiverRule}
                  onChange={(e) => setWaiverRule(e.target.value as SecopsWaiverRule)}
                  className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                >
                  <option value="high-vuln">Vuln. Élevées</option>
                  <option value="critical-vuln">Vuln. Critiques</option>
                  <option value="codeql-required">CodeQL</option>
                  <option value="sbom-required">SBOM</option>
                  <option value="secret-leak">Fuite secret</option>
                </select>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={waiverDays}
                  onChange={(e) => setWaiverDays(Number(e.target.value))}
                  title="Validité en jours"
                  className="px-2 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                />
              </div>
              <input
                type="text"
                value={waiverRepoId}
                onChange={(e) => setWaiverRepoId(e.target.value)}
                placeholder="* (tous) ou repo-id"
                className="w-full px-2.5 py-1.5 font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              />
              <input
                type="text"
                required
                minLength={8}
                value={waiverReason}
                onChange={(e) => setWaiverReason(e.target.value)}
                placeholder="Justification (min. 8 car.)..."
                className="w-full px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              />
              <button
                type="submit"
                disabled={busyId === 'create-waiver'}
                className="w-full py-1.5 font-semibold rounded-lg border border-amber-400 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
              >
                Créer dérogation datée
              </button>
            </form>
          )}

          {(secopsOverview?.waivers || []).length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">Dérogations</div>
              {secopsOverview?.waivers.slice(0, 5).map((w) => (
                <div
                  key={w.id}
                  className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-[11px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 font-mono">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {w.rule} ({w.repoId})
                    </span>
                    {w.revokedAt ? (
                      <span className="text-slate-400">révoquée</span>
                    ) : isSecOpsLead ? (
                      <button
                        type="button"
                        onClick={() => void api.revokeSecopsWaiver(w.id).then(loadData)}
                        className="text-red-500 hover:underline cursor-pointer"
                      >
                        Révoquer
                      </button>
                    ) : null}
                  </div>
                  <div className="text-slate-600 dark:text-slate-400">{w.reason}</div>
                  <div className="text-[10px] text-slate-400 flex items-center gap-1">
                    <Clock className="w-3 h-3" /> Expire: {new Date(w.expiresAt).toLocaleDateString('fr-FR')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Audit Trail */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-5 space-y-3">
        <div className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          <span>Journal d’audit persistant (SecOps &amp; Pipeline · sans secrets)</span>
        </div>
        <div className="max-h-56 overflow-y-auto space-y-1.5 font-mono text-[11px]">
          {(secopsOverview?.auditLogs || []).slice(0, 30).map((entry) => (
            <div
              key={entry.id}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded bg-slate-50 dark:bg-[#06090F] border border-slate-200/70 dark:border-slate-800/80"
            >
              <div className="flex items-center gap-2 min-w-0">
                {entry.status === 'ok' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : entry.status === 'denied' || entry.status === 'error' ? (
                  <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                )}
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  [{entry.category}] {entry.action}
                </span>
                <span className="text-slate-500 truncate">{entry.detail}</span>
              </div>
              <span className="text-[10px] text-slate-400 shrink-0">
                @{entry.actor} ({entry.actorRole}) · {new Date(entry.timestamp).toLocaleTimeString('fr-FR')}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Cleanup Confirmation Modal */}
      {cleanupTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-5 space-y-4 shadow-xl">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Confirmer le nettoyage du pipeline {cleanupTarget.id}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Le dépôt GitHub distant n’est <strong>jamais</strong> supprimé automatiquement sans votre confirmation explicite ci-dessous.
            </p>
            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cleanupLocal}
                  onChange={(e) => setCleanupLocal(e.target.checked)}
                />
                <span>Supprimer le workspace local et les conteneurs déployés</span>
              </label>
              <label className="flex items-center gap-2 text-red-600 dark:text-red-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={cleanupGithub}
                  onChange={(e) => setCleanupGithub(e.target.checked)}
                />
                <span>
                  Supprimer aussi le dépôt GitHub distant ({cleanupTarget.state.githubOwnerRepo || 'aucun'})
                </span>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCleanupTarget(null)}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={busyId === cleanupTarget.id}
                onClick={() => void handleConfirmCleanup()}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white cursor-pointer"
              >
                {busyId === cleanupTarget.id ? 'Suppression...' : 'Confirmer nettoyage'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
