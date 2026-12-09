import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Container,
  Globe,
  Network,
  Play,
  RefreshCw,
  RotateCw,
  Server,
  Square,
  Terminal,
} from 'lucide-react';
import { api } from '../api';
import type {
  DockerActionLog,
  DockerContainerInfo,
  DockerOverview,
  RepoStatusDetail,
  SyncPolicy,
} from '../types';

interface DockerNetworkViewProps {
  activeRepo: RepoStatusDetail | null;
  onUpdatePolicy: (patch: Partial<SyncPolicy>) => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

function stateLabel(state: DockerContainerInfo['state']) {
  switch (state) {
    case 'running':
      return { text: 'En cours', cls: 'text-emerald-600 dark:text-emerald-400' };
    case 'restarting':
      return { text: 'Redémarrage', cls: 'text-amber-600 dark:text-amber-400' };
    case 'paused':
      return { text: 'En pause', cls: 'text-amber-600 dark:text-amber-400' };
    default:
      return { text: 'Arrêté', cls: 'text-red-600 dark:text-red-400' };
  }
}

export function DockerNetworkView({
  activeRepo,
  onUpdatePolicy,
  onNotify,
}: DockerNetworkViewProps) {
  const [overview, setOverview] = useState<DockerOverview | null>(null);
  const [actionLogs, setActionLogs] = useState<DockerActionLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [busyContainerId, setBusyContainerId] = useState<string | null>(null);
  const [selectedNetName, setSelectedNetName] = useState<string | null>(null);
  const [selectedContainerId, setSelectedContainerId] = useState<string | null>(null);
  const [logsTarget, setLogsTarget] = useState<{ id: string; name: string; text: string } | null>(
    null
  );

  const loadData = useCallback(
    async (quiet = false) => {
      if (!quiet) setScanning(true);
      try {
        const [ov, logsRes] = await Promise.all([
          api.getDockerOverview(),
          api.getDockerLogs(),
        ]);
        setOverview(ov);
        setActionLogs(logsRes.logs);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Erreur scan Docker', true);
      } finally {
        setLoading(false);
        setScanning(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => {
      void loadData(true);
    }, 10000);
    return () => clearInterval(timer);
  }, [autoRefresh, loadData]);

  const handleContainerAction = async (
    c: DockerContainerInfo,
    action: 'restart' | 'start' | 'stop'
  ) => {
    setBusyContainerId(c.id);
    try {
      const res = await api.controlContainer(c.id, action);
      setOverview(res.overview);
      const logsRes = await api.getDockerLogs();
      setActionLogs(logsRes.logs);
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Action Docker impossible', true);
    } finally {
      setBusyContainerId(null);
    }
  };

  const handleViewLogs = async (c: DockerContainerInfo) => {
    try {
      const res = await api.getContainerLogs(c.id);
      setLogsTarget({ id: c.id, name: c.name, text: res.logs });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Logs indisponibles', true);
    }
  };

  const toggleLinkedContainer = async (containerNameOrId: string) => {
    if (!activeRepo) return;
    const current = activeRepo.repo.policy.linkedContainers || [];
    const exists = current.includes(containerNameOrId);
    const next = exists
      ? current.filter((x) => x !== containerNameOrId)
      : [...current, containerNameOrId];
    await onUpdatePolicy({ linkedContainers: next });
  };

  // Compute interactive SVG topology coordinates
  const topology = useMemo(() => {
    if (!overview) return null;
    const nets = overview.networks;
    const containers = overview.containers;

    const svgWidth = 940;
    const rowCount = Math.max(nets.length, containers.length, 1);
    const svgHeight = Math.max(280, rowCount * 92 + 40);

    const netNodes = nets.map((net, idx) => ({
      net,
      x: 260,
      y: 44 + idx * ((svgHeight - 88) / Math.max(nets.length, 1)) + 30,
    }));

    const containerNodes = containers.map((c, idx) => ({
      c,
      x: 630,
      y: 44 + idx * ((svgHeight - 88) / Math.max(containers.length, 1)) + 30,
    }));

    const edges: Array<{
      key: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      netName: string;
      containerId: string;
      ip: string;
      active: boolean;
    }> = [];

    for (const cNode of containerNodes) {
      for (const nRef of cNode.c.networks) {
        const netNode = netNodes.find((n) => n.net.name === nRef.name);
        if (!netNode) continue;
        const active =
          selectedNetName === netNode.net.name || selectedContainerId === cNode.c.id;
        edges.push({
          key: `${netNode.net.id}-${cNode.c.id}`,
          x1: netNode.x + 210,
          y1: netNode.y,
          x2: cNode.x,
          y2: cNode.y,
          netName: netNode.net.name,
          containerId: cNode.c.id,
          ip: nRef.ipAddress,
          active,
        });
      }
    }

    return { svgWidth, svgHeight, netNodes, containerNodes, edges };
  }, [overview, selectedNetName, selectedContainerId]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-36 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] animate-pulse" />
        <div className="h-72 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] animate-pulse" />
      </div>
    );
  }

  if (!overview) return null;

  const modeLabel =
    overview.engineMode === 'docker-socket'
      ? `Docker Engine (socket · v${overview.engineVersion || 'actif'})`
      : overview.engineMode === 'docker-cli'
      ? `Docker CLI (v${overview.engineVersion || 'actif'})`
      : 'Détection Compose & Interfaces Serveur (socket Docker absent dans cet aperçu)';

  const linkedSet = new Set(activeRepo?.repo.policy.linkedContainers || []);

  return (
    <div className="space-y-6">
      {/* Header Summary Strip */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              Conteneurs Docker &amp; Architecture Réseau Connectée
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium text-cyan-600 dark:text-cyan-400">{modeLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {overview.containers.length} conteneur{overview.containers.length > 1 ? 's' : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {overview.networks.length} réseau{overview.networks.length > 1 ? 'x' : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {overview.hostInterfaces.length} interface{overview.hostInterfaces.length > 1 ? 's' : ''} hôte
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Scan {new Date(overview.lastScanAt).toLocaleTimeString('fr-FR')}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
              />
              Détection auto (10s)
            </label>
            <button
              type="button"
              disabled={scanning}
              onClick={() => loadData(false)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              Scanner maintenant
            </button>
          </div>
        </div>

        {overview.engineMode === 'compose-fallback' && (
          <p className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800/90 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Aucun socket <code className="font-mono">/var/run/docker.sock</code> n’est monté dans cet environnement cloud. Les services et réseaux ci-dessous sont détectés automatiquement depuis les fichiers <code className="font-mono">docker-compose.yml</code> de vos dépôts et les interfaces réseau réelles du serveur. Sur votre serveur de production, montez le socket Docker pour piloter directement les conteneurs en direct.
          </p>
        )}
      </section>

      {/* Interactive Network Architecture Topology */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Network className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Topologie Réseau Connectée (Hôte → Bridges Docker → Conteneurs)
            </h3>
          </div>
          {(selectedNetName || selectedContainerId) && (
            <button
              type="button"
              onClick={() => {
                setSelectedNetName(null);
                setSelectedContainerId(null);
              }}
              className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
            >
              Réinitialiser la sélection
            </button>
          )}
        </div>

        {overview.containers.length === 0 && overview.networks.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            Aucun conteneur ni fichier docker-compose.yml détecté sur le serveur.
          </div>
        ) : (
          <div className="p-4 overflow-x-auto bg-slate-50/70 dark:bg-[#06090F]">
            {topology && (
              <svg
                viewBox={`0 0 ${topology.svgWidth} ${topology.svgHeight}`}
                className="w-full min-w-[780px] h-auto select-none"
                role="img"
                aria-label="Diagramme d'architecture réseau Docker connectée"
              >
                {/* Host Ingress Column */}
                <g>
                  <rect
                    x={20}
                    y={topology.svgHeight / 2 - 54}
                    width={175}
                    height={108}
                    rx={10}
                    className="fill-white dark:fill-[#0C121D] stroke-slate-300 dark:stroke-slate-700"
                    strokeWidth={1.2}
                  />
                  <text
                    x={36}
                    y={topology.svgHeight / 2 - 24}
                    className="fill-cyan-600 dark:fill-cyan-400 text-[11px] font-semibold"
                  >
                    SERVEUR HÔTE
                  </text>
                  <text
                    x={36}
                    y={topology.svgHeight / 2 - 4}
                    className="fill-slate-900 dark:fill-slate-100 text-[13px] font-semibold"
                  >
                    Interfaces &amp; Ingress
                  </text>
                  <text
                    x={36}
                    y={topology.svgHeight / 2 + 18}
                    className="fill-slate-500 dark:fill-slate-400 text-[11px] font-mono"
                  >
                    {overview.hostInterfaces.find((i) => !i.internal && i.family === 'IPv4')?.address ||
                      overview.hostInterfaces[0]?.address ||
                      '127.0.0.1'}
                  </text>
                  <text
                    x={36}
                    y={topology.svgHeight / 2 + 36}
                    className="fill-slate-500 dark:fill-slate-400 text-[10px]"
                  >
                    {overview.hostInterfaces.length} interface(s) détectée(s)
                  </text>
                </g>

                {/* Host -> Public/Bridge Networks Links */}
                {topology.netNodes.map((nNode) => {
                  const isInternal = nNode.net.internal;
                  const active = selectedNetName === nNode.net.name;
                  return (
                    <path
                      key={`host-${nNode.net.id}`}
                      d={`M 195 ${topology.svgHeight / 2} C 228 ${topology.svgHeight / 2}, 228 ${nNode.y}, 260 ${nNode.y}`}
                      fill="none"
                      strokeDasharray={isInternal ? '4 4' : undefined}
                      className={
                        active
                          ? 'stroke-cyan-500'
                          : isInternal
                          ? 'stroke-slate-300 dark:stroke-slate-700'
                          : 'stroke-slate-400 dark:stroke-slate-600'
                      }
                      strokeWidth={active ? 2.2 : 1.3}
                    />
                  );
                })}

                {/* Network -> Container Edges */}
                {topology.edges.map((edge) => {
                  const midX = (edge.x1 + edge.x2) / 2;
                  return (
                    <g key={edge.key}>
                      <path
                        d={`M ${edge.x1} ${edge.y1} C ${midX} ${edge.y1}, ${midX} ${edge.y2}, ${edge.x2} ${edge.y2}`}
                        fill="none"
                        className={
                          edge.active
                            ? 'stroke-cyan-500'
                            : 'stroke-slate-300 dark:stroke-slate-700'
                        }
                        strokeWidth={edge.active ? 2.4 : 1.4}
                      />
                      {edge.ip && (
                        <text
                          x={midX}
                          y={(edge.y1 + edge.y2) / 2 - 5}
                          textAnchor="middle"
                          className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                        >
                          {edge.ip}
                        </text>
                      )}
                    </g>
                  );
                })}

                {/* Network Nodes */}
                {topology.netNodes.map(({ net, x, y }) => {
                  const isSel = selectedNetName === net.name;
                  return (
                    <g
                      key={net.id}
                      onClick={() =>
                        setSelectedNetName((prev) => (prev === net.name ? null : net.name))
                      }
                      className="cursor-pointer"
                    >
                      <rect
                        x={x}
                        y={y - 34}
                        width={210}
                        height={68}
                        rx={8}
                        className={`fill-white dark:fill-[#0C121D] ${
                          isSel
                            ? 'stroke-cyan-500'
                            : 'stroke-slate-300 dark:stroke-slate-700'
                        }`}
                        strokeWidth={isSel ? 2 : 1.2}
                      />
                      <text
                        x={x + 14}
                        y={y - 10}
                        className="fill-slate-900 dark:fill-slate-100 text-[12px] font-semibold font-mono"
                      >
                        {net.name}
                      </text>
                      <text
                        x={x + 14}
                        y={y + 8}
                        className="fill-slate-500 dark:fill-slate-400 text-[11px] font-mono"
                      >
                        {net.driver} · {net.subnet}
                      </text>
                      <text
                        x={x + 14}
                        y={y + 23}
                        className="fill-slate-400 dark:fill-slate-500 text-[10px]"
                      >
                        GW {net.gateway} · {net.internal ? 'Isolé' : 'Routé'}
                      </text>
                    </g>
                  );
                })}

                {/* Container Nodes */}
                {topology.containerNodes.map(({ c, x, y }) => {
                  const isSel = selectedContainerId === c.id;
                  const statusStroke =
                    c.state === 'running'
                      ? 'stroke-emerald-500/70'
                      : c.state === 'restarting'
                      ? 'stroke-amber-500/70'
                      : 'stroke-red-500/70';
                  const portText =
                    c.ports.length > 0
                      ? c.ports
                          .slice(0, 2)
                          .map((p) => (p.publicPort ? `${p.publicPort}:${p.privatePort}` : `${p.privatePort}`))
                          .join(', ')
                      : 'interne';

                  return (
                    <g
                      key={c.id}
                      onClick={() =>
                        setSelectedContainerId((prev) => (prev === c.id ? null : c.id))
                      }
                      className="cursor-pointer"
                    >
                      <rect
                        x={x}
                        y={y - 34}
                        width={275}
                        height={68}
                        rx={8}
                        className={`fill-white dark:fill-[#0C121D] ${
                          isSel ? 'stroke-cyan-500' : statusStroke
                        }`}
                        strokeWidth={isSel ? 2 : 1.4}
                      />
                      <text
                        x={x + 14}
                        y={y - 10}
                        className="fill-slate-900 dark:fill-slate-100 text-[12px] font-semibold"
                      >
                        {c.name}
                      </text>
                      <text
                        x={x + 14}
                        y={y + 8}
                        className="fill-slate-500 dark:fill-slate-400 text-[11px] font-mono"
                      >
                        {c.image}
                      </text>
                      <text
                        x={x + 14}
                        y={y + 23}
                        className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                      >
                        {c.state === 'running' ? 'Actif' : 'Arrêté'} · Ports: {portText}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        )}
      </section>

      {/* Containers Management Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Container className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Conteneurs détectés &amp; Contrôle
            </h3>
          </div>
          {activeRepo && (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Cochez « Auto-restart » pour redémarrer automatiquement après un Pull/Sync de{' '}
              <strong className="font-mono text-slate-700 dark:text-slate-200">
                {activeRepo.repo.name}
              </strong>
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/90 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Conteneur</th>
                <th className="py-2.5 px-4 font-medium">Image</th>
                <th className="py-2.5 px-4 font-medium">État</th>
                <th className="py-2.5 px-4 font-medium">Réseaux &amp; IP</th>
                <th className="py-2.5 px-4 font-medium">Ports</th>
                {activeRepo && <th className="py-2.5 px-4 font-medium">Auto-restart</th>}
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {overview.containers.map((c) => {
                const st = stateLabel(c.state);
                const isBusy = busyContainerId === c.id;
                const isLinked = linkedSet.has(c.name) || linkedSet.has(c.id);
                return (
                  <tr
                    key={c.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{c.name}</div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {c.shortId}
                        {c.repoName ? ` · ${c.repoName}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                      {c.image}
                    </td>
                    <td className={`py-3 px-4 text-xs font-semibold whitespace-nowrap ${st.cls}`}>
                      {st.text}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300">
                      {c.networks.length === 0
                        ? 'Aucun'
                        : c.networks.map((n) => `${n.name} (${n.ipAddress || 'auto'})`).join(' · ')}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                      {c.ports.length === 0
                        ? '—'
                        : c.ports
                            .map((p) =>
                              p.publicPort
                                ? `${p.publicPort}→${p.privatePort}/${p.type}`
                                : `${p.privatePort}/${p.type}`
                            )
                            .join(', ')}
                    </td>
                    {activeRepo && (
                      <td className="py-3 px-4">
                        <input
                          type="checkbox"
                          checked={isLinked}
                          aria-label={`Redémarrer ${c.name} après sync`}
                          onChange={() => toggleLinkedContainer(c.name)}
                          className="cursor-pointer"
                        />
                      </td>
                    )}
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleContainerAction(c, 'restart')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          <RotateCw className={`w-3 h-3 ${isBusy ? 'animate-spin' : ''}`} />
                          Redémarrer
                        </button>
                        {c.state === 'running' ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleContainerAction(c, 'stop')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <Square className="w-3 h-3" />
                            Arrêter
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleContainerAction(c, 'start')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <Play className="w-3 h-3" />
                            Démarrer
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleViewLogs(c)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                        >
                          <Terminal className="w-3 h-3" />
                          Logs
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Container Logs Viewer (when opened) */}
      {logsTarget && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Logs conteneur · {logsTarget.name}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setLogsTarget(null)}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
            >
              Fermer
            </button>
          </div>
          <pre className="p-4 text-xs font-mono leading-relaxed bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-200 overflow-x-auto max-h-64">
            {logsTarget.text}
          </pre>
        </section>
      )}

      {/* Bottom 2-Column Grid: Host Interfaces + Docker Action Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center gap-2">
            <Globe className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Interfaces réseau du serveur hôte
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800/90 text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-4 font-medium">Interface</th>
                  <th className="py-2 px-4 font-medium">Famille</th>
                  <th className="py-2 px-4 font-medium">Adresse / CIDR</th>
                  <th className="py-2 px-4 font-medium text-right">Portée</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {overview.hostInterfaces.map((iface, idx) => (
                  <tr key={`${iface.name}-${iface.address}-${idx}`}>
                    <td className="py-2 px-4 font-mono font-medium text-slate-800 dark:text-slate-200">
                      {iface.name}
                    </td>
                    <td className="py-2 px-4 font-mono text-slate-500 dark:text-slate-400">
                      {iface.family}
                    </td>
                    <td className="py-2 px-4 font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                      {iface.cidr}
                    </td>
                    <td className="py-2 px-4 text-right text-slate-500 dark:text-slate-400">
                      {iface.internal ? 'Boucle locale' : 'Externe'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center gap-2">
            <Server className="w-4 h-4 text-slate-500 dark:text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Actions Docker récentes
            </h3>
          </div>
          {actionLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Redémarrez ou arrêtez un conteneur pour voir les événements ici.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70 max-h-64 overflow-y-auto">
              {actionLogs.map((item) => (
                <div key={item.id} className="px-4 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {item.containerName} · {item.action}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {new Date(item.timestamp).toLocaleTimeString('fr-FR')}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-400 mt-0.5">{item.message}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
