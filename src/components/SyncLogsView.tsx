import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { SyncLogEntry } from '../types';

interface SyncLogsViewProps {
  logs: SyncLogEntry[];
}

const DIRECTION_LABELS: Record<SyncLogEntry['direction'], string> = {
  bidirectional: 'Bidirectionnel',
  'github-to-server': 'GitHub → Serveur',
  'server-to-github': 'Serveur → GitHub',
  fetch: 'Inspection (Fetch)',
  webhook: 'Webhook GitHub',
  rollback: 'Rollback',
  'conflict-resolve': 'Résolution conflit',
};

function statusLabelAndClass(status: SyncLogEntry['status']) {
  switch (status) {
    case 'success':
      return { label: 'Réussi', cls: 'text-emerald-600 dark:text-emerald-400' };
    case 'conflict':
      return { label: 'Conflit', cls: 'text-amber-600 dark:text-amber-400' };
    case 'error':
      return { label: 'Erreur', cls: 'text-red-600 dark:text-red-400' };
    default:
      return { label: 'Info', cls: 'text-cyan-600 dark:text-cyan-400' };
  }
}

export function SyncLogsView({ logs }: SyncLogsViewProps) {
  const [query, setQuery] = useState('');
  const [dirFilter, setDirFilter] = useState<'all' | SyncLogEntry['direction']>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((l) => {
      if (dirFilter !== 'all' && l.direction !== dirFilter) return false;
      if (!q) return true;
      return (
        l.summary.toLowerCase().includes(q) ||
        l.repoName.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q) ||
        (l.commitHash || '').toLowerCase().includes(q)
      );
    });
  }, [logs, query, dirFilter]);

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
      <div className="p-5 border-b border-slate-200 dark:border-slate-800/90 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Journal d’audit des synchronisations
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            {filtered.length} événement{filtered.length > 1 ? 's' : ''} enregistré{filtered.length > 1 ? 's' : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrer par message ou hash..."
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
            {(
              [
                ['all', 'Toutes'],
                ['bidirectional', '2 Sens'],
                ['github-to-server', 'Pull'],
                ['server-to-github', 'Push'],
                ['webhook', 'Webhooks'],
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
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          Aucun événement ne correspond aux filtres sélectionnés.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/90 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Horodatage</th>
                <th className="py-2.5 px-4 font-medium">Dépôt</th>
                <th className="py-2.5 px-4 font-medium">Direction</th>
                <th className="py-2.5 px-4 font-medium">Statut</th>
                <th className="py-2.5 px-4 font-medium">Résumé</th>
                <th className="py-2.5 px-4 font-medium text-right">Durée</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filtered.map((log) => {
                const st = statusLabelAndClass(log.status);
                return (
                  <tr
                    key={log.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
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
                      {DIRECTION_LABELS[log.direction]}
                    </td>
                    <td className={`py-2.5 px-4 text-xs font-semibold whitespace-nowrap ${st.cls}`}>
                      {st.label}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-700 dark:text-slate-300">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {log.summary}
                        {log.commitHash && (
                          <span className="ml-2 font-mono text-cyan-600 dark:text-cyan-400">
                            {log.commitHash}
                          </span>
                        )}
                      </div>
                      {log.details && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-md">
                          {log.details}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-xs text-slate-500 dark:text-slate-400 text-right whitespace-nowrap tabular-nums">
                      {log.durationMs} ms
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
