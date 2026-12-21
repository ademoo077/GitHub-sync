import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import type {
  RepoCreationStepKey,
  RepoCreationStepStatus,
  RepoQuickstart,
  RepoStatusDetail,
} from '../types';

export interface CreationProgressRow {
  key: RepoCreationStepKey;
  label: string;
  status: RepoCreationStepStatus;
  detail?: string;
}

interface RepoCreationProgressProps {
  steps: CreationProgressRow[];
  result: { repo: RepoStatusDetail; quickstart: RepoQuickstart } | null;
  error: string | null;
  completingBranches?: boolean;
  onRetryBranches?: () => void;
  onBackToForm: () => void;
  onOpenRepo: (repo: RepoStatusDetail) => void;
}

const STATUS_TEXT: Record<RepoCreationStepStatus, string> = {
  pending: 'En attente',
  running: 'En cours',
  completed: 'Terminé',
  warning: 'Avertissement',
  failed: 'Échec',
};

export function RepoCreationProgress({
  steps,
  result,
  error,
  completingBranches,
  onRetryBranches,
  onBackToForm,
  onOpenRepo,
}: RepoCreationProgressProps) {
  const [copiedKey, setCopiedKey] = useState<'clone' | 'commands' | null>(null);

  const copyText = async (key: 'clone' | 'commands', text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const pendingBranchSteps = result?.repo.repo.branchSetup?.pendingSteps || [];
  const githubHtmlUrl = result?.repo.repo.githubOwnerRepo
    ? `https://github.com/${result.repo.repo.githubOwnerRepo}`
    : null;

  return (
    <div className="p-6 space-y-6">
      <div className="space-y-1">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          {error
            ? 'La création a été interrompue'
            : result
              ? 'Dépôt prêt à être cloné'
              : 'Création du dépôt en cours'}
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {error
            ? 'Consultez l’étape en échec ci-dessous puis réessayez.'
            : result
              ? `${result.repo.repo.name} · branche par défaut ${result.quickstart.defaultBranch} · production ${result.quickstart.prodBranch}`
              : 'Chaque étape reflète l’exécution réelle côté serveur.'}
        </p>
      </div>

      <ol className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-b border-slate-200 dark:border-slate-800">
        {steps.map((step) => (
          <li key={step.key} className="py-3 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              {step.status === 'completed' ? (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : step.status === 'warning' ? (
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
              ) : step.status === 'failed' ? (
                <XCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600 dark:text-red-400" />
              ) : step.status === 'running' ? (
                <Loader2 className="w-4 h-4 mt-0.5 shrink-0 text-cyan-600 dark:text-cyan-400 animate-spin" />
              ) : (
                <span
                  aria-hidden="true"
                  className="w-4 h-4 mt-0.5 shrink-0 flex items-center justify-center text-slate-300 dark:text-slate-600 text-xs font-mono"
                >
                  –
                </span>
              )}
              <div className="min-w-0">
                <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                  {step.label}
                </div>
                {step.detail && (
                  <div className="text-xs text-slate-500 dark:text-slate-400 break-words mt-0.5">
                    {step.detail}
                  </div>
                )}
              </div>
            </div>
            <span
              className={`text-xs font-medium whitespace-nowrap shrink-0 tabular-nums ${
                step.status === 'completed'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : step.status === 'warning'
                    ? 'text-amber-700 dark:text-amber-400'
                    : step.status === 'failed'
                      ? 'text-red-700 dark:text-red-400'
                      : step.status === 'running'
                        ? 'text-cyan-700 dark:text-cyan-400'
                        : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {STATUS_TEXT[step.status]}
            </span>
          </li>
        ))}
      </ol>

      {error && (
        <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {result && (
        <div className="space-y-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                URL de clonage
              </span>
              <button
                type="button"
                onClick={() => copyText('clone', result.quickstart.cloneUrl)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-700 dark:text-cyan-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded"
              >
                {copiedKey === 'clone' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'clone' ? 'Copié' : 'Copier l’URL'}
              </button>
            </div>
            <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto">
              {result.quickstart.cloneUrl}
            </pre>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Démarrage rapide
              </span>
              <button
                type="button"
                onClick={() => copyText('commands', result.quickstart.commands.join('\n'))}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-700 dark:text-cyan-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded"
              >
                {copiedKey === 'commands' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'commands' ? 'Copié' : 'Copier les commandes'}
              </button>
            </div>
            <pre className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-3 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed">
              {result.quickstart.commands.join('\n')}
            </pre>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {result.quickstart.envHint}
            </p>
          </div>

          {pendingBranchSteps.length > 0 && onRetryBranches && (
            <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-amber-800 dark:text-amber-200">
                Étapes GitHub en attente : {pendingBranchSteps.join(', ')}.
              </div>
              <button
                type="button"
                disabled={completingBranches}
                onClick={onRetryBranches}
                className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${completingBranches ? 'animate-spin' : ''}`} />
                {completingBranches ? 'Reprise...' : 'Finaliser les branches'}
              </button>
            </div>
          )}
        </div>
      )}

      <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {githubHtmlUrl && (
            <a
              href={githubHtmlUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-cyan-700 dark:hover:text-cyan-400 hover:underline whitespace-nowrap shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Ouvrir sur GitHub
            </a>
          )}
        </div>

        <div className="flex items-center gap-2">
          {error && (
            <button
              type="button"
              onClick={onBackToForm}
              className="px-4 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Modifier et réessayer
            </button>
          )}
          {result && (
            <button
              type="button"
              onClick={() => onOpenRepo(result.repo)}
              className="px-5 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
            >
              Ouvrir le dépôt
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
