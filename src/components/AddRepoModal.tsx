import { useEffect, useState } from 'react';
import { CheckCircle2, GitBranch, Lock, Unlock, X } from 'lucide-react';
import { api } from '../api';
import type { GithubConfigStatus } from '../types';

interface AddRepoModalProps {
  open: boolean;
  onClose: () => void;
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

export function AddRepoModal({ open, onClose, onSubmit }: AddRepoModalProps) {
  const [mode, setMode] = useState<'github' | 'github-create' | 'sandbox'>('github-create');
  const [remoteUrl, setRemoteUrl] = useState('https://github.com/ademoo077/ademoo077');
  const [githubRepoName, setGithubRepoName] = useState('');
  const [description, setDescription] = useState('');
  const [privateRepo, setPrivateRepo] = useState(true);
  const [org, setOrg] = useState('');
  const [name, setName] = useState('');
  const [branch, setBranch] = useState('main');
  const [token, setToken] = useState('');
  const [githubStatus, setGithubStatus] = useState<GithubConfigStatus | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    void api
      .getGithubStatus()
      .then(setGithubStatus)
      .catch(() => setGithubStatus(null));
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onSubmit({
        mode,
        name: name.trim() || undefined,
        remoteUrl: mode === 'github' ? remoteUrl.trim() : undefined,
        githubRepoName: mode === 'github-create' ? githubRepoName.trim() : undefined,
        description: mode === 'github-create' ? description.trim() || undefined : undefined,
        privateRepo: mode === 'github-create' ? privateRepo : undefined,
        org: mode === 'github-create' ? org.trim() || undefined : undefined,
        branch: branch.trim() || undefined,
        token: token.trim() || undefined,
      });
      setGithubRepoName('');
      setDescription('');
      setName('');
      setToken('');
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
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

          {githubStatus?.envTokenConfigured && mode !== 'sandbox' && (
            <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-lg px-3 py-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Jeton serveur <code>GITHUB_TOKEN</code> actif
                {githubStatus.githubUsername ? ` (@${githubStatus.githubUsername})` : ''}. Vous pouvez laisser le champ PAT vide ou le surcharger.
              </span>
            </div>
          )}

          {mode === 'github-create' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Nom du nouveau dépôt GitHub *
                  </label>
                  <input
                    type="text"
                    required
                    value={githubRepoName}
                    onChange={(e) => setGithubRepoName(e.target.value)}
                    placeholder="api-portail-alger"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Organisation GitHub (optionnel)
                  </label>
                  <input
                    type="text"
                    value={org}
                    onChange={(e) => setOrg(e.target.value)}
                    placeholder="Vide = compte personnel"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Nom affiché local (optionnel)
                  </label>
                  <input
                    type="text"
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
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Service géré par SecOps & Git Sync — Wilaya d'Alger"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Jeton GitHub (PAT avec scope <code>repo</code> — mémoire serveur uniquement)
                </label>
                <input
                  type="password"
                  required={!githubStatus?.envTokenConfigured}
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={
                    githubStatus?.envTokenConfigured
                      ? 'Utilise GITHUB_TOKEN serveur par défaut (ou saisir un autre PAT)'
                      : 'github_pat_... ou ghp_...'
                  }
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                />
              </div>
            </>
          ) : mode === 'github' ? (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  URL du dépôt GitHub (HTTPS)
                </label>
                <input
                  type="url"
                  required
                  value={remoteUrl}
                  onChange={(e) => setRemoteUrl(e.target.value)}
                  placeholder="https://github.com/utilisateur/depot"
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
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                    placeholder="main"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Jeton GitHub (PAT — conservé uniquement en mémoire serveur)
                </label>
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Optionnel pour dépôts publics, requis pour Push / privé"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
                />
              </div>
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

          <div className="px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] text-[11px] font-mono text-slate-600 dark:text-slate-400">
            Emplacement serveur :{' '}
            <span className="text-cyan-700 dark:text-cyan-400">
              .git-sync-workspaces/{slugPreview}/
            </span>
          </div>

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
                ? 'Créer sur GitHub et connecter'
                : 'Connecter le dépôt'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
