import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderGit2,
  KeyRound,
  Lock,
  Network,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import { useLanguage } from '../i18n/language';
import type { GithubConfigStatus, GithubVerifyResult, OperatorRole } from '../types';

interface GithubOrgWizardModalProps {
  open: boolean;
  userRole?: OperatorRole;
  initialStatus?: GithubConfigStatus | null;
  onClose: () => void;
  onLinked?: () => Promise<void> | void;
  onRepoCreated?: (repoId: string, repoName: string) => Promise<void> | void;
  onNotify?: (message: string, isError?: boolean) => void;
}

type WizardStep = 1 | 2 | 3 | 4;
type AuthChoice = 'github-app' | 'pat';

function cleanOrgSlug(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/^@/, '')
    .split('/')[0]
    .trim();
}

export function GithubOrgWizardModal({
  open,
  userRole,
  initialStatus,
  onClose,
  onLinked,
  onRepoCreated,
  onNotify,
}: GithubOrgWizardModalProps) {
  const { lang } = useLanguage();
  const isAr = lang === 'ar';
  const isSecOpsLead = !userRole || userRole === 'secops-lead';

  const [step, setStep] = useState<WizardStep>(1);
  const [status, setStatus] = useState<GithubConfigStatus | null>(initialStatus || null);
  const [orgName, setOrgName] = useState('');
  const [lanMode, setLanMode] = useState(true);
  const [authChoice, setAuthChoice] = useState<AuthChoice>('github-app');

  // Auth form fields
  const [appId, setAppId] = useState('');
  const [installationId, setInstallationId] = useState('');
  const [privateKeyPem, setPrivateKeyPem] = useState('');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [patToken, setPatToken] = useState('');

  // Status & verification
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<GithubVerifyResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Step 4: Quick repo creation
  const [repoName, setRepoName] = useState('');
  const [repoDescription, setRepoDescription] = useState('');
  const [repoPrivate, setRepoPrivate] = useState(true);
  const [createdRepoUrl, setCreatedRepoUrl] = useState<string | null>(null);

  const normalizedOrg = cleanOrgSlug(orgName);
  const suggestedAppName = normalizedOrg
    ? `${normalizedOrg.toLowerCase().replace(/[^a-z0-9-]+/g, '-')}-secops`
    : 'cellule-secops-sync';
  const homepageUrl = normalizedOrg ? `https://github.com/${normalizedOrg}` : 'https://github.com';
  const newAppUrl = normalizedOrg
    ? `https://github.com/organizations/${encodeURIComponent(normalizedOrg)}/settings/apps/new`
    : 'https://github.com/settings/apps/new';
  const classicPatUrl = 'https://github.com/settings/tokens/new';

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setError(null);
    setInfoMsg(null);
    setVerifyResult(null);
    setCreatedRepoUrl(null);
    setPrivateKeyPem('');
    setWebhookSecret('');
    setPatToken('');
    setRepoName('');
    setRepoDescription('');

    let active = true;
    api
      .getGithubStatus()
      .then((res) => {
        if (!active) return;
        setStatus(res);
        setOrgName((prev) => prev || res.defaultOrg || res.orgs?.[0] || '');
        if (res.githubAppConfigured) {
          setAuthChoice('github-app');
        } else if (res.globalPatStored) {
          setAuthChoice('pat');
        }
      })
      .catch(() => {
        if (active) setStatus(initialStatus || null);
      });
    return () => {
      active = false;
    };
  }, [open, initialStatus]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      setError(isAr ? 'تعذر النسخ إلى الحافظة.' : 'Impossible de copier dans le presse-papiers.');
    }
  };

  const handleSaveAuth = async () => {
    setError(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      if (authChoice === 'github-app') {
        if (!appId.trim() || !installationId.trim() || !privateKeyPem.trim()) {
          throw new Error(
            isAr
              ? 'يرجى إدخال App ID و Installation ID والمفتاح الخاص (.pem).'
              : 'Renseignez App ID, Installation ID et la clé privée (.pem).'
          );
        }
        const res = await api.saveGithubAppConfig({
          appId: appId.trim(),
          installationId: installationId.trim(),
          privateKeyPem: privateKeyPem.trim(),
          webhookSecret: !lanMode && webhookSecret.trim() ? webhookSecret.trim() : undefined,
        });
        setVerifyResult(res);
        setPrivateKeyPem('');
        setWebhookSecret('');
        setInfoMsg(
          isAr
            ? 'تم حفظ GitHub App وتشفيرها بنجاح.'
            : 'GitHub App enregistrée et chiffrée (AES-256-GCM).'
        );
      } else {
        if (!patToken.trim()) {
          throw new Error(isAr ? 'يرجى إدخال رمز PAT.' : 'Saisissez un jeton GitHub PAT.');
        }
        const res = await api.saveGlobalGithubPat(patToken.trim());
        setVerifyResult(res);
        setPatToken('');
        setInfoMsg(
          isAr
            ? 'تم حفظ رمز PAT وتشفيره بنجاح.'
            : 'Jeton PAT enregistré et chiffré (AES-256-GCM).'
        );
      }
      const nextStatus = await api.getGithubStatus().catch(() => null);
      if (nextStatus) setStatus(nextStatus);
      await onLinked?.();
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'فشل الحفظ.' : 'Échec de l’enregistrement.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyAndLinkOrg = async () => {
    if (!normalizedOrg) {
      setError(isAr ? 'أدخل اسم المنظمة أولاً.' : 'Indiquez le nom de l’organisation GitHub.');
      return;
    }
    setError(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      const saved = await api.saveDefaultGithubOrg(normalizedOrg);
      let v = saved.verify;
      if (!v) {
        v = await api.verifyGithubConnection({ org: normalizedOrg });
      }
      setVerifyResult(v);
      const nextStatus = await api.getGithubStatus().catch(() => null);
      if (nextStatus) setStatus(nextStatus);
      await onLinked?.();
      setInfoMsg(
        isAr
          ? `تم ربط المنظمة @${saved.defaultOrg} كمنظمة افتراضية.`
          : `Organisation @${saved.defaultOrg} liée par défaut pour tous les nouveaux projets.`
      );
      onNotify?.(
        isAr
          ? `تم ربط المنظمة ${saved.defaultOrg}.`
          : `Organisation GitHub liée : ${saved.defaultOrg}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'فشل ربط المنظمة.' : 'Impossible de lier l’organisation.');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlinkOrg = async () => {
    setError(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      await api.deleteDefaultGithubOrg();
      const nextStatus = await api.getGithubStatus().catch(() => null);
      if (nextStatus) setStatus(nextStatus);
      await onLinked?.();
      setInfoMsg(isAr ? 'تم فك ربط المنظمة الافتراضية.' : 'Organisation par défaut retirée.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur suppression organisation');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateFirstRepo = async () => {
    const cleanRepo = repoName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!cleanRepo) {
      setError(isAr ? 'أدخل اسم المستودع.' : 'Saisissez un nom de dépôt valide.');
      return;
    }
    setError(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      const { repo } = await api.addRepo({
        mode: 'github-create',
        githubRepoName: cleanRepo,
        org: normalizedOrg || status?.defaultOrg || undefined,
        description: repoDescription.trim() || undefined,
        privateRepo: repoPrivate,
      });
      setCreatedRepoUrl(
        repo.repo.githubOwnerRepo ? `https://github.com/${repo.repo.githubOwnerRepo}` : null
      );
      setInfoMsg(
        isAr
          ? `تم إنشاء المستودع ${repo.repo.githubOwnerRepo || cleanRepo} وإضافته إلى المنصة.`
          : `Dépôt ${repo.repo.githubOwnerRepo || cleanRepo} créé et ajouté à la console.`
      );
      onNotify?.(
        isAr
          ? `تم إنشاء ${repo.repo.name} بنجاح.`
          : `Dépôt ${repo.repo.name} créé sur GitHub et prêt en local.`
      );
      await onRepoCreated?.(repo.repo.id, repo.repo.name);
      await onLinked?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : isAr ? 'فشل إنشاء المستودع.' : 'Création du dépôt impossible.');
    } finally {
      setBusy(false);
    }
  };

  const steps: Array<{ id: WizardStep; label: string }> = [
    { id: 1, label: isAr ? 'المنظمة' : 'Organisation' },
    { id: 2, label: isAr ? 'المصادقة' : 'App / PAT' },
    { id: 3, label: isAr ? 'التحقق والربط' : 'Vérification' },
    { id: 4, label: isAr ? 'أول مستودع' : '1er dépôt' },
  ];

  const authReady = Boolean(
    status?.envTokenConfigured || status?.githubAppConfigured || status?.globalPatStored
  );

  const displayedCapabilities = verifyResult?.capabilities || status?.capabilities || [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="org-wizard-title"
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0C121D]/95 backdrop-blur">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 shrink-0">
              <Building2 className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
            </div>
            <div className="min-w-0">
              <h2
                id="org-wizard-title"
                className="font-display text-base font-bold text-slate-900 dark:text-slate-100 truncate"
              >
                {isAr
                  ? 'معالج ربط منظمة GitHub'
                  : 'Assistant de liaison — Organisation GitHub'}
              </h2>
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {isAr
                  ? 'إعداد سريع للشبكة المحلية وإنشاء المستودعات مباشرة'
                  : 'Configuration rapide (LAN / local) · Création directe de dépôts'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Fermer'}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Stepper */}
        <div className="px-5 pt-4 pb-3 border-b border-slate-200/80 dark:border-slate-800/80">
          <div className="grid grid-cols-4 gap-2">
            {steps.map((s) => {
              const active = step === s.id;
              const done = step > s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep(s.id);
                  }}
                  className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-start transition-colors cursor-pointer ${
                    active
                      ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                      : done
                      ? 'border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                  }`}
                >
                  <span
                    className={`flex items-center justify-center w-5 h-5 rounded-full text-[10px] font-bold shrink-0 ${
                      active
                        ? 'bg-cyan-600 text-white'
                        : done
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {done ? <Check className="w-3 h-3" /> : s.id}
                  </span>
                  <span className="text-[11px] font-semibold truncate">{s.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          {!isSecOpsLead && (
            <div className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-300 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/25 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                {isAr
                  ? 'تسجيل GitHub App أو PAT أو المنظمة الافتراضية مخصص لمسؤول SecOps.'
                  : 'L’enregistrement de la GitHub App, du PAT ou de l’organisation par défaut est réservé au Responsable SecOps.'}
              </span>
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/25 text-xs text-red-700 dark:text-red-300">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {infoMsg && (
            <div className="flex items-start gap-2 p-3 rounded-xl border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50/80 dark:bg-emerald-950/25 text-xs text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {/* STEP 1: Organization & LAN Mode */}
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
                  {isAr ? 'اسم منظمة GitHub (أو رابطها)' : 'Nom de l’organisation GitHub (ou URL)'}
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={orgName}
                    onChange={(e) => setOrgName(e.target.value)}
                    placeholder="ex: Cellule-dev-wa16"
                    className="flex-1 px-3 py-2.5 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                  {normalizedOrg && (
                    <a
                      href={`https://github.com/${encodeURIComponent(normalizedOrg)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      GitHub
                    </a>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  <span>
                    {normalizedOrg
                      ? `github.com/${normalizedOrg}/<vos-projets>`
                      : isAr
                      ? 'سيتم إنشاء المشاريع داخل هذه المنظمة.'
                      : 'Les nouveaux dépôts seront créés dans cette organisation.'}
                  </span>
                  {status?.defaultOrg && (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      {isAr ? `المرتبطة حالياً: @${status.defaultOrg}` : `Actuellement liée : @${status.defaultOrg}`}
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setLanMode((v) => !v)}
                className={`w-full flex items-start gap-3 p-3.5 rounded-xl border text-start transition-colors cursor-pointer ${
                  lanMode
                    ? 'border-cyan-500/50 bg-cyan-50/70 dark:bg-cyan-950/25'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#06090F]'
                }`}
              >
                <Network
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    lanMode ? 'text-cyan-600 dark:text-cyan-400' : 'text-slate-400'
                  }`}
                />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {isAr
                        ? 'وضع الشبكة المحلية (LAN / بدون Webhook عام)'
                        : 'Mode réseau local (LAN / sans webhook public)'}
                    </span>
                    <span
                      className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded ${
                        lanMode
                          ? 'bg-cyan-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {lanMode ? (isAr ? 'مفعل' : 'ACTIF') : isAr ? 'معطل' : 'OFF'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                    {isAr
                      ? 'الاتصال يخرج من الخادم المحلي نحو api.github.com عبر HTTPS (443). عطّل Webhook عند إنشاء GitHub App.'
                      : 'Tout passe en sortant vers api.github.com (HTTPS 443). Décochez « Active » dans la section Webhook sur GitHub ; la synchro se fait via Fetch/Pull/Push/Sync.'}
                  </p>
                </div>
              </button>

              {status?.defaultOrg && isSecOpsLead && (
                <div className="flex items-center justify-between px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px]">
                  <span className="text-slate-600 dark:text-slate-300 font-mono">
                    {isAr ? `المنظمة الافتراضية: ${status.defaultOrg}` : `Organisation par défaut : ${status.defaultOrg}`}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleUnlinkOrg}
                    className="inline-flex items-center gap-1 font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    {isAr ? 'إلغاء الربط' : 'Retirer'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: Auth setup (GitHub App or PAT) */}
          {step === 2 && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setAuthChoice('github-app');
                    setError(null);
                  }}
                  className={`p-3 rounded-xl border text-start transition-colors cursor-pointer ${
                    authChoice === 'github-app'
                      ? 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/30'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      GitHub App
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {isAr
                      ? 'موصى به · رموز مؤقتة ساعة واحدة'
                      : 'Recommandé · Jetons éphémères 1h'}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthChoice('pat');
                    setError(null);
                  }}
                  className={`p-3 rounded-xl border text-start transition-colors cursor-pointer ${
                    authChoice === 'pat'
                      ? 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/30'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900/50'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <KeyRound className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                    <span className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      PAT (Token)
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {isAr ? 'الأسرع · نطاق repo + workflow' : 'Plus rapide · Scopes repo + workflow'}
                  </p>
                </button>
              </div>

              {authChoice === 'github-app' ? (
                <div className="space-y-3">
                  {/* Copyable cheat-sheet */}
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] space-y-2 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        {isAr ? 'إعداد سريع على GitHub:' : 'Valeurs prêtes à copier sur GitHub :'}
                      </span>
                      <a
                        href={newAppUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-cyan-600 dark:text-cyan-400 hover:underline"
                      >
                        {isAr ? 'إنشاء GitHub App' : 'Ouvrir Create GitHub App'}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono">
                      {[
                        { key: 'appName', label: 'App name', val: suggestedAppName },
                        { key: 'home', label: 'Homepage URL', val: homepageUrl },
                      ].map((row) => (
                        <div
                          key={row.key}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-white dark:bg-[#0C121D] border border-slate-200 dark:border-slate-800"
                        >
                          <div className="min-w-0">
                            <div className="text-[10px] text-slate-400">{row.label}</div>
                            <div className="truncate text-slate-800 dark:text-slate-200">{row.val}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyValue(row.key, row.val)}
                            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer shrink-0"
                            title={isAr ? 'نسخ' : 'Copier'}
                          >
                            {copiedKey === row.key ? (
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                      <strong>Repository permissions</strong> → <code className="text-cyan-600 dark:text-cyan-400">Read and write</code> :{' '}
                      <strong>Administration, Contents, Workflows, Secrets</strong>
                      {!lanMode ? <>, <strong>Webhooks</strong></> : null}.{' '}
                      {lanMode
                        ? isAr
                          ? 'Webhook: عطّل خيار Active.'
                          : 'Webhook : décochez Active.'
                        : null}{' '}
                      {isAr
                        ? 'ثم أنشئ مفتاحاً خاصاً (.pem) وثبّت التطبيق على المنظمة.'
                        : 'Puis générez la clé privée (.pem) et installez l’app sur l’organisation.'}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        GitHub App ID
                      </label>
                      <input
                        type="text"
                        value={appId}
                        onChange={(e) => setAppId(e.target.value)}
                        placeholder="ex: 1048291"
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        Installation ID
                      </label>
                      <input
                        type="text"
                        value={installationId}
                        onChange={(e) => setInstallationId(e.target.value)}
                        placeholder="ex: 58392011"
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      {isAr ? 'المفتاح الخاص (PEM)' : 'Clé privée PEM (chiffrée AES-256-GCM)'}
                    </label>
                    <textarea
                      rows={4}
                      value={privateKeyPem}
                      onChange={(e) => setPrivateKeyPem(e.target.value)}
                      placeholder="-----BEGIN RSA PRIVATE KEY-----"
                      className="w-full px-3 py-2 text-[11px] font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                    />
                  </div>

                  {!lanMode && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                        {isAr ? 'سر Webhook (اختياري)' : 'Webhook secret (optionnel)'}
                      </label>
                      <input
                        type="password"
                        value={webhookSecret}
                        onChange={(e) => setWebhookSecret(e.target.value)}
                        placeholder="Secret HMAC-SHA256"
                        className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                      />
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] space-y-2 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        {isAr ? 'أنشئ PAT كلاسيك بالنطاقات التالية:' : 'Scopes requis pour un PAT classique :'}
                      </span>
                      <a
                        href={classicPatUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-cyan-600 dark:text-cyan-400 hover:underline"
                      >
                        {isAr ? 'فتح GitHub Tokens' : 'Créer un PAT'}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <div className="flex flex-wrap gap-1.5 font-mono">
                      {['repo', 'workflow'].map((sc) => (
                        <span
                          key={sc}
                          className="px-2 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-cyan-700 dark:text-cyan-300"
                        >
                          {sc}
                        </span>
                      ))}
                      <span className="px-2 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                        delete_repo ({isAr ? 'اختياري' : 'optionnel'})
                      </span>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      {isAr ? 'رمز GitHub PAT (مشفر محلياً)' : 'Jeton GitHub PAT (chiffré AES-256-GCM)'}
                    </label>
                    <input
                      type="password"
                      value={patToken}
                      onChange={(e) => setPatToken(e.target.value)}
                      placeholder="ghp_... ou github_pat_..."
                      autoComplete="new-password"
                      className="w-full px-3 py-2.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                    />
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                {authReady && (
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                  >
                    {isAr ? 'المصادقة مفعلة — تخطي إلى التحقق' : 'Auth déjà active — passer à la vérification'}
                  </button>
                )}
                {isSecOpsLead && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleSaveAuth}
                    className="ms-auto inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {busy
                      ? isAr
                        ? 'جارٍ التحقق...'
                        : 'Validation...'
                      : authChoice === 'github-app'
                      ? isAr
                        ? 'حفظ GitHub App'
                        : 'Enregistrer GitHub App'
                      : isAr
                      ? 'حفظ PAT المشفر'
                      : 'Enregistrer le PAT'}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* STEP 3: Verify & Bind Default Org */}
          {step === 3 && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {isAr ? 'المنظمة المستهدفة' : 'Organisation cible'}
                    </div>
                    <div className="text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
                      {normalizedOrg ? `github.com/${normalizedOrg}` : isAr ? 'غير محددة' : 'Non renseignée'}
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 text-[10px] font-mono font-bold rounded border ${
                      authReady
                        ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                        : 'border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {authReady
                      ? status?.githubAppConfigured
                        ? 'GITHUB APP ACTIVE'
                        : 'PAT ACTIF'
                      : isAr
                      ? 'لا توجد مصادقة'
                      : 'AUCUN ACCÈS CONFIGURÉ'}
                  </span>
                </div>

                {displayedCapabilities.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {displayedCapabilities.map((cap) => (
                      <span
                        key={cap.capability}
                        title={cap.detail}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded border ${
                          cap.status === 'granted'
                            ? 'border-emerald-300 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                            : 'border-amber-300 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {cap.status === 'granted' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <AlertTriangle className="w-3 h-3" />
                        )}
                        {cap.label}
                      </span>
                    ))}
                  </div>
                )}

                {verifyResult && (
                  <div className="text-[11px] font-mono text-slate-700 dark:text-slate-300 pt-1">
                    {verifyResult.message}
                    {verifyResult.rateLimit
                      ? ` · Quota API: ${verifyResult.rateLimit.remaining}/${verifyResult.rateLimit.limit}`
                      : ''}
                  </div>
                )}
              </div>

              {isSecOpsLead && (
                <button
                  type="button"
                  disabled={busy || !normalizedOrg}
                  onClick={handleVerifyAndLinkOrg}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  <Building2 className="w-4 h-4" />
                  {busy
                    ? isAr
                      ? 'جارٍ التحقق والربط...'
                      : 'Vérification & liaison...'
                    : isAr
                    ? `التحقق وربط @${normalizedOrg || '...'} كمنظمة افتراضية`
                    : `Vérifier et lier @${normalizedOrg || '...'} par défaut`}
                </button>
              )}

              {status?.defaultOrg && (
                <div className="flex items-center justify-between gap-2 p-3 rounded-xl border border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/20 text-xs text-emerald-800 dark:text-emerald-200">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>
                      {isAr
                        ? `كل المشاريع الجديدة ستُنشأ مباشرة في @${status.defaultOrg}.`
                        : `Tous les nouveaux projets seront créés directement dans @${status.defaultOrg}.`}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 4: Create First Repo Directly */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-xs font-mono text-slate-700 dark:text-slate-300">
                {isAr ? 'الهدف:' : 'Cible :'}{' '}
                <strong className="text-cyan-600 dark:text-cyan-400">
                  github.com/{normalizedOrg || status?.defaultOrg || status?.githubUsername || 'compte'}/
                  {repoName
                    .trim()
                    .toLowerCase()
                    .replace(/[^a-z0-9._-]+/g, '-')
                    .replace(/^-+|-+$/g, '') || 'nouveau-projet'}
                </strong>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    {isAr ? 'اسم المستودع الجديد' : 'Nom du nouveau dépôt'}
                  </label>
                  <input
                    type="text"
                    value={repoName}
                    onChange={(e) => setRepoName(e.target.value)}
                    placeholder="ex: api-portail-alger"
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    {isAr ? 'الخصوصية' : 'Visibilité'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setRepoPrivate((p) => !p)}
                    className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border cursor-pointer ${
                      repoPrivate
                        ? 'border-cyan-500/40 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {repoPrivate ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                    {repoPrivate ? (isAr ? 'خاص' : 'Privé') : isAr ? 'عام' : 'Public'}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  {isAr ? 'الوصف (اختياري)' : 'Description (optionnel)'}
                </label>
                <input
                  type="text"
                  value={repoDescription}
                  onChange={(e) => setRepoDescription(e.target.value)}
                  placeholder={isAr ? 'خدمة خلفية - ولاية الجزائر' : "Service backend — Wilaya d'Alger"}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                />
              </div>

              {createdRepoUrl ? (
                <a
                  href={createdRepoUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  <ExternalLink className="w-4 h-4" />
                  {isAr ? 'فتح المستودع على GitHub' : 'Ouvrir le dépôt sur GitHub'}
                </a>
              ) : (
                <button
                  type="button"
                  disabled={busy || !repoName.trim() || !authReady}
                  onClick={handleCreateFirstRepo}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  <FolderGit2 className="w-4 h-4" />
                  {busy
                    ? isAr
                      ? 'جارٍ الإنشاء...'
                      : 'Création sur GitHub...'
                    : isAr
                    ? 'إنشاء المستودع الآن'
                    : 'Créer le dépôt dans l’organisation'}
                </button>
              )}
              {!authReady && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  {isAr
                    ? 'يرجى إتمام الخطوة 2 (GitHub App أو PAT) أولاً قبل إنشاء المستودع.'
                    : 'Complétez d’abord l’étape 2 (GitHub App ou PAT) avant de créer un dépôt.'}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]/70">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => {
              setError(null);
              setStep((prev) => (prev > 1 ? ((prev - 1) as WizardStep) : 1));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {isAr ? 'السابق' : 'Précédent'}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
            >
              {isAr ? 'إغلاق' : 'Fermer'}
            </button>
            {step < 4 && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep((prev) => (prev < 4 ? ((prev + 1) as WizardStep) : 4));
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 cursor-pointer"
              >
                {isAr ? 'التالي' : 'Suivant'}
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
