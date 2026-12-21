import { useEffect, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { api } from '../api';
import type {
  ComponentCatalogItem,
  ComponentCredentials,
  ComponentEnvironment,
  ComponentType,
  OperatorRole,
  ProjectComponentView,
} from '../types';
import { StackTileSelector, type StackTileItem } from './StackTileSelector';

interface AddComponentModalProps {
  open: boolean;
  projectId: string;
  projectName?: string;
  userRole: OperatorRole;
  isAr?: boolean;
  onClose: () => void;
  onCreated: (component: ProjectComponentView, credentials: ComponentCredentials) => Promise<void> | void;
}

const LAST_COMPONENT_KEY = 'secops_last_component_type';

const FALLBACK_CATALOG: ComponentCatalogItem[] = [
  {
    type: 'postgres',
    shortName: 'PostgreSQL',
    image: 'postgres:18.7-alpine',
    volumeMountPath: '/var/lib/postgresql',
    cpuLimit: '1.0',
    memoryLimitMb: 1024,
    healthcheckSummary: 'pg_isready (10s)',
  },
  {
    type: 'redis',
    shortName: 'Redis',
    image: 'redis:8.2.13-alpine',
    volumeMountPath: '/data',
    cpuLimit: '0.5',
    memoryLimitMb: 512,
    healthcheckSummary: 'redis-cli ping (10s)',
  },
  {
    type: 's3',
    shortName: 'Stockage S3',
    engineLabel: 'Garage S3 (remplace MinIO archivé)',
    image: 'dxflrs/garage:v2.6.0',
    volumeMountPath: '/var/lib/garage/data',
    cpuLimit: '0.5',
    memoryLimitMb: 512,
    healthcheckSummary: 'garage status (15s)',
  },
];

export function AddComponentModal({
  open,
  projectId,
  projectName,
  userRole,
  isAr,
  onClose,
  onCreated,
}: AddComponentModalProps) {
  const isSecOpsLead = userRole === 'secops-lead';
  const [catalog, setCatalog] = useState<ComponentCatalogItem[]>(FALLBACK_CATALOG);
  const [componentType, setComponentType] = useState<ComponentType>(() => {
    try {
      const saved = window.localStorage.getItem(LAST_COMPONENT_KEY);
      if (saved === 'postgres' || saved === 'redis' || saved === 's3') return saved;
    } catch {
      // ignore storage errors
    }
    return 'postgres';
  });
  const [name, setName] = useState('');
  const [environment, setEnvironment] = useState<ComponentEnvironment>('staging');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{
    component: ProjectComponentView;
    credentials: ComponentCredentials;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCreated(null);
    setName('');
    setEnvironment('staging');
    setCopiedKey(null);
    void api
      .getComponentCatalog()
      .then((res) => {
        if (res.catalog?.length) setCatalog(res.catalog);
      })
      .catch(() => {
        setCatalog(FALLBACK_CATALOG);
      });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const tiles: StackTileItem[] = catalog.map((item) => ({
    id: item.type,
    shortName: item.shortName,
    ariaLabel: item.shortName,
    info: isSecOpsLead
      ? {
          title: item.engineLabel ? `${item.shortName} — ${item.engineLabel}` : item.shortName,
          runtimeImage: item.image,
          cpu: item.cpuLimit,
          memoryMb: item.memoryLimitMb,
          volumeMountPath: item.volumeMountPath,
          healthcheck: item.healthcheckSummary,
        }
      : undefined,
  }));

  const copyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      // clipboard blocked
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError(
        isAr ? 'أدخل اسماً من حرفين على الأقل.' : 'Saisissez un nom (au moins 2 caractères).'
      );
      return;
    }

    setSubmitting(true);
    try {
      try {
        window.localStorage.setItem(LAST_COMPONENT_KEY, componentType);
      } catch {
        // ignore
      }
      const res = await api.createProjectComponent(projectId, {
        type: componentType,
        name: trimmed,
        environment: isSecOpsLead ? environment : 'staging',
      });
      setCreated(res);
      await onCreated(res.component, res.credentials);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Création impossible.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'إضافة مكون' : 'Ajouter un composant'}
    >
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs fade-in"
        onClick={() => !submitting && onClose()}
      />
      <div className="modal-enter relative w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] shadow-2xl">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 sticky top-0 bg-white dark:bg-[#0C121D] z-10">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
            {created
              ? isAr
                ? 'تم إنشاء المكون'
                : 'Composant créé'
              : isAr
                ? 'إضافة مكون'
                : 'Ajouter un composant'}
          </h2>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Fermer'}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {created ? (
          <div className="p-5 space-y-4">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              {created.component.name} · {created.component.environment} ·{' '}
              <span className="font-mono tabular-nums">
                {created.component.host}:{created.component.port}
              </span>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Bloc .env
                </span>
                <button
                  type="button"
                  onClick={() => void copyText('env', created.credentials.envBlock)}
                  className="inline-flex items-center gap-1.5 px-2.5 min-h-[32px] text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedKey === 'env' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedKey === 'env' ? 'Copié' : 'Copier le bloc .env'}</span>
                </button>
              </div>
              <pre className="text-[11px] font-mono text-slate-800 dark:text-slate-200 overflow-x-auto leading-relaxed">
                {created.credentials.envBlock}
              </pre>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isAr
                ? 'تم تشفير بيانات الاعتماد في الخزنة. سيتم إخفاؤها افتراضياً عند إغلاق هذه النافذة.'
                : 'Ces identifiants sont chiffrés au repos dans le coffre. Ils resteront masqués par défaut après fermeture.'}
            </p>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white whitespace-nowrap cursor-pointer"
              >
                {isAr ? 'إغلاق' : 'Terminer'}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} autoComplete="off" className="p-5 space-y-4">
            <StackTileSelector
              items={tiles}
              value={componentType}
              onChange={(id) => setComponentType(id as ComponentType)}
              label={isAr ? 'نوع المكون' : 'Type de composant'}
              showInfoButton={isSecOpsLead}
              columnsClassName="grid-cols-3"
            />

            <div className="space-y-1.5">
              <label
                htmlFor="component-name-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                {isAr ? 'الاسم' : 'Nom'}
              </label>
              <input
                id="component-name-input"
                type="text"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={
                  componentType === 'postgres'
                    ? 'db-principale'
                    : componentType === 'redis'
                      ? 'cache-sessions'
                      : 'fichiers-medias'
                }
                className="w-full min-h-[42px] px-3 text-sm font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
              />
              {projectName && (
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {projectName} · {isSecOpsLead ? environment : 'staging'}
                </div>
              )}
            </div>

            {isSecOpsLead && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {isAr ? 'البيئة' : 'Environnement'}
                </span>
                <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800">
                  {(['staging', 'production'] as const).map((env) => (
                    <button
                      key={env}
                      type="button"
                      onClick={() => setEnvironment(env)}
                      className={`min-h-[36px] text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                        environment === env
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {env === 'staging' ? 'Staging' : 'Production'}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {error && (
              <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Annuler'}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
              >
                {submitting ? (isAr ? 'جاري الإنشاء...' : 'Création...') : isAr ? 'إنشاء' : 'Créer'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
