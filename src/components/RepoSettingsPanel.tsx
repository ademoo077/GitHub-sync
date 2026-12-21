import { useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import type { PostPullAction, RepoStatusDetail, SyncPolicy, SyncStrategy } from '../types';

interface RepoSettingsPanelProps {
  open: boolean;
  detail: RepoStatusDetail;
  onClose: () => void;
  onSave: (
    patch: Partial<SyncPolicy> & { token?: string; clearToken?: boolean; branch?: string }
  ) => Promise<void>;
  onDeleteRepo: () => Promise<void>;
}

export function RepoSettingsPanel({
  open,
  detail,
  onClose,
  onSave,
  onDeleteRepo,
}: RepoSettingsPanelProps) {
  const [strategy, setStrategy] = useState<SyncStrategy>(detail.repo.policy.strategy);
  const [postPullAction, setPostPullAction] = useState<PostPullAction>(
    detail.repo.policy.postPullAction
  );
  const [branch, setBranch] = useState(detail.currentBranch);
  const [stagingBranchName, setStagingBranchName] = useState(detail.repo.policy.stagingBranchName);
  const [useStagingBranch, setUseStagingBranch] = useState(detail.repo.policy.useStagingBranch);
  const [autoSnapshot, setAutoSnapshot] = useState(detail.repo.policy.autoSnapshot);
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open, saving]);

  if (!open) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave({
        strategy,
        postPullAction,
        useStagingBranch,
        stagingBranchName,
        autoSnapshot,
        branch: branch !== detail.currentBranch ? branch : undefined,
        token: token.trim() || undefined,
      });
      setToken('');
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="repo-settings-title"
    >
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs fade-in"
        onClick={() => !saving && onClose()}
      />
      <div className="modal-enter relative w-full max-w-lg max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-2 shrink-0">
          <h2
            id="repo-settings-title"
            className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
          >
            Paramètres de synchronisation · {detail.repo.name}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4 overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Stratégie de fusion
              </label>
              <select
                value={strategy}
                onChange={(e) => setStrategy(e.target.value as SyncStrategy)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
              >
                <option value="rebase-autostash">Rebase + Auto-Stash</option>
                <option value="merge">Merge classique</option>
                <option value="ff-only">Fast-Forward uniquement</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Branche locale active
              </label>
              <select
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
              >
                {detail.branches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Hook post-pull sécurisé
              </label>
              <select
                value={postPullAction}
                onChange={(e) => setPostPullAction(e.target.value as PostPullAction)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
              >
                <option value="none">Aucun</option>
                <option value="npm_install">npm install</option>
                <option value="npm_build">npm run build</option>
                <option value="npm_install_and_build">npm install + build</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Branche tampon Serveur → GitHub
              </label>
              <input
                type="text"
                value={stagingBranchName}
                onChange={(e) => setStagingBranchName(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={useStagingBranch}
                onChange={(e) => setUseStagingBranch(e.target.checked)}
              />
              Pousser vers la branche tampon
            </label>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSnapshot}
                onChange={(e) => setAutoSnapshot(e.target.checked)}
              />
              Créer un snapshot avant Pull/Sync
            </label>
          </div>

          {!detail.repo.isSandbox && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Jeton GitHub (PAT en mémoire serveur uniquement)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  name="repo_settings_pat"
                  autoComplete="new-password"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={
                    detail.repo.hasToken
                      ? 'Jeton configuré en session (laisser vide pour conserver)'
                      : 'ghp_... (requis pour Push privé)'
                  }
                  className="flex-1 min-w-0 px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                />
                {detail.repo.hasToken && (
                  <button
                    type="button"
                    onClick={() => onSave({ clearToken: true })}
                    className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer whitespace-nowrap"
                  >
                    Effacer
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={async () => {
                await onDeleteRepo();
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Supprimer le dépôt
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
              >
                {saving ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
