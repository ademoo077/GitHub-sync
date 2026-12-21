import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  GitBranch,
  KeyRound,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  DeleteProjectResult,
  GithubConfigStatus,
  PlatformDeploymentRecord,
  RepoStatusDetail,
} from '../types';

export type DeleteModalTarget =
  | {
      mode: 'repo';
      repo: RepoStatusDetail;
      linkedDeployments: PlatformDeploymentRecord[];
    }
  | {
      mode: 'deployment';
      deployment: PlatformDeploymentRecord;
      linkedRepo: RepoStatusDetail | null;
    };

interface DeleteProjectModalProps {
  target: DeleteModalTarget | null;
  githubStatus?: GithubConfigStatus | null;
  onClose: () => void;
  onDeleted: (result: DeleteProjectResult, deletedRepoId: string) => Promise<void> | void;
  onNotify: (msg: string, isError?: boolean) => void;
}

export function DeleteProjectModal({
  target,
  githubStatus,
  onClose,
  onDeleted,
  onNotify,
}: DeleteProjectModalProps) {
  const [stopContainers, setStopContainers] = useState(true);
  const [purgeBackupsAndVault, setPurgeBackupsAndVault] = useState(true);
  const [deleteRepoWorkspace, setDeleteRepoWorkspace] = useState(true);
  const [deleteGithubRemote, setDeleteGithubRemote] = useState(false);
  const [showCustomPat, setShowCustomPat] = useState(false);
  const [githubToken, setGithubToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setStopContainers(true);
    setPurgeBackupsAndVault(true);
    setDeleteRepoWorkspace(true);
    setDeleteGithubRemote(false);
    setShowCustomPat(false);
    setGithubToken('');
    setError(null);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, submitting, onClose]);

  if (!target) return null;

  const repoId = target.mode === 'repo' ? target.repo.repo.id : target.deployment.repoId;
  const projectName = target.mode === 'repo' ? target.repo.repo.name : target.deployment.name;
  const githubOwnerRepo =
    target.mode === 'repo'
      ? target.repo.repo.githubOwnerRepo
      : target.linkedRepo?.repo.githubOwnerRepo ||
        (target.deployment.githubRepoUrl
          ? target.deployment.githubRepoUrl.replace(/^https?:\/\/github\.com\//i, '')
          : null);
  const workspacePath =
    target.mode === 'repo'
      ? target.repo.repo.workspacePath || `.git-sync-workspaces/${target.repo.repo.workspaceFolder}`
      : target.deployment.workspacePath || `.git-sync-workspaces/${target.deployment.repoId}`;
  const linkedDepsCount =
    target.mode === 'repo' ? target.linkedDeployments.length : 1;

  const hasDeleteScope = Boolean(
    githubStatus?.scopes?.some((s) => s === 'delete_repo')
  );

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      let result: DeleteProjectResult;
      if (target.mode === 'repo') {
        result = await api.removeRepo(repoId, {
          purgeDeployments: true,
          stopContainers,
          purgeBackupsAndVault,
          deleteGithubRemote: Boolean(deleteGithubRemote && githubOwnerRepo),
          githubToken: deleteGithubRemote && githubToken.trim() ? githubToken.trim() : undefined,
        });
      } else {
        result = await api.removeDeployment(target.deployment.id, {
          stopContainers,
          purgeBackupsAndVault,
          deleteRepoWorkspace,
          deleteGithubRemote: Boolean(deleteGithubRemote && githubOwnerRepo),
          githubToken: deleteGithubRemote && githubToken.trim() ? githubToken.trim() : undefined,
        });
      }

      await onDeleted(result, repoId);

      const parts: string[] = [];
      if (result.deletedRepoWorkspace || target.mode === 'repo') {
        parts.push(`Projet « ${projectName} » supprimé`);
      } else {
        parts.push(`Déploiement « ${projectName} » retiré`);
      }
      if (result.stoppedContainers) parts.push('conteneurs arrêtés');
      if (result.removedPreviews > 0) parts.push(`${result.removedPreviews} preview(s) supprimée(s)`);
      if (result.deletedGithubRepo) parts.push(`dépôt GitHub ${result.githubOwnerRepo} supprimé`);

      onNotify(
        result.githubWarning
          ? `${parts.join(' · ')}. Avertissement GitHub : ${result.githubWarning}`
          : `${parts.join(' · ')}.`,
        Boolean(result.githubWarning)
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-project-title"
    >
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs fade-in"
        onClick={() => !submitting && onClose()}
      />
      <div className="modal-enter relative w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] shadow-2xl">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-3 sticky top-0 bg-white dark:bg-[#0C121D] z-10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 flex items-center justify-center shrink-0">
              <Trash2 className="w-4 h-4 text-red-600 dark:text-red-400" />
            </div>
            <div className="min-w-0">
              <h2
                id="delete-project-title"
                className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate"
              >
                {target?.mode === 'repo' ? 'Supprimer le dépôt' : 'Supprimer le projet'} · {projectName}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Choisissez exactement quelles ressources nettoyer
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Fermer"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleConfirm} className="p-5 space-y-4">
          {/* Project Details Box */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-[#06090F] p-3.5 space-y-1.5 text-xs">
            <div className="flex items-center gap-2 font-mono text-slate-700 dark:text-slate-300 truncate">
              <FolderOpen className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">{workspacePath}</span>
            </div>
            {target.mode === 'deployment' && (
              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                Domaine : {target.deployment.domain} · Ports :{target.deployment.appPort} / :
                {target.deployment.appPort + 100} ({target.deployment.nodeName})
              </div>
            )}
            {target.mode === 'repo' && linkedDepsCount > 0 && (
              <div className="font-mono text-[11px] text-amber-600 dark:text-amber-400">
                {linkedDepsCount} déploiement(s) associé(s) seront également retirés.
              </div>
            )}
            {githubOwnerRepo && (
              <div className="flex items-center gap-1.5 font-mono text-[11px] text-cyan-700 dark:text-cyan-400 truncate">
                <GitBranch className="w-3.5 h-3.5 shrink-0" />
                <span>Dépôt GitHub lié : {githubOwnerRepo}</span>
              </div>
            )}
          </div>

          {/* Granular Cleanup Checkboxes */}
          <div className="space-y-2.5">
            <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/30 cursor-pointer">
              <input
                type="checkbox"
                checked={stopContainers}
                onChange={(e) => setStopContainers(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-cyan-600"
              />
              <div className="text-xs space-y-0.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Arrêter les conteneurs Docker, routes Proxy &amp; sondes SLA
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Exécute <code>docker compose down -v</code> (local ou SSH distant), supprime la route Nginx/Traefik, la sonde SLA et les previews PR associées.
                </div>
              </div>
            </label>

            {target.mode === 'deployment' ? (
              <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/30 cursor-pointer">
                <input
                  type="checkbox"
                  checked={deleteRepoWorkspace}
                  onChange={(e) => setDeleteRepoWorkspace(e.target.checked)}
                  className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-cyan-600"
                />
                <div className="text-xs space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Supprimer le dossier local du code et le dépôt Git Sync
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Efface définitivement <code>{workspacePath}</code> du serveur. Décochez pour ne retirer que la fiche de déploiement.
                  </div>
                </div>
              </label>
            ) : (
              <div className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#06090F]/50">
                <CheckCircle2 className="w-4 h-4 text-red-500 shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Suppression du dossier local &amp; des fiches déployées
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Efface <code>{workspacePath}</code> du serveur ainsi que toutes les fiches de déploiement associées.
                  </div>
                </div>
              </div>
            )}

            <label className="flex items-start gap-3 p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/30 cursor-pointer">
              <input
                type="checkbox"
                checked={purgeBackupsAndVault}
                onChange={(e) => setPurgeBackupsAndVault(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-cyan-600"
              />
              <div className="text-xs space-y-0.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Purger le coffre chiffré .env et les cibles de sauvegarde
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Supprime les fichiers vault production/staging et retire les tâches de backup liées.
                </div>
              </div>
            </label>

            {githubOwnerRepo && (
              <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/15 p-3 space-y-2.5">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteGithubRemote}
                    onChange={(e) => setDeleteGithubRemote(e.target.checked)}
                    className="mt-0.5 rounded border-red-400 text-red-600"
                  />
                  <div className="text-xs space-y-0.5">
                    <div className="font-semibold text-red-700 dark:text-red-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Supprimer aussi le dépôt sur GitHub ({githubOwnerRepo})</span>
                    </div>
                    <div className="text-[11px] text-red-700/80 dark:text-red-300/80">
                      Action irréversible sur GitHub. Nécessite un jeton PAT disposant du scope{' '}
                      <code>delete_repo</code>.
                    </div>
                  </div>
                </label>

                {deleteGithubRemote && (
                  <div className="pl-7 space-y-2">
                    {githubStatus?.envTokenConfigured && (
                      <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
                        <span>
                          {hasDeleteScope
                            ? `Jeton serveur (@${githubStatus.githubUsername}) prêt (scope delete_repo détecté)`
                            : `Attention : le jeton serveur pourrait manquer du scope delete_repo`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowCustomPat((v) => !v)}
                          className="text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                        >
                          {showCustomPat ? 'Utiliser jeton serveur' : 'Saisir un PAT spécifique'}
                        </button>
                      </div>
                    )}
                    {(!githubStatus?.envTokenConfigured || showCustomPat) && (
                      <div>
                        <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                          <KeyRound className="w-3 h-3" />
                          <span>Jeton PAT GitHub avec scope delete_repo</span>
                        </label>
                        <input
                          type="password"
                          name="gh_delete_repo_pat"
                          autoComplete="new-password"
                          data-lpignore="true"
                          data-1p-ignore="true"
                          value={githubToken}
                          onChange={(e) => setGithubToken(e.target.value)}
                          placeholder="ghp_... ou github_pat_..."
                          className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-red-300 dark:border-red-900 bg-white dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
              {error}
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800/80">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white disabled:opacity-50 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{submitting ? 'Suppression en cours...' : 'Confirmer la suppression'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
