import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Check,
  CheckCircle2,
  CloudUpload,
  Copy,
  ExternalLink,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  History,
  Lock,
  RefreshCw,
  RotateCcw,
  Server,
  Sparkles,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { OperatorRole, RepoStatusDetail } from '../types';
import { StackLogoSvg } from './StackLogoSvg';

interface SyncOverviewProps {
  detail: RepoStatusDetail;
  userRole?: OperatorRole;
  busyAction: string | null;
  onFetch: () => Promise<void>;
  onPull: () => Promise<void>;
  onPush: (commitMessage: string) => Promise<void>;
  onBidirectionalSync: (commitMessage: string) => Promise<void>;
  onResolveConflict: (filePath: string, resolution: 'ours' | 'theirs') => Promise<void>;
  onRollback: (tagName: string) => Promise<void>;
  onSimulateRemote: (fileName: string, content: string, commitMessage: string) => Promise<void>;
  onLinkGithub?: (payload: {
    repoName: string;
    description?: string;
    privateRepo?: boolean;
    org?: string;
    token?: string;
  }) => Promise<void>;
  onOpenSettings: () => void;
  onDeleteProject?: () => void;
}

function getStateTone(stateLabel: RepoStatusDetail['stateLabel']) {
  switch (stateLabel) {
    case 'Synchronisé':
      return 'text-emerald-600 dark:text-emerald-400';
    case 'Conflit':
    case 'Divergence':
      return 'text-red-600 dark:text-red-400';
    default:
      return 'text-amber-600 dark:text-amber-400';
  }
}

export function SyncOverview({
  detail,
  userRole,
  busyAction,
  onFetch,
  onPull,
  onPush,
  onBidirectionalSync,
  onResolveConflict,
  onRollback,
  onSimulateRemote,
  onLinkGithub,
  onOpenSettings,
  onDeleteProject,
}: SyncOverviewProps) {
  const isBackendDev = userRole === 'backend-dev';
  const [commitMessage, setCommitMessage] = useState('');
  const [simFile, setSimFile] = useState('README.md');
  const [simMsg, setSimMsg] = useState('docs(github): mise à jour effectuée depuis GitHub');
  const [simContent, setSimContent] = useState(
    '# Plateforme Production\n\nMise à jour poussée depuis GitHub à ' + new Date().toLocaleTimeString('fr-FR') + '.\n'
  );
  const [linkRepoName, setLinkRepoName] = useState(detail.repo.id);
  const [linkOrg, setLinkOrg] = useState('');
  const [linkPrivate, setLinkPrivate] = useState(true);
  const [linkToken, setLinkToken] = useState('');
  const [copiedPath, setCopiedPath] = useState(false);

  const isBusy = busyAction !== null;
  const effectiveWsPath = detail.repo.workspacePath || `.git-sync-workspaces/${detail.repo.id}`;
  const fullWsPath = detail.repo.absoluteWorkspacePath || effectiveWsPath;

  const handleCopyWorkspace = () => {
    void navigator.clipboard?.writeText(fullWsPath);
    setCopiedPath(true);
    setTimeout(() => setCopiedPath(false), 1800);
  };

  const handleSync = async () => {
    await onBidirectionalSync(commitMessage);
    setCommitMessage('');
  };

  const handlePush = async () => {
    await onPush(commitMessage);
    setCommitMessage('');
  };

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSimulateRemote(simFile, simContent, simMsg);
  };

  return (
    <div className="space-y-6">
      {/* Topology & Action Strip */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800/90">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] flex items-center justify-center shrink-0">
              <StackLogoSvg
                id={
                  detail.repo.templateId ||
                  (detail.repo.kind === 'frontend' ? 'react-vite' : 'nestjs-node')
                }
                className="w-6 h-6"
              />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 truncate">
                {detail.repo.name}
              </h2>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className={`font-semibold ${getStateTone(detail.stateLabel)}`}>
                {detail.stateLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-700 dark:text-slate-300">
                {detail.currentBranch}
              </span>
              <span aria-hidden="true">·</span>
              <span>Stratégie : {detail.repo.policy.strategy}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {detail.repo.lastSyncAt
                  ? `Dernier sync ${new Date(detail.repo.lastSyncAt).toLocaleString('fr-FR')}`
                  : 'Jamais synchronisé'}
              </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onFetch}
              disabled={isBusy}
              className="inline-flex items-center gap-2 px-3.5 min-h-[38px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'fetch' ? 'animate-spin' : ''}`} />
              Inspecter (Fetch)
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-2 px-3.5 min-h-[38px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Paramètres de sync
            </button>
            {onDeleteProject && (
              <button
                type="button"
                onClick={onDeleteProject}
                className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-semibold rounded-lg border border-red-200 dark:border-red-900/60 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Supprimer
              </button>
            )}
          </div>
        </div>

        {/* Bidirectional Flow Diagram */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 py-6">
          {/* Server Node */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#06090F] p-4 flex flex-col justify-between gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <Server className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                <span>Serveur Déployé</span>
              </div>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {detail.changes.length} modif{detail.changes.length > 1 ? 's' : ''}
              </span>
            </div>
            <div className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-mono truncate text-slate-800 dark:text-slate-200" title={fullWsPath}>
                  <FolderOpen className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span className="truncate">{effectiveWsPath}</span>
                </span>
                <button
                  type="button"
                  onClick={handleCopyWorkspace}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-semibold hover:bg-white dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                >
                  {copiedPath ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                  {copiedPath ? 'Copié' : 'Copier'}
                </button>
              </div>
              <div className="tabular-nums">
                Commits en avance à pousser :{' '}
                <strong className="font-mono text-slate-900 dark:text-slate-100">
                  +{detail.ahead}
                </strong>
              </div>
            </div>
          </div>

          {/* Center Bidirectional Pipeline */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#06090F] p-4 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <ArrowLeftRight className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                <span>Pipeline Bidirectionnel</span>
              </div>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {detail.repo.policy.autoSnapshot ? 'Snapshot actif' : 'Sans snapshot'}
              </span>
            </div>
            <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
              <div>
                Cible distante :{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">
                  origin/
                  {detail.repo.policy.useStagingBranch
                    ? detail.repo.policy.stagingBranchName
                    : detail.currentBranch}
                </span>
              </div>
              <div>
                Hook post-pull :{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">
                  {detail.repo.policy.postPullAction}
                </span>
              </div>
            </div>
          </div>

          {/* GitHub Remote Node */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#06090F] p-4 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <GitBranch className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                <span>{detail.repo.isSandbox ? 'Miroir Distant (Sandbox)' : 'Dépôt GitHub'}</span>
              </div>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                -{detail.behind} entrant{detail.behind > 1 ? 's' : ''}
              </span>
            </div>
            <div className="space-y-1 text-xs text-slate-600 dark:text-slate-400">
              <div className="font-mono truncate">
                {detail.repo.githubOwnerRepo ? (
                  <a
                    href={`https://github.com/${detail.repo.githubOwnerRepo}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-cyan-600 dark:text-cyan-400 hover:underline"
                  >
                    <span>{detail.repo.githubOwnerRepo}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ) : (
                  'origin (miroir bare local)'
                )}
              </div>
              <div className="tabular-nums">
                {detail.githubMeta
                  ? `${detail.githubMeta.stars} étoiles · ${detail.githubMeta.visibility} · branche ${detail.githubMeta.defaultBranch}`
                  : `Commits distants à récupérer : ${detail.behind}`}
              </div>
            </div>
          </div>
        </div>

        {/* Commit message + Primary Sync Buttons */}
        <div className="pt-4 border-t border-slate-200 dark:border-slate-800/90 flex flex-col md:flex-row items-stretch md:items-center gap-3">
          <input
            type="text"
            value={commitMessage}
            onChange={(e) => setCommitMessage(e.target.value)}
            placeholder="Message de commit pour les modifs serveur (optionnel : auto-généré si vide)"
            className="flex-1 min-w-0 px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500"
          />

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onPull}
              disabled={isBusy}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              {busyAction === 'pull' ? 'Pull en cours...' : 'GitHub → Serveur'}
            </button>

            <button
              type="button"
              onClick={handlePush}
              disabled={isBusy}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowUpFromLine className="w-3.5 h-3.5" />
              {busyAction === 'push' ? 'Push en cours...' : 'Serveur → GitHub'}
            </button>

            <button
              type="button"
              onClick={handleSync}
              disabled={isBusy}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              {busyAction === 'sync' ? 'Synchronisation...' : 'Synchroniser (2 sens)'}
            </button>
          </div>
        </div>
      </section>

      {/* Conflict Resolution Panel (only shown when conflicts exist) */}
      {detail.conflicts.length > 0 && (
        <section className="rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20 p-6">
          <div className="flex items-start gap-3 mb-4">
            <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-base font-semibold text-red-900 dark:text-red-200">
                Conflits de fusion détectés ({detail.conflicts.length})
              </h3>
              <p className="text-xs text-red-700 dark:text-red-300 mt-0.5">
                Des modifications incompatibles existent sur le serveur et sur GitHub. Choisissez la version à conserver pour chaque fichier.
              </p>
            </div>
          </div>
          <div className="divide-y divide-red-200 dark:divide-red-900/50 border border-red-200 dark:border-red-900/50 rounded-lg bg-white dark:bg-[#0C121D]">
            {detail.conflicts.map((filePath) => (
              <div key={filePath} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="font-mono text-sm text-slate-900 dark:text-slate-100">{filePath}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onResolveConflict(filePath, 'ours')}
                    className="px-3 py-1.5 text-xs font-semibold rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                  >
                    Garder Serveur
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onResolveConflict(filePath, 'theirs')}
                    className="px-3 py-1.5 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white whitespace-nowrap cursor-pointer"
                  >
                    Garder GitHub
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Two-Column Detail: Commits History & Snapshots / Sandbox Tester */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Commits Table */}
        <section className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <GitCommitHorizontal className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Historique des commits ({detail.currentBranch})
              </h3>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {detail.commits.length} récents
            </span>
          </div>

          {detail.commits.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Aucun commit trouvé sur cette branche.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800/90 text-xs text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4 font-medium">Hash</th>
                    <th className="py-2.5 px-4 font-medium">Message</th>
                    <th className="py-2.5 px-4 font-medium">Auteur</th>
                    <th className="py-2.5 px-4 font-medium text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {detail.commits.map((c) => (
                    <tr
                      key={c.hash}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-4 font-mono text-xs text-cyan-600 dark:text-cyan-400 whitespace-nowrap">
                        {c.shortHash}
                      </td>
                      <td className="py-2.5 px-4 text-slate-900 dark:text-slate-100 max-w-md truncate">
                        {c.message}
                        {c.refs && (
                          <span className="ml-2 font-mono text-xs text-slate-500 dark:text-slate-400">
                            · {c.refs}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {c.author}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-500 dark:text-slate-400 text-right whitespace-nowrap font-mono tabular-nums">
                        {new Date(c.date).toLocaleString('fr-FR', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right Stack: Snapshots Rollback + Sandbox Remote Simulator */}
        <div className="space-y-6">
          {/* Snapshots Rollback */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-slate-500 dark:text-slate-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Snapshots de secours
                </h3>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {detail.snapshots.length}
              </span>
            </div>

            {detail.snapshots.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Un snapshot automatique est créé avant chaque pull ou synchronisation bidirectionnelle pour permettre un rollback en 1 clic.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {detail.snapshots.slice(0, 5).map((snap) => (
                  <div key={snap.name} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-mono text-xs text-slate-800 dark:text-slate-200 truncate">
                        {snap.name.replace('backup/', '')}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {snap.commit} · {new Date(snap.date).toLocaleTimeString('fr-FR')}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onRollback(snap.name)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restaurer
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Sandbox Remote Simulator + GitHub Promotion */}
          {detail.repo.isSandbox ? (
            <div className="space-y-6">
              {onLinkGithub && (
                <section className="rounded-xl border border-cyan-200 dark:border-cyan-900/60 bg-cyan-50/40 dark:bg-cyan-950/15 p-5">
                  <div className="flex items-center gap-2 mb-2">
                    <CloudUpload className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Publier ce projet sur GitHub
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                    Crée automatiquement le dépôt sur GitHub et pousse le code existant tout en conservant la synchronisation bidirectionnelle.
                  </p>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await onLinkGithub({
                        repoName: linkRepoName.trim() || detail.repo.id,
                        privateRepo: linkPrivate,
                        org: linkOrg.trim() || undefined,
                        token: linkToken.trim() || undefined,
                      });
                      setLinkToken('');
                    }}
                    className="space-y-2.5"
                  >
                    <input
                      type="text"
                      name="sync_link_repo_slug"
                      autoComplete="off"
                      required
                      value={linkRepoName}
                      onChange={(e) => setLinkRepoName(e.target.value)}
                      placeholder="nom-du-depot-github"
                      className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                    />
                    <div className="flex gap-2">
                      {!isBackendDev && (
                        <input
                          type="text"
                          name="sync_link_org"
                          autoComplete="off"
                          data-lpignore="true"
                          data-1p-ignore="true"
                          value={linkOrg}
                          onChange={(e) => setLinkOrg(e.target.value)}
                          placeholder="Org (vide = compte perso)"
                          className="flex-1 min-w-0 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => setLinkPrivate((p) => !p)}
                        className={`${isBackendDev ? 'w-full justify-center' : ''} inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F] cursor-pointer`}
                      >
                        {linkPrivate ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                        {linkPrivate ? 'Privé' : 'Public'}
                      </button>
                    </div>
                    {!isBackendDev && (
                      <input
                        type="password"
                        name="sync_link_pat"
                        autoComplete="new-password"
                        data-lpignore="true"
                        data-1p-ignore="true"
                        value={linkToken}
                        onChange={(e) => setLinkToken(e.target.value)}
                        placeholder="PAT GitHub (optionnel si GITHUB_TOKEN actif)"
                        className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                      />
                    )}
                    <button
                      type="submit"
                      disabled={isBusy}
                      className="w-full px-3.5 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {busyAction === 'link-github'
                        ? 'Publication sur GitHub...'
                        : isBackendDev
                        ? 'Publier sur GitHub'
                        : 'Créer le dépôt sur GitHub & Pousser'}
                    </button>
                  </form>
                </section>
              )}

              <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5">
                <div className="flex items-center gap-2 mb-2">
                  <Sparkles className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Simulateur de commit GitHub
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                  Simulez une modification faite directement sur GitHub pour tester la détection de dérive, le pull ou un conflit bidirectionnel.
                </p>
                <form onSubmit={handleSimulate} className="space-y-2.5">
                  <input
                    type="text"
                    value={simFile}
                    onChange={(e) => setSimFile(e.target.value)}
                    placeholder="Fichier (ex: README.md)"
                    className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    value={simMsg}
                    onChange={(e) => setSimMsg(e.target.value)}
                    placeholder="Message du commit distant"
                    className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                  <textarea
                    rows={3}
                    value={simContent}
                    onChange={(e) => setSimContent(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="w-full px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-900 dark:bg-slate-800 text-white hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {busyAction === 'simulate'
                      ? 'Création du commit distant...'
                      : 'Simuler un push sur GitHub'}
                  </button>
                </form>
              </section>
            </div>
          ) : (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5">
              <div className="flex items-center gap-2 mb-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Dépôt GitHub connecté
                </h3>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Ce dépôt pointe directement vers GitHub. Utilisez <strong>Inspecter (Fetch)</strong> ou un webhook GitHub pour récupérer les commits distants en temps réel.
              </p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
