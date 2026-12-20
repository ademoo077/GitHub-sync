import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  GitBranch,
  KeyRound,
  Lock,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { GithubConfigStatus, GithubVerifyResult, OperatorRole } from '../types';

interface AddRepoModalProps {
  open: boolean;
  userRole?: OperatorRole;
  onClose: () => void;
  onOpenOrgWizard?: () => void;
  onSubmit: (payload: {
    mode: 'github' | 'github-create' | 'sandbox';
    name?: string;
    remoteUrl?: string;
    githubRepoName?: string;
    description?: string;
    privateRepo?: boolean;
    org?: string;
    branch?: string;
    token?: string;
  }) => Promise<void>;
}

const AUTH_MODE_LABELS: Record<string, string> = {
  'github-app': 'GitHub App (JWT RS256)',
  'fine-grained-pat': 'PAT Fine-grained',
  'classic-pat': 'PAT Classique',
  none: 'Non configuré',
};

export function AddRepoModal({ open, userRole, onClose, onOpenOrgWizard, onSubmit }: AddRepoModalProps) {
  const [mode, setMode] = useState<'github' | 'github-create' | 'sandbox'>('github-create');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [githubRepoName, setGithubRepoName] = useState('');
  const [description, setDescription] = useState('');
  const [privateRepo, setPrivateRepo] = useState(true);
  const [org, setOrg] = useState('');
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('main');
  const [token, setToken] = useState('');
  const [useCustomPat, setUseCustomPat] = useState(false);
  const [githubStatus, setGithubStatus] = useState<GithubConfigStatus | null>(null);
  const [verifyResult, setVerifyResult] = useState<GithubVerifyResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Phase 2: GitHub App & encrypted global PAT config drawer
  const [showAuthConfig, setShowAuthConfig] = useState(false);
  const [appId, setAppId] = useState('');
  const [installationId, setInstallationId] = useState('');
  const [privateKeyPem, setPrivateKeyPem] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [globalPatInput, setGlobalPatInput] = useState('');
  const [defaultOrgInput, setDefaultOrgInput] = useState('');
  const [savingAuthConfig, setSavingAuthConfig] = useState(false);
  const [authConfigMsg, setAuthConfigMsg] = useState<string | null>(null);

  const isSecOpsLead = !userRole || userRole === 'secops-lead';

  const refreshGithubStatus = useCallback(async () => {
    try {
      const status = await api.getGithubStatus();
      setGithubStatus(status);
      if (status.defaultOrg) {
        setDefaultOrgInput(status.defaultOrg);
        setOrg((prev) => (prev.trim() ? prev : status.defaultOrg || ''));
      }
    } catch {
      setGithubStatus(null);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setVerifyResult(null);
    setUseCustomPat(false);
    setToken('');
    setAuthConfigMsg(null);
    void refreshGithubStatus();
  }, [open, refreshGithubStatus]);

  if (!open) return null;

  const handleVerifyGithub = async () => {
    setVerifying(true);
    try {
      const res = await api.verifyGithubConnection({
        token: !githubStatus?.envTokenConfigured || useCustomPat ? token.trim() || undefined : undefined,
        org: mode === 'github-create' ? org.trim() || undefined : undefined,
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
    setError(null);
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
      await refreshGithubStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Configuration GitHub App échouée');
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
      await refreshGithubStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suppression GitHub App échouée');
    } finally {
      setSavingAuthConfig(false);
    }
  };

  const handleSaveGlobalPat = async () => {
    if (!globalPatInput.trim()) return;
    setAuthConfigMsg(null);
    setError(null);
    setSavingAuthConfig(true);
    try {
      const res = await api.saveGlobalGithubPat(globalPatInput.trim());
      setVerifyResult(res);
      setGlobalPatInput('');
      setAuthConfigMsg('PAT global enregistré chiffré (AES-256-GCM).');
      await refreshGithubStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement PAT impossible');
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
      await refreshGithubStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suppression PAT impossible');
    } finally {
      setSavingAuthConfig(false);
    }
  };

  const handleSaveDefaultOrg = async () => {
    if (!defaultOrgInput.trim()) return;
    setAuthConfigMsg(null);
    setError(null);
    setSavingAuthConfig(true);
    try {
      const res = await api.saveDefaultGithubOrg(defaultOrgInput.trim());
      if (res.verify) setVerifyResult(res.verify);
      setOrg(res.defaultOrg);
      setAuthConfigMsg(`Organisation par défaut liée : @${res.defaultOrg}`);
      await refreshGithubStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement organisation impossible');
    } finally {
      setSavingAuthConfig(false);
    }
  };

  const handleDeleteDefaultOrg = async () => {
    setAuthConfigMsg(null);
    setError(null);
    setSavingAuthConfig(true);
    try {
      await api.deleteDefaultGithubOrg();
      setDefaultOrgInput('');
      setAuthConfigMsg('Organisation par défaut retirée.');
      await refreshGithubStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suppression organisation impossible');
    } finally {
      setSavingAuthConfig(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const effectiveToken =
        !githubStatus?.envTokenConfigured || useCustomPat ? token.trim() || undefined : undefined;
      await onSubmit({
        mode,
        name: name.trim() || undefined,
        remoteUrl: mode === 'github' ? remoteUrl.trim() : undefined,
        githubRepoName: mode === 'github-create' ? githubRepoName.trim() : undefined,
        description: mode === 'github-create' ? description.trim() || undefined : undefined,
        privateRepo: mode === 'github-create' ? privateRepo : undefined,
        org: mode === 'github-create' ? org.trim() || undefined : undefined,
        branch: branch.trim() || undefined,
        token: effectiveToken,
      });
      setGithubRepoName('');
      setDescription('');
      setName('');
      setOrg('');
      setRemoteUrl('');
      setToken('');
      setUseCustomPat(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création');
    } finally {
      setSubmitting(false);
    }
  };

  const slugPreview = (githubRepoName || name || 'mon-projet')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'mon-projet';

  const displayedCapabilities = verifyResult?.capabilities || githubStatus?.capabilities || [];
  const displayedMissing = verifyResult?.missingCapabilities || githubStatus?.missingCapabilities || [];
  const activeAuthMode = verifyResult?.authMode || githubStatus?.authMode || 'none';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between sticky top-0 bg-white dark:bg-[#0C121D] z-10">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Connecter ou créer un dépôt
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} autoComplete="off" className="p-5 space-y-4">
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('github-create')}
              className={`min-h-[38px] px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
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
              className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'github'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Cloner un dépôt
            </button>
            <button
              type="button"
              onClick={() => setMode('sandbox')}
              className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                mode === 'sandbox'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Sandbox local
            </button>
          </div>

          {mode !== 'sandbox' && (
            <div className="space-y-2">
              {isSecOpsLead ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/50 rounded-lg px-3 py-2">
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>
                        {githubStatus?.githubAppConfigured
                          ? `GitHub App active${githubStatus.appSlug ? ` (${githubStatus.appSlug})` : ''}`
                          : githubStatus?.envTokenConfigured
                          ? `Authentification active${githubStatus.githubUsername ? ` (@${githubStatus.githubUsername})` : ''}`
                          : 'Aucune authentification GitHub configurée'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-[#0C121D] border border-emerald-300/70 dark:border-emerald-800 text-[10px] font-mono">
                        {AUTH_MODE_LABELS[activeAuthMode] || activeAuthMode}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {onOpenOrgWizard && (
                      <button
                        type="button"
                        onClick={onOpenOrgWizard}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-700 dark:text-cyan-300 hover:underline cursor-pointer"
                      >
                        <Building2 className="w-3 h-3" />
                        Assistant Org
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowAuthConfig((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:underline cursor-pointer"
                    >
                      <KeyRound className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                      {showAuthConfig ? 'Masquer App / PAT' : 'Configurer App / PAT'}
                    </button>
                    {githubStatus?.envTokenConfigured && (
                      <button
                        type="button"
                        onClick={() => {
                          setUseCustomPat((v) => !v);
                          setToken('');
                        }}
                        className="text-[11px] font-semibold text-cyan-700 dark:text-cyan-300 hover:underline cursor-pointer"
                      >
                        {useCustomPat ? 'Utiliser config serveur' : 'Autre PAT'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={verifying}
                      onClick={handleVerifyGithub}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-[#0C121D] text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      <ShieldCheck className="w-3 h-3 text-cyan-600 dark:text-cyan-400" />
                      <span>{verifying ? 'Test...' : 'Tester'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div
                  className={`flex items-center gap-2 text-xs rounded-lg px-3 py-2.5 border ${
                    githubStatus?.envTokenConfigured
                      ? 'bg-emerald-50/70 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-900/50 text-emerald-800 dark:text-emerald-200'
                      : 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-200 dark:border-amber-900/50 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  {githubStatus?.envTokenConfigured ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        Publication directe prête
                        {githubStatus.defaultOrg ? (
                          <>
                            {' '}vers l’organisation <strong>{githubStatus.defaultOrg}</strong>
                          </>
                        ) : (
                          ' sur GitHub'
                        )}{' '}
                        — aucun réglage technique requis.
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>
                        La publication GitHub n’est pas encore activée par le Responsable SecOps. Vous pouvez créer un projet en mode <strong>Sandbox local</strong>.
                      </span>
                    </>
                  )}
                </div>
              )}

              {isSecOpsLead && displayedCapabilities.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                  {displayedCapabilities.map((cap) => (
                    <span
                      key={cap.capability}
                      title={cap.detail}
                      className={`px-2 py-0.5 rounded border ${
                        cap.status === 'granted'
                          ? 'border-emerald-300 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                          : cap.status === 'missing'
                          ? 'border-red-300 dark:border-red-900 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                          : 'border-amber-300 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {cap.label}: {cap.status === 'granted' ? 'OK' : cap.status === 'missing' ? 'MANQUANT' : 'N/C'}
                    </span>
                  ))}
                </div>
              )}

              {isSecOpsLead && displayedMissing.length > 0 && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/30 text-[11px] text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Droits manquants détectés : <strong>{displayedMissing.join(', ')}</strong>. Sans le droit{' '}
                    <code>Workflows</code> (scope <code>workflow</code> sur PAT classique), l’envoi de{' '}
                    <code>.github/workflows/</code> sera refusé par GitHub.
                  </span>
                </div>
              )}

              {showAuthConfig && isSecOpsLead && (
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-[#06090F] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                      GitHub App (recommandé, jetons éphémères 1h) &amp; PAT chiffré AES-256-GCM
                    </span>
                    {githubStatus?.githubAppConfigured && (
                      <button
                        type="button"
                        disabled={savingAuthConfig}
                        onClick={handleDeleteGithubApp}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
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
                      placeholder="GitHub App ID (ex: 1048291)"
                      className="px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                    />
                    <input
                      type="text"
                      value={installationId}
                      onChange={(e) => setInstallationId(e.target.value)}
                      placeholder="Installation ID (ex: 58392011)"
                      className="px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                    />
                  </div>
                  <textarea
                    rows={3}
                    value={privateKeyPem}
                    onChange={(e) => setPrivateKeyPem(e.target.value)}
                    placeholder="-----BEGIN RSA PRIVATE KEY----- (chiffrée AES-256-GCM sur disque, jamais renvoyée)"
                    className="w-full px-2.5 py-1.5 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                  />
                  <div className="flex flex-wrap gap-2 items-center">
                    <input
                      type="password"
                      value={webhookSecret}
                      onChange={(e) => setWebhookSecret(e.target.value)}
                      placeholder="Webhook secret (optionnel)"
                      className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                    />
                    <button
                      type="button"
                      disabled={savingAuthConfig || !appId.trim() || !installationId.trim() || !privateKeyPem.trim()}
                      onClick={handleSaveGithubApp}
                      className="px-3 py-1.5 text-[11px] font-semibold rounded bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                    >
                      {savingAuthConfig ? 'Validation...' : 'Enregistrer GitHub App'}
                    </button>
                  </div>

                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-2 items-center">
                    <input
                      type="password"
                      value={globalPatInput}
                      onChange={(e) => setGlobalPatInput(e.target.value)}
                      placeholder="Solution de repli : PAT fine-grained ou classique (chiffré sur disque)"
                      className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                    />
                    <button
                      type="button"
                      disabled={savingAuthConfig || !globalPatInput.trim()}
                      onClick={handleSaveGlobalPat}
                      className="px-3 py-1.5 text-[11px] font-semibold rounded border border-slate-300 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      Sauver PAT chiffré
                    </button>
                    {githubStatus?.globalPatStored && (
                      <button
                        type="button"
                        disabled={savingAuthConfig}
                        onClick={handleDeleteGlobalPat}
                        className="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                      >
                        Effacer PAT
                      </button>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      Organisation GitHub par défaut (tous les nouveaux projets)
                    </div>
                    <div className="flex flex-wrap gap-2 items-center">
                      <input
                        type="text"
                        value={defaultOrgInput}
                        onChange={(e) => setDefaultOrgInput(e.target.value)}
                        placeholder="ex: Cellule-dev-wa16"
                        className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                      />
                      <button
                        type="button"
                        disabled={savingAuthConfig || !defaultOrgInput.trim()}
                        onClick={handleSaveDefaultOrg}
                        className="px-3 py-1.5 text-[11px] font-semibold rounded bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                      >
                        Lier l’organisation
                      </button>
                      {githubStatus?.defaultOrg && (
                        <button
                          type="button"
                          disabled={savingAuthConfig}
                          onClick={handleDeleteDefaultOrg}
                          className="text-[11px] font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                        >
                          Retirer
                        </button>
                      )}
                    </div>
                  </div>
                  {authConfigMsg && (
                    <div className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                      {authConfigMsg}
                    </div>
                  )}
                </div>
              )}

              {verifyResult && (
                <div
                  className={`px-3 py-2 rounded-lg border text-[11px] font-mono ${
                    verifyResult.valid && verifyResult.orgAccessible !== false
                      ? 'border-emerald-300 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-200'
                      : 'border-red-300 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20 text-red-800 dark:text-red-200'
                  }`}
                >
                  {verifyResult.message}
                  {verifyResult.rateLimit ? ` · Quota API: ${verifyResult.rateLimit.remaining}/${verifyResult.rateLimit.limit}` : ''}
                </div>
              )}
            </div>
          )}

          {mode === 'github-create' ? (
            <>
              <div className={`grid grid-cols-1 ${isSecOpsLead ? 'sm:grid-cols-2' : ''} gap-3`}>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {isSecOpsLead ? 'Nom du nouveau dépôt GitHub *' : 'Nom du projet *'}
                  </label>
                  <input
                    type="text"
                    name="add_repo_gh_slug"
                    autoComplete="off"
                    data-lpignore="true"
                    required
                    value={githubRepoName}
                    onChange={(e) => setGithubRepoName(e.target.value)}
                    placeholder="api-portail-alger"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                  {!isSecOpsLead && githubStatus?.defaultOrg && (
                    <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      Création dans : <strong className="text-cyan-600 dark:text-cyan-400">{githubStatus.defaultOrg}</strong>/
                      {(githubRepoName.trim() || 'mon-projet')
                        .toLowerCase()
                        .replace(/[^a-z0-9._-]+/g, '-')
                        .replace(/^-+|-+$/g, '')}
                    </div>
                  )}
                </div>
                {isSecOpsLead && (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Organisation GitHub (optionnel)
                    </label>
                    <input
                      type="text"
                      name="add_repo_gh_org"
                      autoComplete="off"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      value={org}
                      onChange={(e) => setOrg(e.target.value)}
                      placeholder={
                        githubStatus?.defaultOrg
                          ? `Défaut : ${githubStatus.defaultOrg}`
                          : githubStatus?.githubUsername
                            ? `Vide = compte perso (@${githubStatus.githubUsername})`
                            : 'Vide = compte personnel'
                      }
                      className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                    />
                    {githubStatus?.defaultOrg && (
                      <div className="mt-1 text-[10px] font-mono text-cyan-600 dark:text-cyan-400">
                        Organisation par défaut liée : <strong>{githubStatus.defaultOrg}</strong>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Nom affiché local (optionnel)
                  </label>
                  <input
                    type="text"
                    name="add_repo_local_name"
                    autoComplete="off"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Portail Citoyen"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Visibilité &amp; branche
                  </label>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setPrivateRepo((p) => !p)}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                        privateRepo
                          ? 'border-cyan-500/40 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {privateRepo ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                      {privateRepo ? 'Privé' : 'Public'}
                    </button>
                    <input
                      type="text"
                      name="add_repo_gh_branch"
                      autoComplete="off"
                      value={branch}
                      onChange={(e) => setBranch(e.target.value)}
                      placeholder="main"
                      className="flex-1 min-w-0 px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Description du dépôt (optionnel)
                </label>
                <input
                  type="text"
                  name="add_repo_gh_desc"
                  autoComplete="off"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Service géré par SecOps & Git Sync — Wilaya d'Alger"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                />
              </div>

              {isSecOpsLead && (!githubStatus?.envTokenConfigured || useCustomPat) && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Jeton GitHub (PAT avec scope <code>repo</code> — mémoire serveur uniquement)
                  </label>
                  <input
                    type="password"
                    name="add_repo_gh_pat"
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    required={!githubStatus?.envTokenConfigured}
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="github_pat_... ou ghp_..."
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
            </>
          ) : mode === 'github' ? (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  URL ou raccourci GitHub (HTTPS, SSH ou <code>utilisateur/depot</code>)
                </label>
                <input
                  type="text"
                  name="add_repo_clone_url"
                  autoComplete="off"
                  required
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                  placeholder="https://github.com/ademoo077/mon-depot ou ademoo077/mon-depot"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Nom affiché (optionnel)
                  </label>
                  <input
                    type="text"
                    name="add_repo_clone_name"
                    autoComplete="off"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Mon app déployée"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Branche (optionnel)
                  </label>
                  <input
                    type="text"
                    name="add_repo_clone_branch"
                    autoComplete="off"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="main"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              {isSecOpsLead && (!githubStatus?.envTokenConfigured || useCustomPat) && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Jeton GitHub (PAT — conservé uniquement en mémoire serveur)
                  </label>
                  <input
                    type="password"
                    name="add_repo_clone_pat"
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="Optionnel pour dépôts publics, requis pour Push / privé"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                </div>
              )}
            </>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Nom du projet Sandbox
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="api-production"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          {isSecOpsLead && (
            <div className="px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] text-[11px] font-mono text-slate-600 dark:text-slate-400">
              Emplacement serveur :{' '}
              <span className="text-cyan-700 dark:text-cyan-400">
                .git-sync-workspaces/{slugPreview}/
              </span>
            </div>
          )}

          {error && (
            <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
            >
              {submitting
                ? 'Initialisation...'
                : mode === 'github-create'
                ? isSecOpsLead
                  ? 'Créer sur GitHub et connecter'
                  : 'Créer & publier sur GitHub'
                : isSecOpsLead
                ? 'Connecter le dépôt'
                : 'Ajouter le projet'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
