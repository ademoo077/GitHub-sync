import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileDown,
  FileSpreadsheet,
  Lock,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api';
import type { SlaDashboardSummary, SlaPeriod } from '../types';

interface SlaReportsViewProps {
  onNotify: (msg: string, isError?: boolean) => void;
}

export function SlaReportsView({ onNotify }: SlaReportsViewProps) {
  const [period, setPeriod] = useState<SlaPeriod>('7d');
  const [dashboard, setDashboard] = useState<SlaDashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [probingAll, setProbingAll] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);

  const loadSla = useCallback(
    async (p: SlaPeriod) => {
      try {
        const data = await api.getSlaDashboard(p);
        setDashboard(data);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Erreur chargement SLA', true);
      } finally {
        setLoading(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    void loadSla(period);
  }, [period, loadSla]);

  const handleProbeAll = async () => {
    setProbingAll(true);
    try {
      const next = await api.probeAllPlatforms(period);
      setDashboard(next);
      onNotify('Campagne de sondes SLA exécutée sur toutes les plateformes.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Campagne de sondes échouée', true);
    } finally {
      setProbingAll(false);
    }
  };

  const handleExportPdf = async () => {
    setExportingPdf(true);
    try {
      const exportWindow = period === '30d' ? '30d' : '7d';
      await api.downloadOfficialPdf(exportWindow);
      onNotify('Rapport officiel PDF téléchargé.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export PDF impossible', true);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      const exportWindow = period === '30d' ? '30d' : '7d';
      await api.downloadOfficialCsv(exportWindow);
      onNotify('Export CSV téléchargé.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Export CSV impossible', true);
    } finally {
      setExportingCsv(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-28 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] animate-pulse" />
        <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] animate-pulse" />
      </div>
    );
  }

  if (!dashboard) return null;

  return (
    <div className="space-y-6">
      {/* Header Toolbar & Official Export Controls */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Tableau de bord SLA &amp; Rapports Officiels (Wilaya d&apos;Alger)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Suivi de disponibilité sur 24h, 7 jours et 30 jours avec export structuré pour le suivi de direction.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Period Switcher */}
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800 rounded-lg">
            {(['24h', '7d', '30d'] as SlaPeriod[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  period === p
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {p === '24h' ? '24h' : p === '7d' ? '7 jours' : '30 jours'}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={probingAll}
            onClick={handleProbeAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${probingAll ? 'animate-spin' : ''}`} />
            Sonder tout
          </button>

          <button
            type="button"
            disabled={exportingCsv}
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            {exportingCsv ? 'Export...' : 'Exporter CSV'}
          </button>

          <button
            type="button"
            disabled={exportingPdf}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            {exportingPdf ? 'Génération PDF...' : 'Rapport Officiel PDF'}
          </button>
        </div>
      </section>

      {/* 4-Column SLA Metrics Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Disponibilité globale ({period})</span>
            <CheckCircle2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {dashboard.globalUptimePct !== null ? `${dashboard.globalUptimePct}%` : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Mesuré sur {dashboard.totalChecks} sonde(s)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Latence moyenne</span>
            <Activity className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {dashboard.avgLatencyMs !== null ? `${dashboard.avgLatencyMs} ms` : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Temps de réponse HTTP global
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Conformité SSL / TLS</span>
            <Lock className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {dashboard.sslCompliantCount} / {dashboard.totalHttpsPlatforms}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Certificats valides (&gt; 7j)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Incidents détectés</span>
            <Clock className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {dashboard.totalIncidents}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Coupures ou erreurs HTTP 5xx
          </div>
        </div>
      </div>

      {/* Daily Uptime Trend Bar Visualization */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Historique journalier de disponibilité ({period === '24h' ? '2 jours' : period === '7d' ? '7 jours' : '30 jours'})
          </h3>
          <div className="flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" />
              ≥ 99%
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" />
              Dégradé
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-slate-300 dark:bg-slate-700 inline-block" />
              Sans sonde
            </span>
          </div>
        </div>

        <div className="grid gap-1.5 items-end h-28 pt-2" style={{ gridTemplateColumns: `repeat(${dashboard.dailyTrend.length}, minmax(0, 1fr))` }}>
          {dashboard.dailyTrend.map((pt) => {
            const pct = pt.uptimePct;
            const heightPct = pct === null ? 16 : Math.max(20, pct);
            const barCls =
              pct === null
                ? 'bg-slate-200 dark:bg-slate-800'
                : pct >= 99
                ? 'bg-emerald-500'
                : pct >= 90
                ? 'bg-amber-500'
                : 'bg-red-500';
            return (
              <div
                key={pt.date}
                title={`${pt.date} · ${pct !== null ? `${pct}% (${pt.checks} sondes)` : 'Aucune sonde'}`}
                className="flex flex-col items-center justify-end h-full group"
              >
                <div
                  className={`w-full rounded-sm transition-opacity group-hover:opacity-80 ${barCls}`}
                  style={{ height: `${heightPct}%` }}
                />
              </div>
            );
          })}
        </div>
        <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
          <span>{dashboard.dailyTrend[0]?.date}</span>
          <span>{dashboard.dailyTrend[dashboard.dailyTrend.length - 1]?.date}</span>
        </div>
      </section>

      {/* Per-Platform SLA Breakdown */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Détail SLA par plateforme hébergée
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/90 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Plateforme</th>
                <th className="py-2.5 px-4 font-medium">Disponibilité</th>
                <th className="py-2.5 px-4 font-medium">Sondes OK/Total</th>
                <th className="py-2.5 px-4 font-medium">Latence Moy / P95</th>
                <th className="py-2.5 px-4 font-medium">Temps d’arrêt</th>
                <th className="py-2.5 px-4 font-medium">TLS</th>
                <th className="py-2.5 px-4 font-medium text-right">En-têtes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {dashboard.platforms.map((p) => (
                <tr key={p.platformId} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{p.name}</div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xs">
                      {p.environment} · {p.url}
                    </div>
                  </td>
                  <td className="py-3 px-4 font-mono text-xs font-semibold tabular-nums">
                    <span
                      className={
                        p.uptimePct === null
                          ? 'text-slate-400'
                          : p.uptimePct >= 99
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }
                    >
                      {p.uptimePct !== null ? `${p.uptimePct}%` : '—'}
                    </span>
                  </td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
                    {p.successfulChecks} / {p.totalChecks}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {p.avgLatencyMs !== null ? `${p.avgLatencyMs} ms` : '—'} /{' '}
                    {p.p95LatencyMs !== null ? `${p.p95LatencyMs} ms` : '—'}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                    {p.downtimeMinutes} min
                  </td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">
                    {p.tlsValid === null ? (
                      <span className="text-slate-400">HTTP</span>
                    ) : p.tlsValid ? (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        Valide ({p.tlsDaysRemaining ?? '?'}j)
                      </span>
                    ) : (
                      <span className="text-red-600 dark:text-red-400">Invalide</span>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums text-right text-slate-700 dark:text-slate-300">
                    {p.headersPresent} / {p.headersTotal}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Incidents Log */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Journal des incidents de disponibilité
          </h3>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {dashboard.incidents.length} incident(s)
          </span>
        </div>
        {dashboard.incidents.length === 0 ? (
          <div className="p-8 text-center text-xs text-emerald-600 dark:text-emerald-400 flex flex-col items-center gap-2">
            <CheckCircle2 className="w-7 h-7" />
            <span>Aucun incident de disponibilité enregistré sur cette période.</span>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {dashboard.incidents.map((inc) => (
              <div key={inc.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {inc.platformName}
                  </span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="text-slate-600 dark:text-slate-300">{inc.cause}</span>
                </div>
                <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {new Date(inc.startedAt).toLocaleString('fr-FR')} · {inc.durationMinutes} min
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
