import { useState } from 'react';
import {
  ArrowUpRight,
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
  Rocket,
  Server,
  Trash2,
} from 'lucide-react';
import type {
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
  deployment?: PlatformDeploymentRecord | null;
  onOpenRepo: (detail: RepoStatusDetail) => void;
  onDeployRepo?: (detail: RepoStatusDetail) => void;
  onMoveRepo: (repoId: string, targetProjectId: string) => Promise<void>;
  onDeleteRepo: (detail: RepoStatusDetail) => void;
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
  deployment,
  onOpenRepo,
  onDeployRepo,
  onMoveRepo,
  onDeleteRepo,
}: ProjectRepoCardProps) {
  const [copied, setCopied] = useState(false);
  const [moving, setMoving] = useState(false);

  const { repo } = detail;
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
  const branchLabel = repo.branchSetup?.defaultBranch || detail.currentBranch || repo.branch;
  const pendingCount = repo.branchSetup?.pendingSteps?.length || 0;
  const isFrontend = kind === 'frontend';

  const handleCopyClone = async () => {
    try {
      await navigator.clipboard.writeText(`git clone -b ${branchLabel} ${cloneUrl}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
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

  return (
    <article
      className={`group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-4 flex flex-col justify-between gap-4 transition-colors ${
        isFrontend
          ? 'hover:border-violet-400/70 dark:hover:border-violet-500/50'
          : 'hover:border-cyan-400/70 dark:hover:border-cyan-500/50'
      }`}
    >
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
            <span className="font-mono tabular-nums inline-flex items-center gap-1">
              <GitBranch className="w-3 h-3 shrink-0" aria-hidden="true" />
              {branchLabel}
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
            {deployment && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span
                  className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-semibold font-mono tabular-nums"
                  title={`${deployment.domain} (slot ${deployment.activeSlot})`}
                >
                  <Rocket className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>{isAr ? `منشور :${deployment.appPort}` : `Déployé · :${deployment.appPort}`}</span>
                </span>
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
              className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg border border-cyan-500/40 bg-cyan-50/70 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-100 dark:hover:bg-cyan-950/50 whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
            >
              <Rocket className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {deployment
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
            onClick={handleCopyClone}
            className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? (isAr ? 'نُسخ' : 'Copié') : isAr ? 'نسخ Clone' : 'Clone'}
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
