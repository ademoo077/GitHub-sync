import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  FileCode2,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  ComponentCredentials,
  OperatorRole,
  ProjectComponentView,
} from '../types';
import { AddComponentModal } from './AddComponentModal';
import { StackLogoSvg } from './StackLogoSvg';

interface ProjectComponentsSectionProps {
  projectId: string;
  projectName: string;
  userRole: OperatorRole;
  isAr: boolean;
  onNotify: (message: string, isError?: boolean) => void;
}

const TYPE_LABELS: Record<string, string> = {
  postgres: 'PostgreSQL',
  redis: 'Redis',
  s3: 'Stockage S3',
};

function getCredentialEntries(creds: ComponentCredentials): Array<{ key: string; label: string; value: string; secret?: boolean }> {
  if (creds.type === 'postgres') {
    return [
      { key: 'host', label: 'Hôte', value: creds.host },
      { key: 'port', label: 'Port', value: String(creds.port) },
      { key: 'database', label: 'Base', value: creds.database },
      { key: 'username', label: 'Utilisateur', value: creds.username },
      { key: 'password', label: 'Mot de passe', value: creds.password, secret: true },
      { key: 'url', label: 'URL', value: creds.url, secret: true },
    ];
  }
  if (creds.type === 'redis') {
    return [
      { key: 'host', label: 'Hôte', value: creds.host },
      { key: 'port', label: 'Port', value: String(creds.port) },
      { key: 'password', label: 'Mot de passe', value: creds.password, secret: true },
      { key: 'url', label: 'URL', value: creds.url, secret: true },
    ];
  }
  return [
    { key: 'endpoint', label: 'Endpoint', value: creds.endpoint },
    { key: 'bucket', label: 'Bucket', value: creds.bucket },
    { key: 'region', label: 'Région', value: creds.region },
    { key: 'accessKey', label: 'Access Key', value: creds.accessKey },
    { key: 'secretKey', label: 'Secret Key', value: creds.secretKey, secret: true },
  ];
}

export function ProjectComponentsSection({
  projectId,
  projectName,
  userRole,
  isAr,
  onNotify,
}: ProjectComponentsSectionProps) {
  const [components, setComponents] = useState<ProjectComponentView[]>([]);
  const [loading, setLoading] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [revealedMap, setRevealedMap] = useState<Record<string, ComponentCredentials>>({});
  const [composeMap, setComposeMap] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Delete confirmation modal state (requires exact name typing)
  const [deleteTarget, setDeleteTarget] = useState<ProjectComponentView | null>(null);
  const [confirmName, setConfirmName] = useState('');
  const [deleting, setDeleting] = useState(false);

  const canAdd = userRole === 'secops-lead' || userRole === 'backend-dev';

  const loadComponents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listProjectComponents(projectId);
      setComponents(res.components);
    } catch {
      setComponents([]);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    setRevealedMap({});
    setComposeMap({});
    void loadComponents();
  }, [loadComponents]);

  const copyValue = async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(key);
      setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
      onNotify(`${label} copié.`);
    } catch {
      onNotify('Copie impossible dans le presse-papiers.', true);
    }
  };

  const handleToggleReveal = async (cmp: ProjectComponentView) => {
    if (revealedMap[cmp.id]) {
      setRevealedMap((prev) => {
        const next = { ...prev };
        delete next[cmp.id];
        return next;
      });
      return;
    }
    setBusyId(`reveal-${cmp.id}`);
    try {
      const res = await api.revealComponentCredentials(cmp.id);
      setRevealedMap((prev) => ({ ...prev, [cmp.id]: res.credentials }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Accès refusé', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyEnv = async (cmp: ProjectComponentView) => {
    const existing = revealedMap[cmp.id];
    if (existing) {
      await copyValue(`env-${cmp.id}`, existing.envBlock, 'Bloc .env');
      return;
    }
    setBusyId(`env-${cmp.id}`);
    try {
      const res = await api.revealComponentCredentials(cmp.id);
      setRevealedMap((prev) => ({ ...prev, [cmp.id]: res.credentials }));
      await copyValue(`env-${cmp.id}`, res.credentials.envBlock, 'Bloc .env');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Accès refusé', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleCompose = async (cmp: ProjectComponentView) => {
    if (composeMap[cmp.id]) {
      setComposeMap((prev) => {
        const next = { ...prev };
        delete next[cmp.id];
        return next;
      });
      return;
    }
    setBusyId(`compose-${cmp.id}`);
    try {
      const res = await api.getComponentCompose(cmp.id);
      setComposeMap((prev) => ({ ...prev, [cmp.id]: res.composeYaml }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Accès refusé', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleRestart = async (cmp: ProjectComponentView) => {
    setBusyId(`restart-${cmp.id}`);
    try {
      await api.restartComponent(cmp.id);
      await loadComponents();
      onNotify(`Composant « ${cmp.name} » redémarré.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Redémarrage impossible', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleRegenerate = async (cmp: ProjectComponentView) => {
    setBusyId(`regen-${cmp.id}`);
    try {
      const res = await api.regenerateComponentCredentials(cmp.id);
      setRevealedMap((prev) => ({ ...prev, [cmp.id]: res.credentials }));
      await loadComponents();
      onNotify(`Identifiants régénérés pour « ${cmp.name} ».`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Régénération impossible', true);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await api.deleteComponent(deleteTarget.id, confirmName.trim());
      setRevealedMap((prev) => {
        const next = { ...prev };
        delete next[deleteTarget.id];
        return next;
      });
      setDeleteTarget(null);
      setConfirmName('');
      await loadComponents();
      onNotify(`Composant supprimé (sauvegarde : ${res.backupPath}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Database className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {isAr ? 'المكونات' : 'Composants'}
          </h2>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {components.length}
          </span>
        </div>
        {canAdd && (
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 min-h-[34px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            <Plus className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>{isAr ? 'إضافة' : 'Ajouter'}</span>
          </button>
        )}
      </div>

      {loading ? (
        <div className="h-24 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse" />
      ) : components.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-800 px-4 py-7 flex flex-col items-center gap-2 text-center text-xs text-slate-500 dark:text-slate-400">
          <Database className="w-5 h-5 text-slate-400/80" aria-hidden="true" />
          <span>
            {isAr
              ? 'لا توجد مكونات بيانات بعد (PostgreSQL أو Redis أو تخزين S3).'
              : 'Aucun composant (PostgreSQL, Redis, Stockage S3) rattaché à ce projet.'}
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {components.map((cmp) => {
            const revealed = revealedMap[cmp.id];
            const composeYaml = composeMap[cmp.id];
            return (
              <div
                key={cmp.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <StackLogoSvg id={cmp.type} className="w-8 h-8 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {cmp.name}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 tabular-nums">
                        <span>{TYPE_LABELS[cmp.type] || cmp.type}</span>
                        <span aria-hidden="true">·</span>
                        <span>{cmp.environment}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          {cmp.host}:{cmp.port}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {cmp.runtimeMode === 'docker-live' ? 'Actif' : 'Compose prêt'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Action row */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {cmp.permissions.canReveal && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === `reveal-${cmp.id}`}
                        onClick={() => void handleToggleReveal(cmp)}
                        className="inline-flex items-center gap-1.5 px-2.5 min-h-[34px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                        <span>{revealed ? 'Masquer' : 'Afficher'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `env-${cmp.id}`}
                        onClick={() => void handleCopyEnv(cmp)}
                        className="inline-flex items-center gap-1.5 px-2.5 min-h-[34px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {copiedId === `env-${cmp.id}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>Copier le bloc .env</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyId === `compose-${cmp.id}`}
                        onClick={() => void handleToggleCompose(cmp)}
                        className="inline-flex items-center gap-1.5 px-2.5 min-h-[34px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <FileCode2 className="w-3.5 h-3.5" />
                        <span>Compose</span>
                      </button>
                    </>
                  )}
                  {cmp.permissions.canRestart && (
                    <button
                      type="button"
                      disabled={busyId === `restart-${cmp.id}`}
                      onClick={() => void handleRestart(cmp)}
                      className="inline-flex items-center gap-1.5 px-2.5 min-h-[34px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Redémarrer</span>
                    </button>
                  )}
                  {cmp.permissions.canRegenerate && (
                    <button
                      type="button"
                      disabled={busyId === `regen-${cmp.id}`}
                      onClick={() => void handleRegenerate(cmp)}
                      className="inline-flex items-center gap-1.5 px-2.5 min-h-[34px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Régénérer</span>
                    </button>
                  )}
                  {cmp.permissions.canDelete && (
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteTarget(cmp);
                        setConfirmName('');
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 min-h-[34px] text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Supprimer</span>
                    </button>
                  )}
                </div>

                {/* Masked or Revealed credentials */}
                {revealed ? (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                    {getCredentialEntries(revealed).map((entry) => (
                      <div
                        key={entry.key}
                        className="flex items-center justify-between gap-2 text-xs font-mono"
                      >
                        <span className="text-slate-500 dark:text-slate-400 shrink-0">
                          {entry.label}
                        </span>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-slate-900 dark:text-slate-100 truncate">
                            {entry.value}
                          </span>
                          <button
                            type="button"
                            aria-label={`Copier ${entry.label}`}
                            onClick={() =>
                              void copyValue(`${cmp.id}-${entry.key}`, entry.value, entry.label)
                            }
                            className="inline-flex items-center justify-center w-6 h-6 rounded text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-300 shrink-0 cursor-pointer"
                          >
                            {copiedId === `${cmp.id}-${entry.key}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-1">
                    {cmp.permissions.canReveal
                      ? `Identifiants chiffrés · masqués (${cmp.credentialsMasked.password || cmp.credentialsMasked.secretKey || '••••'})`
                      : 'Identifiants réservés aux rôles autorisés.'}
                  </div>
                )}

                {composeYaml && (
                  <pre className="mt-2 p-3 rounded-lg bg-slate-50 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-60">
                    {composeYaml}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      )}

      <AddComponentModal
        open={addOpen}
        projectId={projectId}
        projectName={projectName}
        userRole={userRole}
        isAr={isAr}
        onClose={() => setAddOpen(false)}
        onCreated={async (cmp) => {
          await loadComponents();
          onNotify(`Composant « ${cmp.name} » (${cmp.environment}) créé.`);
        }}
      />

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Supprimer le composant"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs fade-in"
            onClick={() => !deleting && setDeleteTarget(null)}
          />
          <form
            onSubmit={handleConfirmDelete}
            className="modal-enter relative w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Supprimer « {deleteTarget.name} »
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                aria-label="Fermer"
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Une sauvegarde de métadonnées sera créée avant la suppression. Saisissez{' '}
              <strong className="font-mono text-slate-900 dark:text-slate-100">
                {deleteTarget.name}
              </strong>{' '}
              pour confirmer.
            </p>
            <input
              type="text"
              required
              autoFocus
              value={confirmName}
              onChange={(e) => setConfirmName(e.target.value)}
              placeholder={deleteTarget.name}
              className="w-full min-h-[40px] px-3 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 min-h-[38px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={deleting || confirmName.trim() !== deleteTarget.name}
                className="px-4 min-h-[38px] text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-500 text-white disabled:opacity-40 cursor-pointer"
              >
                {deleting ? 'Suppression...' : 'Confirmer'}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
