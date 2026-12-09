import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Flame,
  Globe,
  Lock,
  Network,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type { InfraOverview, ProxyConfigTestResult } from '../types';

interface InfraProxyFirewallViewProps {
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatBytesPortsExposure(exp: 'public' | 'loopback') {
  return exp === 'public'
    ? { label: 'Public (0.0.0.0)', cls: 'text-amber-600 dark:text-amber-400' }
    : { label: 'Local (127.0.0.1)', cls: 'text-emerald-600 dark:text-emerald-400' };
}

export function InfraProxyFirewallView({ onNotify }: InfraProxyFirewallViewProps) {
  const [overview, setOverview] = useState<InfraOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [testingProxy, setTestingProxy] = useState(false);
  const [checkingCertbot, setCheckingCertbot] = useState(false);
  const [proxyTestResult, setProxyTestResult] = useState<ProxyConfigTestResult | null>(null);

  // Add proxy route form
  const [newDomain, setNewDomain] = useState('');
  const [newUpstream, setNewUpstream] = useState('http://127.0.0.1:8080');
  const [newEngine, setNewEngine] = useState<'nginx' | 'traefik'>('nginx');
  const [newTls, setNewTls] = useState(true);
  const [addingRoute, setAddingRoute] = useState(false);

  // Add firewall rule form
  const [fwPort, setFwPort] = useState('8443');
  const [fwProto, setFwProto] = useState<'tcp' | 'udp' | 'any'>('tcp');
  const [fwAction, setFwAction] = useState<'ALLOW' | 'DENY' | 'LIMIT'>('ALLOW');
  const [fwFrom, setFwFrom] = useState('Anywhere');
  const [fwComment, setFwComment] = useState('');
  const [addingFw, setAddingFw] = useState(false);

  const loadData = useCallback(async () => {
    setScanning(true);
    try {
      const data = await api.getInfraOverview();
      setOverview(data);
      if (data.proxyEngine.lastTest) {
        setProxyTestResult(data.proxyEngine.lastTest);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur inspection infrastructure', true);
    } finally {
      setLoading(false);
      setScanning(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleTestProxy = async () => {
    setTestingProxy(true);
    try {
      const { result } = await api.testProxyConfig();
      setProxyTestResult(result);
      onNotify(result.summary, !result.ok);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test proxy impossible', true);
    } finally {
      setTestingProxy(false);
    }
  };

  const handleAddRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDomain.trim() || !newUpstream.trim()) return;
    setAddingRoute(true);
    try {
      await api.addProxyRoute({
        domain: newDomain.trim(),
        upstream: newUpstream.trim(),
        engine: newEngine,
        tlsEnabled: newTls,
        redirectHttps: newTls,
      });
      setNewDomain('');
      await loadData();
      onNotify('Domaine Reverse Proxy enregistré.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Ajout domaine impossible', true);
    } finally {
      setAddingRoute(false);
    }
  };

  const handleDeleteRoute = async (id: string) => {
    try {
      await api.removeProxyRoute(id);
      await loadData();
      onNotify('Route proxy supprimée.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
    }
  };

  const handleCertbotCheck = async () => {
    setCheckingCertbot(true);
    try {
      const { certbotStatus } = await api.runCertbotRenewCheck();
      setOverview((prev) => (prev ? { ...prev, certbotStatus } : prev));
      onNotify(
        certbotStatus.lastRenewCheckOk
          ? 'Vérification Certbot / SSL terminée avec succès.'
          : 'Attention détectée lors du contrôle Certbot.',
        certbotStatus.lastRenewCheckOk === false
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Contrôle Certbot impossible', true);
    } finally {
      setCheckingCertbot(false);
    }
  };

  const handleAddFwRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingFw(true);
    try {
      await api.addFirewallRule({
        port: Number(fwPort),
        protocol: fwProto,
        action: fwAction,
        from: fwFrom.trim() || 'Anywhere',
        comment: fwComment.trim(),
      });
      setFwComment('');
      await loadData();
      onNotify(`Règle pare-feu ${fwAction} ${fwPort}/${fwProto} ajoutée.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Règle pare-feu invalide', true);
    } finally {
      setAddingFw(false);
    }
  };

  const handleDeleteFwRule = async (id: string) => {
    try {
      await api.removeFirewallRule(id);
      await loadData();
      onNotify('Règle pare-feu retirée.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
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

  if (!overview) return null;

  const publicSockets = overview.listeningPorts.filter((p) => p.exposure === 'public').length;

  return (
    <div className="space-y-6">
      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Domaines Reverse Proxy</span>
            <Globe className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {overview.routes.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {overview.proxyEngine.nginxAvailable ? 'Nginx détecté' : 'Analyse config'} ·{' '}
            {overview.proxyEngine.traefikAvailable ? 'Traefik actif' : 'Compose'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Certificats SSL / Certbot</span>
            <Lock className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {overview.certificates.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Renouvellement auto : {overview.certbotStatus.autoRenewTimerActive ? 'Actif' : 'À activer'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Ports en écoute</span>
            <Network className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {overview.listeningPorts.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {publicSockets} public(s) · {overview.listeningPorts.length - publicSockets} local(aux)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Pare-feu ({overview.firewall.engine.toUpperCase()})</span>
            <Flame className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {overview.firewall.rules.length} règles
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {overview.firewall.exposedPortWarnings.length} alerte(s) d’exposition
          </div>
        </div>
      </div>

      {/* Reverse Proxy Domains & Config Tester */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Domaines Reverse Proxy (Nginx / Traefik) &amp; Test de configuration
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Inventaire des hôtes virtuels configurés sur le serveur et vérification syntaxique en direct.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={scanning}
              onClick={loadData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              Actualiser
            </button>
            <button
              type="button"
              disabled={testingProxy}
              onClick={handleTestProxy}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" />
              {testingProxy ? 'Test en cours...' : 'Tester configuration Nginx'}
            </button>
          </div>
        </div>

        {/* Add Managed Proxy Domain Form */}
        <form
          onSubmit={handleAddRoute}
          className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#06090F] flex flex-wrap items-center gap-2.5"
        >
          <input
            type="text"
            required
            value={newDomain}
            onChange={(e) => setNewDomain(e.target.value)}
            placeholder="portail.wilaya-alger.dz"
            className="w-56 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] text-slate-900 dark:text-slate-100"
          />
          <input
            type="text"
            required
            value={newUpstream}
            onChange={(e) => setNewUpstream(e.target.value)}
            placeholder="http://127.0.0.1:8080"
            className="w-48 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] text-slate-900 dark:text-slate-100"
          />
          <select
            value={newEngine}
            onChange={(e) => setNewEngine(e.target.value as 'nginx' | 'traefik')}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] text-slate-800 dark:text-slate-100"
          >
            <option value="nginx">Nginx</option>
            <option value="traefik">Traefik</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none px-1">
            <input type="checkbox" checked={newTls} onChange={(e) => setNewTls(e.target.checked)} />
            TLS Let’s Encrypt
          </label>
          <button
            type="submit"
            disabled={addingRoute}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-cyan-500/40 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-50 dark:hover:bg-cyan-950/30 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Ajouter domaine
          </button>
        </form>

        {proxyTestResult && (
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 bg-slate-50/40 dark:bg-[#080D16] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold">
                {proxyTestResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                )}
                <span
                  className={
                    proxyTestResult.ok
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-amber-700 dark:text-amber-300'
                  }
                >
                  {proxyTestResult.summary}
                </span>
              </div>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Moteur : {proxyTestResult.engine} · {new Date(proxyTestResult.checkedAt).toLocaleTimeString('fr-FR')}
              </span>
            </div>
            <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
              {proxyTestResult.details.join('\n')}
            </pre>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/90 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Domaine</th>
                <th className="py-2.5 px-4 font-medium">Moteur</th>
                <th className="py-2.5 px-4 font-medium">Upstream cible</th>
                <th className="py-2.5 px-4 font-medium">Ports / TLS</th>
                <th className="py-2.5 px-4 font-medium">Source</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {overview.routes.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    Aucun domaine Reverse Proxy détecté. Ajoutez un domaine ci-dessus ou connectez un dépôt contenant une configuration Nginx/Traefik.
                  </td>
                </tr>
              ) : (
                overview.routes.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {r.domain}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs uppercase text-slate-600 dark:text-slate-300">
                      {r.engine}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                      {r.upstream}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums whitespace-nowrap">
                      <span className="text-slate-600 dark:text-slate-300">
                        {r.listenPorts.join(', ')}
                      </span>
                      <span aria-hidden="true" className="mx-1.5 text-slate-400">·</span>
                      <span
                        className={
                          r.tlsEnabled
                            ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                            : 'text-amber-600 dark:text-amber-400 font-semibold'
                        }
                      >
                        {r.tlsEnabled ? 'HTTPS actif' : 'HTTP non chiffré'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-500 dark:text-slate-400">
                      {r.sourceLabel}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {r.source === 'managed' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteRoute(r.id)}
                          aria-label={`Supprimer ${r.domain}`}
                          className="p-1.5 text-slate-400 hover:text-red-500 rounded-md cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Let's Encrypt Certbot SSL Renewal Tracking */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Suivi SSL Let’s Encrypt &amp; Renouvellement Certbot
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Surveille la durée restante des certificats TLS et vérifie le renouvellement automatique ACME.
            </p>
          </div>
          <button
            type="button"
            disabled={checkingCertbot}
            onClick={handleCertbotCheck}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checkingCertbot ? 'animate-spin' : ''}`} />
            {checkingCertbot ? 'Vérification...' : 'Tester renouvellement Certbot'}
          </button>
        </div>

        {overview.certbotStatus.lastRenewCheckLog && (
          <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800/90 bg-slate-50/60 dark:bg-[#06090F] text-xs">
            <div className="flex items-center justify-between text-slate-600 dark:text-slate-300 mb-1">
              <span className="font-semibold">Dernier contrôle Certbot / TLS</span>
              <span className="font-mono text-[11px] text-slate-500">
                {overview.certbotStatus.lastRenewCheckAt
                  ? new Date(overview.certbotStatus.lastRenewCheckAt).toLocaleString('fr-FR')
                  : ''}
              </span>
            </div>
            <pre className="font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-pre-wrap">
              {overview.certbotStatus.lastRenewCheckLog}
            </pre>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/90 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Domaine</th>
                <th className="py-2.5 px-4 font-medium">Émetteur</th>
                <th className="py-2.5 px-4 font-medium">Expiration</th>
                <th className="py-2.5 px-4 font-medium">Renouvellement auto</th>
                <th className="py-2.5 px-4 font-medium text-right">État</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {overview.certificates.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    Aucun certificat SSL détecté. Ajoutez une plateforme HTTPS ou une route TLS ci-dessus.
                  </td>
                </tr>
              ) : (
                overview.certificates.map((cert) => {
                  const statusCls =
                    cert.status === 'ok'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : cert.status === 'expiring-soon'
                      ? 'text-amber-600 dark:text-amber-400'
                      : cert.status === 'critical'
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-slate-500 dark:text-slate-400';
                  const statusText =
                    cert.status === 'ok'
                      ? 'Valide'
                      : cert.status === 'expiring-soon'
                      ? 'À renouveler (<30j)'
                      : cert.status === 'critical'
                      ? 'Critique'
                      : 'En attente de sonde';
                  return (
                    <tr key={cert.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {cert.domain}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 truncate max-w-xs">
                        {cert.issuer}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {cert.daysRemaining !== null ? `${cert.daysRemaining} jours` : '—'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                        {cert.autoRenewEnabled ? 'Timer Certbot actif' : 'Manuel / externe'}
                      </td>
                      <td className={`py-3 px-4 text-xs font-semibold text-right whitespace-nowrap ${statusCls}`}>
                        {statusText}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Open Listening Ports & Firewall Rules */}
      {overview.firewall.exposedPortWarnings.length > 0 && (
        <section className="rounded-xl border border-amber-300 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-4 space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Alertes d’exposition réseau et pare-feu</span>
          </div>
          {overview.firewall.exposedPortWarnings.map((w, idx) => (
            <p key={idx} className="text-xs text-amber-700 dark:text-amber-200 font-mono">
              • {w}
            </p>
          ))}
        </section>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Real Listening Ports */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Network className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Ports ouverts sur l’hôte (sockets réels)
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {overview.listeningPorts.length} port(s)
            </span>
          </div>
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800/90 text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-4 font-medium">Port</th>
                  <th className="py-2 px-4 font-medium">Adresse</th>
                  <th className="py-2 px-4 font-medium">Processus</th>
                  <th className="py-2 px-4 font-medium text-right">Exposition</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {overview.listeningPorts.map((s, idx) => {
                  const exp = formatBytesPortsExposure(s.exposure);
                  return (
                    <tr key={`${s.protocol}-${s.localAddress}-${s.port}-${idx}`}>
                      <td className="py-2 px-4 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {s.port}/{s.protocol}
                      </td>
                      <td className="py-2 px-4 font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                        {s.localAddress}
                      </td>
                      <td className="py-2 px-4 font-mono text-slate-500 dark:text-slate-400">
                        {s.processName}
                      </td>
                      <td className={`py-2 px-4 text-right font-medium ${exp.cls}`}>
                        {exp.label}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Firewall Rules (UFW / Baseline) */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Politique Pare-feu ({overview.firewall.engine.toUpperCase()})
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              Entrant par défaut : {overview.firewall.defaultIncoming.toUpperCase()}
            </span>
          </div>

          <form
            onSubmit={handleAddFwRule}
            className="px-4 py-3 border-b border-slate-200 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#06090F] flex flex-wrap items-center gap-2"
          >
            <input
              type="number"
              min={1}
              max={65535}
              required
              value={fwPort}
              onChange={(e) => setFwPort(e.target.value)}
              placeholder="Port"
              className="w-20 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            />
            <select
              value={fwProto}
              onChange={(e) => setFwProto(e.target.value as 'tcp' | 'udp' | 'any')}
              className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            >
              <option value="tcp">TCP</option>
              <option value="udp">UDP</option>
              <option value="any">TCP/UDP</option>
            </select>
            <select
              value={fwAction}
              onChange={(e) => setFwAction(e.target.value as 'ALLOW' | 'DENY' | 'LIMIT')}
              className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            >
              <option value="ALLOW">ALLOW</option>
              <option value="LIMIT">LIMIT</option>
              <option value="DENY">DENY</option>
            </select>
            <input
              type="text"
              value={fwFrom}
              onChange={(e) => setFwFrom(e.target.value)}
              placeholder="Anywhere / CIDR"
              className="w-28 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            />
            <input
              type="text"
              value={fwComment}
              onChange={(e) => setFwComment(e.target.value)}
              placeholder="Commentaire"
              className="flex-1 min-w-[110px] px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            />
            <button
              type="submit"
              disabled={addingFw}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Règle
            </button>
          </form>

          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800/90 text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-4 font-medium">Port</th>
                  <th className="py-2 px-4 font-medium">Action</th>
                  <th className="py-2 px-4 font-medium">Source</th>
                  <th className="py-2 px-4 font-medium">Rôle</th>
                  <th className="py-2 px-4 font-medium text-right">Suppr.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {overview.firewall.rules.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 px-4 font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                      {r.port}/{r.protocol}
                    </td>
                    <td
                      className={`py-2 px-4 font-mono font-semibold ${
                        r.action === 'ALLOW'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : r.action === 'LIMIT'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {r.action}
                    </td>
                    <td className="py-2 px-4 font-mono text-slate-600 dark:text-slate-300">
                      {r.from}
                    </td>
                    <td className="py-2 px-4 text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                      {r.comment}
                    </td>
                    <td className="py-2 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleDeleteFwRule(r.id)}
                        aria-label={`Supprimer règle ${r.port}`}
                        className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
