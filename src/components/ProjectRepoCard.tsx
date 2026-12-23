import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  FolderInput,
  GitBranch,
  Globe,
  HardDrive,
  Monitor,
  Network,
  RefreshCw,
  Rocket,
  Server,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type {
  AppEnvironment,
  OperatorRole,
  PlatformDeploymentRecord,
  ProjectWithCounts,
  RepoKind,
  RepoStatusDetail,
} from '../types';
import { StackLogoSvg } from './StackLogoSvg';

interface ProjectRepoCardProps {
  detail: RepoStatusDetail;
  kind: RepoKind;
  projects: ProjectWithCounts[];
  currentProjectId: string;
  userRole: OperatorRole;
  isAr: boolean;
  activeEnv: AppEnvironment;
  lanServerHost?: string;
  deployment?: PlatformDeploymentRecord | null;
  onOpenRepo: (detail: RepoStatusDetail) => void;
  onDeployRepo?: (detail: RepoStatusDetail) => void;
  onMoveRepo: (repoId: string, targetProjectId: string) => Promise<void>;
  onDeleteRepo: (detail: RepoStatusDetail) => void;
  onPortFixed?: () => Promise<void>;
}

const TEMPLATE_LABELS: Record<string, string> = {
  'laravel-php': 'Laravel 13.44',
  'nestjs-node': 'NestJS 12.7',
  'python-fastapi': 'FastAPI 0.168',
  'java-springboot': 'Spring Boot 4.2',
  'go-microservice': 'Go 1.27',
  'nextjs-node': 'Next.js 16.5',
  'react-vite': 'React 19.3 / Vite',
  'vue-vite': 'Vue 3.5 / Vite',
  'angular-spa': 'Angular 21',
  'react-native': 'React Native 0.89 / Expo 58',
  'wordpress-hardened': 'WordPress 6.7',
  'postgres-redis': 'PostgreSQL + Redis',
};

const TEMPLATE_DEFAULT_PORTS: Record<string, number> = {
  'laravel-php': 8200,
  'nestjs-node': 8201,
  'python-fastapi': 8202,
  'java-springboot': 8203,
  'go-microservice': 8204,
  'nextjs-node': 8205,
  'react-vite': 8210,
  'vue-vite': 8211,
  'angular-spa': 8212,
  'react-native': 8213,
  'wordpress-hardened': 8220,
  'postgres-redis': 5432,
};

function canMutateKind(role: OperatorRole, kind: RepoKind): boolean {
  if (role === 'secops-lead') return true;
  if (role === 'backend-dev') return kind === 'backend';
  if (role === 'frontend-dev') return kind === 'frontend';
  return false;
}

export function ProjectRepoCard({
  detail,
  kind,
  projects,
  currentProjectId,
  userRole,
  isAr,
  activeEnv,
  lanServerHost = '192.168.117.144',
  deployment,
  onOpenRepo,
  onDeployRepo,
  onMoveRepo,
  onDeleteRepo,
  onPortFixed,
}: ProjectRepoCardProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [fixingPort, setFixingPort] = useState(false);
  const [portFixNotice, setPortFixNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const { repo } = detail;
  const isProd = activeEnv === 'production';
  const envInstance = detail.environments?.[activeEnv];

  const isDeployed = Boolean(
    (deployment && deployment.environment === activeEnv) || envInstance?.deployed
  );

  const fallbackPort =
    deployment && deployment.environment === activeEnv
      ? deployment.appPort
      : (TEMPLATE_DEFAULT_PORTS[repo.templateId || ''] || (kind === 'frontend' ? 8210 : 8200)) +
        (isProd ? 0 : 100);
  const effectiveHost = envInstance?.host || lanServerHost;
  const effectivePort =
    deployment && deployment.environment === activeEnv
      ? deployment.appPort
      : envInstance?.port || fallbackPort;
  const exposedUrl = `http://${effectiveHost}:${effectivePort}`;

  const CLIENT_RESERVED_LABELS: Record<number, string> = {
    22: 'SSH',
    80: 'HTTP',
    443: 'HTTPS',
    3000: 'Plateforme SecOps',
    4443: 'Plateforme SecOps (HTTPS)',
    6001: 'Coolify Realtime',
    6002: 'Coolify Terminal',
    8000: 'Coolify',
    8080: 'Proxy / Système',
    8085: 'Plateforme SecOps (HTTP)',
    8095: 'Plateforme SecOps (HTTP)',
    8443: 'HTTPS alternatif',
    9000: 'Service système',
  };
  const portConflictReason =
    (deployment && deployment.environment === activeEnv ? deployment.portConflictReason : null) ||
    envInstance?.portConflictReason ||
    (CLIENT_RESERVED_LABELS[effectivePort]
      ? `Port ${effectivePort} déjà réservé (${CLIENT_RESERVED_LABELS[effectivePort]})`
      : null);
  const hasPortConflict = Boolean(portConflictReason);

  const handleFixPort = async () => {
    const depId =
      (deployment && deployment.environment === activeEnv ? deployment.id : null) ||
      envInstance?.linkedDeploymentId ||
      null;
    if (!depId) return;
    setFixingPort(true);
    setPortFixNotice(null);
    try {
      const res = await api.reallocateDeploymentPort(depId);
      setPortFixNotice({ ok: true, text: res.message });
      if (onPortFixed) {
        await onPortFixed();
      }
    } catch (err) {
      setPortFixNotice({
        ok: false,
        text: err instanceof Error ? err.message : 'Erreur lors de la migration de port.',
      });
    } finally {
      setFixingPort(false);
    }
  };
  const envBranch =
    envInstance?.branch ||
    (isProd
      ? repo.branchSetup?.prodBranch || 'main'
      : repo.branchSetup?.stagingBranch || 'develop');
  const containerName =
    envInstance?.containerName ||
    `${repo.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}-${isProd ? 'prod' : 'stg'}`;
  const networkName =
    envInstance?.networkName ||
    `proj_${currentProjectId.replace(/[^a-z0-9]+/gi, '_').slice(0, 16)}_${activeEnv}_internal`;

  const cloneUrl = repo.githubOwnerRepo
    ? `https://github.com/${repo.githubOwnerRepo}.git`
    : repo.remoteUrl;
  const githubHtmlUrl = repo.githubOwnerRepo
    ? `https://github.com/${repo.githubOwnerRepo}`
    : null;
  const logoId = repo.templateId || (kind === 'frontend' ? 'react-vite' : 'nestjs-node');
  const stackLabel = repo.templateId
    ? TEMPLATE_LABELS[repo.templateId] || repo.templateId
    : kind === 'frontend'
      ? 'Frontend'
      : 'Backend';
  const canMutate = canMutateKind(userRole, kind);
  const pendingCount = repo.branchSetup?.pendingSteps?.length || 0;
  const isFrontend = kind === 'frontend';

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const handleMove = async (nextProjectId: string) => {
    if (!nextProjectId || nextProjectId === currentProjectId) return;
    setMoving(true);
    try {
      await onMoveRepo(repo.id, nextProjectId);
    } finally {
      setMoving(false);
    }
  };

  const accentBorderClass = isProd
    ? 'border-red-200/80 dark:border-red-900/50 border-t-2 border-t-red-500 hover:border-red-400 dark:hover:border-red-500/70'
    : 'border-emerald-200/80 dark:border-emerald-900/50 border-t-2 border-t-emerald-500 hover:border-emerald-400 dark:hover:border-emerald-500/70';

  const envBadgeClass = isProd
    ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-300'
    : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300';

  const envDotClass = isProd ? 'bg-red-500' : 'bg-emerald-500';

  return (
    <article
      className={`group rounded-xl border bg-white dark:bg-[#0C121D] p-4 flex flex-col justify-between gap-3.5 transition-colors ${accentBorderClass}`}
    >
      <div className="space-y-3 min-w-0">
        <div className="flex items-start gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onOpenRepo(detail)}
            aria-label={isAr ? `فتح ${repo.name}` : `Ouvrir ${repo.name}`}
            className="w-10 h-10 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] flex items-center justify-center shrink-0 cursor-pointer transition-colors group-hover:border-slate-300 dark:group-hover:border-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            <StackLogoSvg id={logoId} className="w-6 h-6" />
          </button>

          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => onOpenRepo(detail)}
                  className={`text-start text-sm font-semibold text-slate-900 dark:text-slate-100 truncate cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded ${
                    isFrontend
                      ? 'hover:text-violet-700 dark:hover:text-violet-300'
                      : 'hover:text-cyan-700 dark:hover:text-cyan-400'
                  }`}
                >
                  {repo.name}
                </button>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide rounded border shrink-0 ${envBadgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${envDotClass}`} aria-hidden="true" />
                  <span>{isProd ? 'Prod' : 'Staging'}</span>
                </span>
              </div>
              {githubHtmlUrl && (
                <a
                  href={githubHtmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  title={isAr ? 'فتح على GitHub' : 'Voir sur GitHub'}
                  aria-label={isAr ? `فتح ${repo.name} على GitHub` : `Ouvrir ${repo.name} sur GitHub`}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 -mt-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300">
                {isFrontend ? (
                  <Monitor className="w-3 h-3 text-violet-500 dark:text-violet-400 shrink-0" aria-hidden="true" />
                ) : (
                  <Server className="w-3 h-3 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
                )}
                <span>{stackLabel}</span>
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span
                className={`font-mono tabular-nums inline-flex items-center gap-1 font-semibold ${
                  isProd
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              >
                <GitBranch className="w-3 h-3 shrink-0" aria-hidden="true" />
                {envBranch}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className="inline-flex items-center gap-1">
                {repo.isSandbox ? (
                  <HardDrive className="w-3 h-3 shrink-0" aria-hidden="true" />
                ) : (
                  <Globe className="w-3 h-3 shrink-0" aria-hidden="true" />
                )}
                <span>{repo.isSandbox ? (isAr ? 'محلي' : 'Local') : 'GitHub'}</span>
              </span>
              {deployment && deployment.environment === activeEnv && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  {hasPortConflict ? (
                    <span
                      className="inline-flex items-center gap-1 font-semibold font-mono tabular-nums text-amber-700 dark:text-amber-400"
                      title={portConflictReason || undefined}
                    >
                      <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{isAr ? 'تعارض منفذ' : 'Conflit port'}</span>
                    </span>
                  ) : (
                    <span
                      className={`inline-flex items-center gap-1 font-semibold font-mono tabular-nums ${
                        isProd
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                      title={`${deployment.domain} (slot ${deployment.activeSlot})`}
                    >
                      <Rocket className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{isAr ? `منشور` : `Déployé`}</span>
                    </span>
                  )}
                </>
              )}
              {pendingCount > 0 && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium tabular-nums">
                    <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                    {isAr ? `${pendingCount} قيد الانتظار` : `${pendingCount} étape(s)`}
                  </span>
                </>
              )}
            </div>

            {repo.githubOwnerRepo && (
              <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                {repo.githubOwnerRepo}
              </div>
            )}
          </div>
        </div>

        {/* Exposed LAN URL Bar */}
        <div
          className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 ${
            isProd
              ? 'bg-red-50/60 dark:bg-red-950/20 border-red-200/80 dark:border-red-900/40'
              : 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-900/40'
          }`}
        >
          <div className="min-w-0 flex items-center gap-2">
            <Globe
              className={`w-3.5 h-3.5 shrink-0 ${
                isProd
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
              aria-hidden="true"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <span>
                  {isAr
                    ? `الرابط الخارجي (${isProd ? 'إنتاج' : 'تجريب'})`
                    : `URL LAN (${isProd ? 'Production' : 'Staging'})`}
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.2 rounded border normal-case tracking-normal font-medium ${
                    hasPortConflict
                      ? 'bg-red-100 dark:bg-red-950/60 border-red-300 dark:border-red-700 text-red-700 dark:text-red-300'
                      : isDeployed
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/60 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {hasPortConflict
                    ? portConflictReason
                    : isDeployed
                      ? isAr
                        ? 'منشور · LAN'
                        : 'Déployé · LAN'
                      : isAr
                        ? 'منفذ محجوز · غير منشور'
                        : 'Port réservé · non déployé'}
                </span>
              </div>
              {isDeployed && !hasPortConflict ? (
                <a
                  href={exposedUrl}
                  target="_blank"
                  rel="noreferrer"
                  dir="ltr"
                  className={`block text-xs font-mono font-semibold truncate hover:underline ${
                    isProd
                      ? 'text-red-700 dark:text-red-300'
                      : 'text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {exposedUrl}
                </a>
              ) : (
                <span
                  dir="ltr"
                  title={
                    hasPortConflict
                      ? portConflictReason || undefined
                      : isAr
                        ? 'سيصبح هذا الرابط نشطًا بعد نشر التطبيق على الخادم (لتجنّب تعارض المنفذ 8000 مع Coolify)'
                        : "Cette adresse deviendra active après le déploiement sur le serveur (hors port 8000 réservé à Coolify)."
                  }
                  className={`block text-xs font-mono font-semibold truncate ${
                    hasPortConflict
                      ? 'line-through text-red-600/80 dark:text-red-400/80'
                      : isProd
                        ? 'text-red-700/80 dark:text-red-300/80'
                        : 'text-emerald-700/80 dark:text-emerald-300/80'
                  }`}
                >
                  {exposedUrl}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {hasPortConflict && (deployment || envInstance?.linkedDeploymentId) && canMutate && (
              <button
                type="button"
                disabled={fixingPort}
                onClick={() => void handleFixPort()}
                className="inline-flex items-center gap-1.5 px-2.5 h-7 rounded-md bg-red-600 hover:bg-red-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw className={`w-3 h-3 ${fixingPort ? 'animate-spin' : ''}`} />
                <span>
                  {fixingPort
                    ? isAr
                      ? 'جارٍ الإصلاح...'
                      : 'Migration...'
                    : isAr
                      ? 'إصلاح المنفذ'
                      : 'Corriger le port'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void copyText('url', exposedUrl)}
              title={isAr ? 'نسخ الرابط' : "Copier l'URL"}
              aria-label={isAr ? 'نسخ الرابط' : "Copier l'URL exposée"}
              className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-white/80 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              {copiedKey === 'url' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
            {isDeployed && !hasPortConflict && (
              <a
                href={exposedUrl}
                target="_blank"
                rel="noreferrer"
                title={isAr ? 'فتح في تبويب جديد' : 'Ouvrir dans un onglet'}
                aria-label={isAr ? 'فتح الرابط' : "Ouvrir l'URL exposée"}
                className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-white/80 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
        </div>

        {portFixNotice && (
          <div
            className={`rounded-lg border px-3 py-1.5 text-[11px] font-medium ${
              portFixNotice.ok
                ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                : 'border-red-200 dark:border-red-800/70 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300'
            }`}
          >
            {portFixNotice.text}
          </div>
        )}

        {/* Isolated Container & Network strip */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 px-0.5">
          <span className="inline-flex items-center gap-1 truncate max-w-full" title={containerName}>
            <Box className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{containerName}</span>
          </span>
          <span className="inline-flex items-center gap-1 truncate max-w-full" title={networkName}>
            <Network className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{networkName}</span>
          </span>
        </div>
      </div>

      <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {userRole === 'cellule-lead' ? (
            <span className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0">
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'قراءة فقط' : 'Lecture seule'}</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onOpenRepo(detail)}
              className={`inline-flex items-center gap-1.5 px-3.5 min-h-[38px] text-xs font-semibold rounded-lg text-white whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                isFrontend
                  ? 'bg-slate-900 hover:bg-slate-800 dark:bg-violet-600 dark:hover:bg-violet-500'
                  : 'bg-slate-900 hover:bg-slate-800 dark:bg-cyan-600 dark:hover:bg-cyan-500'
              }`}
            >
              <span>{isAr ? 'فتح' : 'Ouvrir'}</span>
              <ArrowUpRight className="w-3.5 h-3.5 rtl:-scale-x-100" aria-hidden="true" />
            </button>
          )}
          {onDeployRepo && (
            <button
              type="button"
              onClick={() => onDeployRepo(detail)}
              className={`inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                isProd
                  ? 'border-red-500/40 bg-red-50/70 dark:bg-red-950/30 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/50 focus-visible:ring-red-500'
                  : 'border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 focus-visible:ring-emerald-500'
              }`}
            >
              <Rocket className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {deployment && deployment.environment === activeEnv
                  ? isAr
                    ? 'إدارة النشر'
                    : 'Déploiement'
                  : isAr
                    ? 'نشر'
                    : 'Déployer'}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void copyText('clone', `git clone -b ${envBranch} ${cloneUrl}`)}
            className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            {copiedKey === 'clone' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedKey === 'clone' ? (isAr ? 'نُسخ' : 'Copié') : `Clone (${envBranch})`}
          </button>
        </div>

        {canMutate && (
          <div className="flex items-center gap-1.5">
            {projects.length > 1 && (
              <label className="relative inline-flex items-center">
                <span className="sr-only">
                  {isAr ? 'نقل إلى مشروع آخر' : 'Déplacer vers un autre projet'}
                </span>
                <FolderInput
                  aria-hidden="true"
                  className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute start-2"
                />
                <select
                  aria-label={isAr ? `نقل ${repo.name}` : `Déplacer ${repo.name}`}
                  disabled={moving}
                  value={currentProjectId}
                  onChange={(e) => void handleMove(e.target.value)}
                  className="min-h-[36px] ps-7 pe-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-600 dark:text-slate-300 max-w-[140px] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              onClick={() => onDeleteRepo(detail)}
              aria-label={isAr ? `حذف ${repo.name}` : `Supprimer ${repo.name}`}
              title={isAr ? 'حذف المستودع' : 'Supprimer le dépôt'}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
