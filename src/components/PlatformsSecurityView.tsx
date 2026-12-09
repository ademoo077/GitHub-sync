import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import { api } from '../api';
import type { HostedPlatform, SecurityAuditSummary, SecurityFinding } from '../types';

interface PlatformsSecurityViewProps {
  onRefreshRepos: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatUptime(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}h ${m}m`;
}

function severityMeta(severity: SecurityFinding['severity']) {
  if (severity === 'critical') {
    return { label: 'Critique', cls: 'text-red-600 dark:text-red-400' };
  }
  if (severity === 'warning') {
    return { label: 'Attention', cls: 'text-amber-600 dark:text-amber-400' };
  }
  return { label: 'Recommandé', cls: 'text-cyan-600 dark:text-cyan-400' };
}

export function PlatformsSecurityView({
  onRefreshRepos,
  onNotify,
}: PlatformsSecurityViewProps) {
  const [platforms, setPlatforms] = useState<HostedPlatform[]>([]);
  const [audit, setAudit] = useState<SecurityAuditSummary | null>(null);
  const [selectedPlatformId, setSelectedPlatformId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [remediatingId, setRemediatingId] = useState<string | null>(null);
  const [auditing, setAuditing] = useState(false);

  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newEnv, setNewEnv] = useState<'production' | 'staging' | 'api'>('production');
  const [adding, setAdding] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [platRes, auditRes] = await Promise.all([
        api.listPlatforms(),
        api.getSecurityAudit(),
      ]);
      setPlatforms(platRes.platforms);
      setAudit(auditRes);
      setSelectedPlatformId((prev) => {
        if (prev && platRes.platforms.some((p) => p.id === prev)) return prev;
        return platRes.platforms[0]?.id || '';
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur chargement sécurité', true);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleAddPlatform = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newUrl.trim()) return;
    setAdding(true);
    try {
      const res = await api.addPlatform({
        name: newName.trim(),
        url: newUrl.trim(),
        environment: newEnv,
      });
      setPlatforms((prev) => [res.platform, ...prev]);
      setSelectedPlatformId(res.platform.id);
      setNewName('');
      setNewUrl('');
      onNotify(`Sonde active ajoutée pour ${res.platform.name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Ajout impossible', true);
    } finally {
      setAdding(false);
    }
  };

  const handleProbe = async (id: string) => {
    setProbingId(id);
    try {
      const res = await api.probePlatform(id);
      setPlatforms((prev) => prev.map((p) => (p.id === id ? res.platform : p)));
      onNotify(`Sonde HTTP & TLS mise à jour pour ${res.platform.name}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sonde échouée', true);
    } finally {
      setProbingId(null);
    }
  };

  const handleDeletePlatform = async (id: string) => {
    try {
      await api.removePlatform(id);
      setPlatforms((prev) => prev.filter((p) => p.id !== id));
      onNotify('Plateforme retirée de la surveillance.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression échouée', true);
    }
  };

  const handleRunAudit = async () => {
    setAuditing(true);
    try {
      const next = await api.getSecurityAudit();
      setAudit(next);
      onNotify('Audit de posture sécurité actualisé.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Audit échoué', true);
    } finally {
      setAuditing(false);
    }
  };

  const handleRemediate = async (finding: SecurityFinding) => {
    if (!finding.remediationAction) return;
    setRemediatingId(finding.id);
    try {
      const res = await api.applyRemediation(finding.targetId, finding.remediationAction);
      setAudit(res.audit);
      await onRefreshRepos();
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Remédiation échouée', true);
    } finally {
      setRemediatingId(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-28 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] animate-pulse" />
        <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] animate-pulse" />
      </div>
    );
  }

  const reachableCount = platforms.filter((p) => p.lastProbe?.reachable).length;
  const criticalCount = audit?.findings.filter((f) => f.severity === 'critical').length ?? 0;
  const warningCount = audit?.findings.filter((f) => f.severity === 'warning').length ?? 0;
  const selectedPlatform = platforms.find((p) => p.id === selectedPlatformId) || platforms[0] || null;

  return (
    <div className="space-y-6">
      {/* 4-Column Telemetry & Security Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Plateformes hébergées</span>
            <Globe className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {reachableCount} / {platforms.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Services en ligne et vérifiés
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Posture sécurité dépôts</span>
            <ShieldAlert className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {criticalCount} crit · {warningCount} att
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {audit?.passedChecks.length ?? 0} contrôles conformes
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Charge CPU hôte</span>
            <Cpu className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {audit?.host.loadAvg1m ?? 0}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {audit?.host.cpuCount ?? 1} cœurs · uptime {formatUptime(audit?.host.uptimeSeconds ?? 0)}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Mémoire serveur</span>
            <Activity className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {audit?.host.memoryUsedPct ?? 0}%
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {audit?.host.memoryUsedMb ?? 0} / {audit?.host.memoryTotalMb ?? 0} Mo
          </div>
        </div>
      </div>

      {/* Hosted Platforms Uptime, TLS & Security Header Probe */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800/90 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Surveillance HTTP, TLS &amp; En-têtes de sécurité
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Ajoutez vos URLs publiques déployées pour contrôler la disponibilité, la validité TLS et les en-têtes défensifs.
            </p>
          </div>

          <form onSubmit={handleAddPlatform} className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Nom (ex: Portail Prod)"
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
            />
            <input
              type="url"
              required
              value={newUrl}
              onChange={(e) => setNewUrl(e.target.value)}
              placeholder="https://app.votre-domaine.com"
              className="w-56 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
            />
            <select
              value={newEnv}
              onChange={(e) => setNewEnv(e.target.value as 'production' | 'staging' | 'api')}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-100"
            >
              <option value="production">Production</option>
              <option value="staging">Staging</option>
              <option value="api">API</option>
            </select>
            <button
              type="submit"
              disabled={adding}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {adding ? 'Sonde...' : 'Ajouter une sonde'}
            </button>
          </form>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/90 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Plateforme</th>
                <th className="py-2.5 px-4 font-medium">État HTTP</th>
                <th className="py-2.5 px-4 font-medium">Latence</th>
                <th className="py-2.5 px-4 font-medium">Certificat TLS</th>
                <th className="py-2.5 px-4 font-medium">En-têtes</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {platforms.map((plat) => {
                const probe = plat.lastProbe;
                const presentHeaders = probe?.headers.filter((h) => h.present).length ?? 0;
                const totalHeaders = probe?.headers.length ?? 6;
                const isSelected = selectedPlatform?.id === plat.id;
                return (
                  <tr
                    key={plat.id}
                    onClick={() => setSelectedPlatformId(plat.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-cyan-50/50 dark:bg-cyan-950/20'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{plat.name}</div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate max-w-xs">
                        {plat.environment} · {plat.url}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      {probe ? (
                        <span
                          className={`font-semibold font-mono tabular-nums ${
                            probe.reachable
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }`}
                        >
                          {probe.reachable ? `En ligne (${probe.statusCode})` : 'Hors ligne'}
                        </span>
                      ) : (
                        <span className="text-slate-400">Non testé</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {probe ? `${probe.latencyMs} ms` : '—'}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums whitespace-nowrap">
                      {probe?.tlsValid === null ? (
                        <span className="text-slate-400">HTTP sans TLS</span>
                      ) : probe?.tlsValid ? (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {probe.tlsProtocol || 'TLS'} · {probe.tlsDaysRemaining ?? '?'}j
                        </span>
                      ) : (
                        <span className="text-red-600 dark:text-red-400">TLS invalide</span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {presentHeaders} / {totalHeaders} présents
                    </td>
                    <td
                      className="py-3 px-4 text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={probingId === plat.id}
                          onClick={() => handleProbe(plat.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-50 cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${probingId === plat.id ? 'animate-spin' : ''}`}
                          />
                          Tester
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePlatform(plat.id)}
                          aria-label={`Supprimer ${plat.name}`}
                          className="p-1.5 text-slate-400 hover:text-red-500 rounded-md cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Selected Platform Header Breakdown */}
        {selectedPlatform?.lastProbe && (
          <div className="p-5 border-t border-slate-200 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#06090F]">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Lock className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                <span>Inspection détaillée · {selectedPlatform.name}</span>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                Émetteur TLS : {selectedPlatform.lastProbe.tlsIssuer || 'Non disponible'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {selectedPlatform.lastProbe.headers.map((h) => (
                <div
                  key={h.header}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {h.header}
                    </span>
                    <span
                      className={`text-xs font-semibold shrink-0 ${
                        h.present
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {h.present ? 'Présent' : 'Manquant'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {h.present ? h.value : h.recommendation}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Repository, Docker & Network Security Audit + 1-Click Remediations */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Audit de Durcissement (Dépôts, Docker &amp; Réseau)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Détecte les ports de bases de données exposés, règles .gitignore faibles et politiques manquantes avec correction en un clic.
            </p>
          </div>
          <button
            type="button"
            disabled={auditing}
            onClick={handleRunAudit}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${auditing ? 'animate-spin' : ''}`} />
            Relancer l’audit
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800/90">
          {/* Findings Column */}
          <div className="lg:col-span-2 divide-y divide-slate-100 dark:divide-slate-800/70">
            {audit?.findings.length === 0 ? (
              <div className="p-8 text-center text-sm text-emerald-600 dark:text-emerald-400 flex flex-col items-center gap-2">
                <ShieldCheck className="w-8 h-8" />
                <span>Aucune vulnérabilité de configuration détectée sur vos dépôts.</span>
              </div>
            ) : (
              audit?.findings.map((f) => {
                const sev = severityMeta(f.severity);
                return (
                  <div key={f.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs">
                        <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${sev.cls}`} />
                        <span className={`font-semibold ${sev.cls}`}>{sev.label}</span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {f.targetName}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {f.title}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {f.description}
                      </p>
                    </div>

                    {f.remediationAction && (
                      <button
                        type="button"
                        disabled={remediatingId === f.id}
                        onClick={() => handleRemediate(f)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Wrench className="w-3.5 h-3.5" />
                        {remediatingId === f.id
                          ? 'Application...'
                          : f.remediationLabel || 'Corriger'}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Passed Checks Column */}
          <div className="p-5 bg-slate-50/60 dark:bg-[#06090F] space-y-3">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Contrôles validés ({audit?.passedChecks.length ?? 0})
            </h3>
            <div className="space-y-2.5">
              {audit?.passedChecks.map((c) => (
                <div key={c.id} className="flex items-start gap-2 text-xs">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-slate-800 dark:text-slate-200">{c.title}</div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {c.targetName}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
