import { Fragment, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  GitMerge,
  Info,
  RefreshCw,
  RotateCcw,
  Search,
  Webhook,
  X,
  XCircle,
} from 'lucide-react';
import type { SyncLogEntry } from '../types';

interface SyncLogsViewProps {
  logs: SyncLogEntry[];
}

const DIRECTION_META: Record<
  SyncLogEntry['direction'],
  { label: string; icon: typeof Activity }
> = {
  bidirectional: { label: 'Bidirectionnel', icon: ArrowLeftRight },
  'github-to-server': { label: 'GitHub → Serveur', icon: ArrowDownToLine },
  'server-to-github': { label: 'Serveur → GitHub', icon: ArrowUpFromLine },
  fetch: { label: 'Inspection (Fetch)', icon: RefreshCw },
  webhook: { label: 'Webhook GitHub', icon: Webhook },
  rollback: { label: 'Rollback', icon: RotateCcw },
  'conflict-resolve': { label: 'Résolution conflit', icon: GitMerge },
};

function statusMeta(status: SyncLogEntry['status']) {
  switch (status) {
    case 'success':
      return {
        label: 'Réussi',
        cls: 'text-emerald-600 dark:text-emerald-400',
        icon: CheckCircle2,
      };
    case 'conflict':
      return {
        label: 'Conflit',
        cls: 'text-amber-600 dark:text-amber-400',
        icon: AlertTriangle,
      };
    case 'error':
      return {
        label: 'Erreur',
        cls: 'text-red-600 dark:text-red-400',
        icon: XCircle,
      };
    default:
      return {
        label: 'Info',
        cls: 'text-cyan-600 dark:text-cyan-400',
        icon: Info,
      };
  }
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function SyncLogsView({ logs }: SyncLogsViewProps) {
  const [query, setQuery] = useState('');
  const [dirFilter, setDirFilter] = useState<'all' | SyncLogEntry['direction']>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | SyncLogEntry['status']>('all');
  const [repoFilter, setRepoFilter] = useState<string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);

  const repoNames = useMemo(
    () => Array.from(new Set(logs.map((l) => l.repoName))).sort((a, b) => a.localeCompare(b)),
    [logs]
  );

  const stats = useMemo(() => {
    const success = logs.filter((l) => l.status === 'success').length;
    const conflict = logs.filter((l) => l.status === 'conflict').length;
    const error = logs.filter((l) => l.status === 'error').length;
    return { total: logs.length, success, conflict, error };
  }, [logs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((l) => {
      if (dirFilter !== 'all' && l.direction !== dirFilter) return false;
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (repoFilter !== 'all' && l.repoName !== repoFilter) return false;
      if (!q) return true;
      return (
        l.summary.toLowerCase().includes(q) ||
        l.repoName.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q) ||
        (l.commitHash || '').toLowerCase().includes(q)
      );
    });
  }, [logs, query, dirFilter, statusFilter, repoFilter]);

  const hasFilters =
    query.trim().length > 0 ||
    dirFilter !== 'all' ||
    statusFilter !== 'all' ||
    repoFilter !== 'all';

  const resetFilters = () => {
    setQuery('');
    setDirFilter('all');
    setStatusFilter('all');
    setRepoFilter('all');
  };

  const handleCopyHash = async (hash: string) => {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHash(hash);
      window.setTimeout(() => setCopiedHash((curr) => (curr === hash ? null : curr)), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const headers = [
      'Horodatage',
      'Dépôt',
      'Direction',
      'Statut',
      'Commit',
      'Résumé',
      'Détails',
      'Durée (ms)',
    ];
    const rows = filtered.map((log) => [
      escapeCsvCell(new Date(log.timestamp).toISOString()),
      escapeCsvCell(log.repoName),
      escapeCsvCell(DIRECTION_META[log.direction].label),
      escapeCsvCell(statusMeta(log.status).label),
      escapeCsvCell(log.commitHash || ''),
      escapeCsvCell(log.summary),
      escapeCsvCell(log.details || ''),
      escapeCsvCell(log.durationMs),
    ]);
    const csv =
      '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `journal-sync-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
      {/* Header & KPI Strip */}
      <div className="p-5 border-b border-slate-200 dark:border-slate-800/90 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-cyan-50 dark:bg-cyan-500/10 border border-cyan-200/80 dark:border-cyan-500/25 flex items-center justify-center shrink-0">
              <Activity className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Journal d’audit des synchronisations
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                {filtered.length} sur {logs.length} événement{logs.length > 1 ? 's' : ''} affiché
                {filtered.length > 1 ? 's' : ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="h-9 inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>

        {/* Clickable KPI Filters */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            aria-pressed={statusFilter === 'all'}
            className={`px-3 py-2 rounded-lg border text-start transition-colors cursor-pointer ${
              statusFilter === 'all'
                ? 'border-slate-400 dark:border-slate-500 bg-slate-100 dark:bg-slate-800/80'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Total</span>
              <Activity className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats.total}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter((prev) => (prev === 'success' ? 'all' : 'success'))}
            aria-pressed={statusFilter === 'success'}
            className={`px-3 py-2 rounded-lg border text-start transition-colors cursor-pointer ${
              statusFilter === 'success'
                ? 'border-emerald-500/70 bg-emerald-50 dark:bg-emerald-500/15'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] hover:border-emerald-400/50'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Réussis</span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {stats.success}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter((prev) => (prev === 'conflict' ? 'all' : 'conflict'))}
            aria-pressed={statusFilter === 'conflict'}
            className={`px-3 py-2 rounded-lg border text-start transition-colors cursor-pointer ${
              statusFilter === 'conflict'
                ? 'border-amber-500/70 bg-amber-50 dark:bg-amber-500/15'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] hover:border-amber-400/50'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Conflits</span>
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {stats.conflict}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter((prev) => (prev === 'error' ? 'all' : 'error'))}
            aria-pressed={statusFilter === 'error'}
            className={`px-3 py-2 rounded-lg border text-start transition-colors cursor-pointer ${
              statusFilter === 'error'
                ? 'border-red-500/70 bg-red-50 dark:bg-red-500/15'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] hover:border-red-400/50'
            }`}
          >
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>Erreurs</span>
              <XCircle className="w-3.5 h-3.5 text-red-500" />
            </div>
            <div className="text-base font-bold font-mono tabular-nums text-red-600 dark:text-red-400">
              {stats.error}
            </div>
          </button>
        </div>

        {/* Filter Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrer par message, dépôt, détail ou hash..."
              className="w-full h-9 ps-8 pe-8 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Effacer la recherche"
                className="absolute end-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {repoNames.length > 1 && (
            <select
              aria-label="Filtrer par dépôt"
              value={repoFilter}
              onChange={(e) => setRepoFilter(e.target.value)}
              className="h-9 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            >
              <option value="all">Tous dépôts</option>
              {repoNames.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          )}

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
            {(
              [
                ['all', 'Toutes'],
                ['bidirectional', '2 Sens'],
                ['github-to-server', 'Pull'],
                ['server-to-github', 'Push'],
                ['webhook', 'Webhooks'],
                ['rollback', 'Rollback'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setDirFilter(key)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  dirFilter === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="h-9 inline-flex items-center gap-1 px-2.5 text-xs font-medium text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Réinitialiser</span>
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-10 text-center space-y-3">
          <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
            Aucun événement ne correspond aux filtres sélectionnés.
          </div>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Réinitialiser les filtres</span>
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-start border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/90 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium text-start">Horodatage</th>
                <th className="py-2.5 px-4 font-medium text-start">Dépôt</th>
                <th className="py-2.5 px-4 font-medium text-start">Direction</th>
                <th className="py-2.5 px-4 font-medium text-start">Statut</th>
                <th className="py-2.5 px-4 font-medium text-start">Résumé</th>
                <th className="py-2.5 px-4 font-medium text-end">Durée</th>
                <th className="py-2.5 px-3 font-medium text-end w-10">
                  <span className="sr-only">Détails</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filtered.map((log) => {
                const st = statusMeta(log.status);
                const dir = DIRECTION_META[log.direction];
                const StIcon = st.icon;
                const DirIcon = dir.icon;
                const hasDetails = Boolean(log.details && log.details.trim().length > 0);
                const isExpanded = expandedId === log.id;

                return (
                  <Fragment key={log.id}>
                    <tr
                      className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors ${
                        isExpanded ? 'bg-slate-50/80 dark:bg-slate-800/30' : ''
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                        {new Date(log.timestamp).toLocaleString('fr-FR', {
                          day: '2-digit',
                          month: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </td>
                      <td className="py-2.5 px-4 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {log.repoName}
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <DirIcon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{dir.label}</span>
                        </span>
                      </td>
                      <td
                        className={`py-2.5 px-4 text-xs font-semibold whitespace-nowrap ${st.cls}`}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <StIcon className="w-3.5 h-3.5 shrink-0" />
                          <span>{st.label}</span>
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-xs text-slate-700 dark:text-slate-300">
                        <div className="font-medium text-slate-900 dark:text-slate-100 flex flex-wrap items-center gap-y-1">
                          <span>{log.summary}</span>
                          {log.commitHash && (
                            <button
                              type="button"
                              onClick={() => void handleCopyHash(log.commitHash!)}
                              title="Copier le hash du commit"
                              className="ms-2 inline-flex items-center gap-1 font-mono text-[11px] text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
                            >
                              <span>{log.commitHash}</span>
                              {copiedHash === log.commitHash ? (
                                <Check className="w-3 h-3 text-emerald-500" />
                              ) : (
                                <Copy className="w-3 h-3 opacity-70" />
                              )}
                            </button>
                          )}
                        </div>
                        {hasDetails && !isExpanded && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-md">
                            {log.details}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-500 dark:text-slate-400 text-end whitespace-nowrap tabular-nums">
                        {log.durationMs} ms
                      </td>
                      <td className="py-2.5 px-3 text-end">
                        {hasDetails && (
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : log.id)}
                            aria-expanded={isExpanded}
                            aria-label={
                              isExpanded ? 'Masquer les détails' : 'Afficher les détails'
                            }
                            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/60 transition-colors cursor-pointer"
                          >
                            {isExpanded ? (
                              <ChevronUp className="w-4 h-4" />
                            ) : (
                              <ChevronDown className="w-4 h-4" />
                            )}
                          </button>
                        )}
                      </td>
                    </tr>
                    {isExpanded && hasDetails && (
                      <tr className="bg-slate-50/80 dark:bg-[#06090F]">
                        <td colSpan={7} className="px-4 py-3">
                          <pre className="text-[11px] font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words leading-relaxed max-h-56 overflow-y-auto">
                            {log.details}
                          </pre>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
