import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  FileCode2,
  Globe,
  HardDrive,
  Network,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AppEnvironment,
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
  activeEnv: AppEnvironment;
  lanServerHost?: string;
  onNotify: (message: string, isError?: boolean) => void;
}

const TYPE_LABELS: Record<string, string> = {
  postgres: 'PostgreSQL',
  redis: 'Redis',
  s3: 'Stockage S3 (Garage / MinIO)',
};

function getCredentialEntries(
  creds: ComponentCredentials,
  fallbackHost: string
): Array<{ key: string; label: string; value: string; secret?: boolean }> {
  if (creds.type === 'postgres') {
    const extHost = creds.externalHost || fallbackHost;
    return [
      { key: 'externalHost', label: 'Hôte LAN', value: extHost },
      { key: 'port', label: 'Port', value: String(creds.port) },
      { key: 'database', label: 'Base', value: creds.database },
      { key: 'username', label: 'Utilisateur', value: creds.username },
      { key: 'password', label: 'Mot de passe', value: creds.password, secret: true },
      { key: 'externalUrl', label: 'URL LAN', value: creds.externalUrl || creds.url, secret: true },
      { key: 'internalHost', label: 'Conteneur Docker', value: creds.internalHost },
    ];
  }
  if (creds.type === 'redis') {
    const extHost = creds.externalHost || fallbackHost;
    return [
      { key: 'externalHost', label: 'Hôte LAN', value: extHost },
      { key: 'port', label: 'Port', value: String(creds.port) },
      { key: 'password', label: 'Mot de passe', value: creds.password, secret: true },
      { key: 'externalUrl', label: 'URL LAN', value: creds.externalUrl || creds.url, secret: true },
      { key: 'internalHost', label: 'Conteneur Docker', value: creds.internalHost },
    ];
  }
  return [
    { key: 'endpoint', label: 'Endpoint LAN', value: creds.externalEndpoint || creds.endpoint },
    { key: 'bucket', label: 'Bucket', value: creds.bucket },
    { key: 'region', label: 'Région', value: creds.region },
    { key: 'accessKey', label: 'Access Key', value: creds.accessKey },
    { key: 'secretKey', label: 'Secret Key', value: creds.secretKey, secret: true },
    { key: 'internalEndpoint', label: 'Endpoint Docker', value: creds.internalEndpoint },
  ];
}

export function ProjectComponentsSection({
  projectId,
  projectName,
  userRole,
  isAr,
  activeEnv,
  lanServerHost = '192.168.117.144',
  onNotify,
}: ProjectComponentsSectionProps) {
  const [components, setComponents] = useState<ProjectComponentView[]>([]);
  const [serverHost, setServerHost] = useState(lanServerHost);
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
  const isProd = activeEnv === 'production';

  useEffect(() => {
    setServerHost(lanServerHost);
  }, [lanServerHost]);

  const loadComponents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listProjectComponents(projectId);
      setComponents(res.components);
      if (res.lanNetwork?.serverHost) {
        setServerHost(res.lanNetwork.serverHost);
      }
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

  const stagingCount = useMemo(
    () => components.filter((c) => c.environment === 'staging').length,
    [components]
  );
  const productionCount = useMemo(
    () => components.filter((c) => c.environment === 'production').length,
    [components]
  );
  const visibleComponents = useMemo(
    () => components.filter((c) => c.environment === activeEnv),
    [components, activeEnv]
  );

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
      onNotify(`Composant « ${cmp.name} » (${cmp.environment}) redémarré.`);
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
      onNotify(`Identifiants régénérés pour « ${cmp.name} » (${cmp.environment}).`);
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
        <div className="flex flex-wrap items-center gap-2">
          <Database className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {isAr ? 'المكونات' : 'Composants'}
          </h2>
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 text-[10px] font-semibold uppercase rounded border ${
              isProd
                ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-300'
                : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${isProd ? 'bg-red-500' : 'bg-emerald-500'}`}
            />
            <span>{isProd ? 'Production' : 'Staging'}</span>
          </span>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {visibleComponents.length}
          </span>
          {components.length > 0 && (
            <span className="hidden sm:inline-flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 ms-1">
              <span className="text-emerald-600 dark:text-emerald-400">
                {stagingCount} stg
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-red-600 dark:text-red-400">
                {productionCount} prod
              </span>
            </span>
          )}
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
      ) : visibleComponents.length === 0 ? (
        <div
          className={`rounded-xl border border-dashed px-4 py-7 flex flex-col items-center gap-2 text-center text-xs text-slate-500 dark:text-slate-400 ${
            isProd
              ? 'border-red-300/70 dark:border-red-900/50 bg-red-50/20 dark:bg-red-950/10'
              : 'border-emerald-300/70 dark:border-emerald-900/50 bg-emerald-50/20 dark:bg-emerald-950/10'
          }`}
        >
          <Database className="w-5 h-5 text-slate-400/80" aria-hidden="true" />
          <span>
            {isAr
              ? `لا توجد مكونات بيانات في بيئة ${isProd ? 'Production' : 'Staging'} بعد.`
              : `Aucun composant (PostgreSQL, Redis, Stockage S3 / MinIO) en environnement ${isProd ? 'Production' : 'Staging'}.`}
          </span>
          {canAdd && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className={`mt-1 inline-flex items-center gap-1.5 px-3 min-h-[32px] text-xs font-semibold rounded-lg text-white cursor-pointer ${
                isProd
                  ? 'bg-red-600 hover:bg-red-500'
                  : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>
                {userRole === 'secops-lead'
                  ? isAr
                    ? 'إنشاء في كلا البيئتين'
                    : 'Créer en Staging + Production'
                  : isAr
                    ? 'إضافة مكون'
                    : 'Ajouter un composant'}
              </span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {visibleComponents.map((cmp) => {
            const revealed = revealedMap[cmp.id];
            const composeYaml = composeMap[cmp.id];
            const extHost = cmp.externalHost || serverHost;
            const extUrl =
              cmp.externalUrl ||
              (cmp.type === 'postgres'
                ? `postgresql://${extHost}:${cmp.port}`
                : cmp.type === 'redis'
                  ? `redis://${extHost}:${cmp.port}`
                  : `http://${extHost}:${cmp.port}`);
            const cmpIsProd = cmp.environment === 'production';

            return (
              <div
                key={cmp.id}
                className={`rounded-xl border bg-white dark:bg-[#0C121D] p-4 space-y-3 ${
                  cmpIsProd
                    ? 'border-red-200/80 dark:border-red-900/50 border-t-2 border-t-red-500'
                    : 'border-emerald-200/80 dark:border-emerald-900/50 border-t-2 border-t-emerald-500'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <StackLogoSvg id={cmp.type} className="w-8 h-8 shrink-0" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {cmp.name}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold uppercase rounded border ${
                            cmpIsProd
                              ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800/70 text-red-700 dark:text-red-300'
                              : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              cmpIsProd ? 'bg-red-500' : 'bg-emerald-500'
                            }`}
                          />
                          {cmpIsProd ? 'Prod' : 'Staging'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-1.5 tabular-nums mt-0.5">
                        <span>{TYPE_LABELS[cmp.type] || cmp.type}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">:{cmp.port}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {cmp.runtimeMode === 'docker-live' ? 'Actif' : 'Compose prêt'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Exposed LAN Address */}
                <div
                  className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 ${
                    cmpIsProd
                      ? 'bg-red-50/60 dark:bg-red-950/20 border-red-200/80 dark:border-red-900/40'
                      : 'bg-emerald-50/60 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-900/40'
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <Globe
                      className={`w-3.5 h-3.5 shrink-0 ${
                        cmpIsProd
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div className="text-[10px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {isAr ? 'العنوان الخارجي' : 'Adresse externe LAN'}
                      </div>
                      <div
                        dir="ltr"
                        className={`text-xs font-mono font-semibold truncate ${
                          cmpIsProd
                            ? 'text-red-700 dark:text-red-300'
                            : 'text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        {extUrl}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyValue(`addr-${cmp.id}`, extUrl, 'Adresse LAN')}
                    title="Copier l'adresse externe"
                    aria-label="Copier l'adresse externe"
                    className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-white/80 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white shrink-0 cursor-pointer"
                  >
                    {copiedId === `addr-${cmp.id}` ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>

                {/* Isolated container, network & volume strip */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 px-0.5">
                  <span className="inline-flex items-center gap-1 truncate max-w-full" title={cmp.internalHost}>
                    <Box className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{cmp.internalHost}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 truncate max-w-full" title={cmp.networkName}>
                    <Network className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{cmp.networkName}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 truncate max-w-full" title={cmp.volumeName}>
                    <HardDrive className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{cmp.volumeName}</span>
                  </span>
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
                        <span>{revealed ? 'Masquer' : 'Identifiants'}</span>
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
                        <span>Copier .env</span>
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
                  <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                    {getCredentialEntries(revealed, extHost).map((entry) => (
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
                      ? `Identifiants chiffrés · masqués (${cmp.credentialsMasked.password || cmp.credentialsMasked.secretKey || '••••'}) — cliquez « Identifiants » pour révéler`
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
        defaultEnvironment={activeEnv}
        isAr={isAr}
        onClose={() => setAddOpen(false)}
        onCreated={async (cmp, _creds, allCreated) => {
          await loadComponents();
          if (allCreated && allCreated.length > 1) {
            onNotify(
              `Composant « ${cmp.name} » créé en Staging et Production (instances isolées).`
            );
          } else {
            onNotify(`Composant « ${cmp.name} » (${cmp.environment}) créé.`);
          }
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
                Supprimer « {deleteTarget.name} » ({deleteTarget.environment})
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
              Une sauvegarde de métadonnées sera créée avant la suppression. Seule l’instance{' '}
              <strong className="font-mono">{deleteTarget.environment}</strong> sera supprimée.
              Saisissez{' '}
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
