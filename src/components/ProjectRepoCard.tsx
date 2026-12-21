import { useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FolderInput,
  GitBranch,
  Trash2,
} from 'lucide-react';
import type { OperatorRole, ProjectWithCounts, RepoKind, RepoStatusDetail } from '../types';

interface ProjectRepoCardProps {
  detail: RepoStatusDetail;
  kind: RepoKind;
  projects: ProjectWithCounts[];
  currentProjectId: string;
  userRole: OperatorRole;
  isAr: boolean;
  onOpenRepo: (detail: RepoStatusDetail) => void;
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
  onOpenRepo,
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
  const stackLabel = repo.templateId ? TEMPLATE_LABELS[repo.templateId] || repo.templateId : null;
  const canMutate = canMutateKind(userRole, kind);
  const branchLabel = repo.branchSetup?.defaultBranch || detail.currentBranch || repo.branch;
  const pendingCount = repo.branchSetup?.pendingSteps?.length || 0;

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
    <article className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-4 flex flex-col justify-between gap-4 transition-colors hover:border-slate-300 dark:hover:border-slate-700">
      <div className="space-y-1.5 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpenRepo(detail)}
            className="text-start text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-cyan-700 dark:hover:text-cyan-400 truncate cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded"
          >
            {repo.name}
          </button>
          {githubHtmlUrl && (
            <a
              href={githubHtmlUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={isAr ? `فتح ${repo.name} على GitHub` : `Ouvrir ${repo.name} sur GitHub`}
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>

        <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          {stackLabel && (
            <>
              <span>{stackLabel}</span>
              <span aria-hidden="true">·</span>
            </>
          )}
          <span className="font-mono tabular-nums inline-flex items-center gap-1">
            <GitBranch className="w-3 h-3 shrink-0" />
            {branchLabel}
          </span>
          <span aria-hidden="true">·</span>
          <span>{repo.isSandbox ? (isAr ? 'محلي' : 'Local') : 'GitHub'}</span>
          {pendingCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-700 dark:text-amber-400 font-medium tabular-nums">
                {isAr ? `${pendingCount} قيد الانتظار` : `${pendingCount} étape(s) en attente`}
              </span>
            </>
          )}
        </div>

        {repo.githubOwnerRepo && (
          <div className="text-xs font-mono text-slate-400 dark:text-slate-500 truncate">
            {repo.githubOwnerRepo}
          </div>
        )}
      </div>

      <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenRepo(detail)}
            className="px-3 min-h-[36px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            {isAr ? 'فتح' : 'Ouvrir'}
          </button>
          <button
            type="button"
            onClick={handleCopyClone}
            className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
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
