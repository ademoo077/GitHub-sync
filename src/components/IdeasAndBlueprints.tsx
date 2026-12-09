import { useState } from 'react';
import { Check, Copy, Plus, ShieldCheck, X } from 'lucide-react';
import type { PostPullAction, RepoStatusDetail, SyncPolicy } from '../types';

interface IdeasAndBlueprintsProps {
  detail: RepoStatusDetail;
  onApplyPolicy: (patch: Partial<SyncPolicy>) => Promise<void>;
}

export function IdeasAndBlueprints({ detail, onApplyPolicy }: IdeasAndBlueprintsProps) {
  const [newProtectedPath, setNewProtectedPath] = useState('');
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);

  const policy = detail.repo.policy;
  const webhookUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/api/webhook/github` : '/api/webhook/github';

  const applyWithFeedback = async (id: string, patch: Partial<SyncPolicy>) => {
    setApplyingId(id);
    try {
      await onApplyPolicy(patch);
    } finally {
      setApplyingId(null);
    }
  };

  const handleAddProtectedPath = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProtectedPath.trim();
    if (!trimmed) return;
    if (!policy.protectedPaths.includes(trimmed)) {
      await applyWithFeedback('protected', {
        protectedPaths: [...policy.protectedPaths, trimmed],
      });
    }
    setNewProtectedPath('');
  };

  const handleRemoveProtectedPath = async (target: string) => {
    await applyWithFeedback('protected', {
      protectedPaths: policy.protectedPaths.filter((p) => p !== target),
    });
  };

  const copyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl);
      setCopiedWebhook(true);
      setTimeout(() => setCopiedWebhook(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6">
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Idées &amp; Architectures de Synchronisation Bidirectionnelle
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
          Chaque modèle ci-dessous résout un problème concret lorsque vous modifiez votre code à la fois sur le serveur déployé et sur GitHub. Cliquez pour appliquer directement la stratégie au dépôt actif (<span className="font-mono">{detail.repo.name}</span>).
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Idea 01: Anti-Conflict Rebase + Auto-Stash */}
        <article className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              01. Anti-Conflit · Recommandé en production
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Stratégie Rebase + Auto-Stash
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Met automatiquement de côté les modifications non commitées sur le serveur (<code className="font-mono text-xs">git pull --rebase --autostash</code>), applique les commits GitHub proprement, puis réapplique vos changements serveur au sommet sans commit de fusion parasite.
            </p>
          </div>
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-3">
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              Actuel : {policy.strategy}
            </span>
            <button
              type="button"
              disabled={applyingId === 'rebase' || policy.strategy === 'rebase-autostash'}
              onClick={() => applyWithFeedback('rebase', { strategy: 'rebase-autostash' })}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {policy.strategy === 'rebase-autostash' ? 'Activée' : 'Activer Rebase + Auto-Stash'}
            </button>
          </div>
        </article>

        {/* Idea 02: Staging Branch Guard */}
        <article className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              02. Sécurité de branche · Revue par Pull Request
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Branche Tampon Serveur ({policy.stagingBranchName})
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Évite de pousser directement du serveur vers <code className="font-mono text-xs">main</code>. Les changements faits sur le serveur sont envoyés vers une branche tampon dédiée pour relecture et fusion via Pull Request sur GitHub.
            </p>
          </div>
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-3">
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              {policy.useStagingBranch ? `Push → ${policy.stagingBranchName}` : `Push direct → ${detail.currentBranch}`}
            </span>
            <button
              type="button"
              disabled={applyingId === 'staging'}
              onClick={() =>
                applyWithFeedback('staging', { useStagingBranch: !policy.useStagingBranch })
              }
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                policy.useStagingBranch
                  ? 'border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-white'
              }`}
            >
              {policy.useStagingBranch ? 'Revenir en push direct' : 'Activer la branche tampon'}
            </button>
          </div>
        </article>

        {/* Idea 03: Protected Paths / .syncignore */}
        <article className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              03. Isolation des secrets &amp; données serveur
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Chemins protégés (.gitignore / .syncignore)
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Empêche les fichiers sensibles du serveur (<code className="font-mono text-xs">.env</code>, uploads, logs) d’être poussés sur GitHub ou écrasés lors d’une synchronisation.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {policy.protectedPaths.map((p) => (
                <span
                  key={p}
                  className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md px-2 py-1"
                >
                  {p}
                  <button
                    type="button"
                    aria-label={`Retirer ${p}`}
                    onClick={() => handleRemoveProtectedPath(p)}
                    className="text-slate-400 hover:text-red-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleAddProtectedPath}
            className="pt-3 border-t border-slate-200 dark:border-slate-800/90 flex items-center gap-2"
          >
            <input
              type="text"
              value={newProtectedPath}
              onChange={(e) => setNewProtectedPath(e.target.value)}
              placeholder="Ajouter un chemin (ex: storage/)"
              className="flex-1 min-w-0 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={!newProtectedPath.trim() || applyingId === 'protected'}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Protéger
            </button>
          </form>
        </article>

        {/* Idea 04: Bidirectional Webhook + Post-Deploy Hook */}
        <article className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              04. Temps réel &amp; Déploiement continu
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Webhook GitHub + Hook Post-Pull sécurisé
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Déclenchez un <code className="font-mono text-xs">git pull</code> instantané dès qu’un commit arrive sur GitHub (vérifié par signature HMAC-SHA256) et reconstruisez votre plateforme automatiquement.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-300">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={copyWebhook}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedWebhook ? 'Copié' : 'Copier'}
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
            <select
              value={policy.postPullAction}
              onChange={(e) =>
                applyWithFeedback('hook', { postPullAction: e.target.value as PostPullAction })
              }
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-100"
            >
              <option value="none">Hook : Aucun</option>
              <option value="npm_install">Hook : npm install</option>
              <option value="npm_build">Hook : npm run build</option>
              <option value="npm_install_and_build">Hook : npm install + build</option>
            </select>

            <button
              type="button"
              onClick={() =>
                applyWithFeedback('webhook', { autoSyncOnWebhook: !policy.autoSyncOnWebhook })
              }
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                policy.autoSyncOnWebhook
                  ? 'border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-white'
              }`}
            >
              {policy.autoSyncOnWebhook ? 'Auto-Sync Webhook : Actif' : 'Activer Auto-Sync Webhook'}
            </button>
          </div>
        </article>

        {/* Idea 05: Pre-Sync Snapshot & Rollback */}
        <article className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              05. Filet de sécurité serveur
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Snapshot automatique pré-synchronisation
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Crée un tag Git horodaté (<code className="font-mono text-xs">backup/pre-sync-*</code>) avant toute mise à jour entrante afin de restaurer votre plateforme serveur en 1 clic si un déploiement échoue.
            </p>
          </div>
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              {detail.snapshots.length} snapshot(s) disponible(s)
            </span>
            <button
              type="button"
              onClick={() => applyWithFeedback('snap', { autoSnapshot: !policy.autoSnapshot })}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                policy.autoSnapshot
                  ? 'border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-white'
              }`}
            >
              {policy.autoSnapshot ? 'Snapshot : Activé' : 'Activer Snapshot Auto'}
            </button>
          </div>
        </article>

        {/* Idea 06: Drift Polling */}
        <article className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              06. Surveillance proactive
            </div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Détection de dérive (Drift Detection)
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Vérifie périodiquement <code className="font-mono text-xs">git fetch</code> en arrière-plan pour détecter immédiatement si GitHub et le serveur divergent avant que les conflits ne s’accumulent.
            </p>
          </div>
          <div className="pt-3 border-t border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              Intervalle de vérification :
            </span>
            <select
              value={policy.driftIntervalMinutes}
              onChange={(e) =>
                applyWithFeedback('drift', { driftIntervalMinutes: Number(e.target.value) })
              }
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-100"
            >
              <option value={0}>Manuel uniquement</option>
              <option value={1}>Toutes les 1 min</option>
              <option value={5}>Toutes les 5 min</option>
              <option value={15}>Toutes les 15 min</option>
            </select>
          </div>
        </article>
      </div>
    </div>
  );
}
