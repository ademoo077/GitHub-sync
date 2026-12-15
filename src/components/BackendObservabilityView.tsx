import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Cpu,
  FileJson,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Send,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type {
  ApiTestResponse,
  ContainerExecResult,
  ObservabilityMetricsResponse,
  OpenApiInspectResult,
  RepoStatusDetail,
} from '../types';

interface BackendObservabilityViewProps {
  repos: RepoStatusDetail[];
  activeRepoId: string;
  initialContainerId?: string | null;
  onNotify: (msg: string, isError?: boolean) => void;
}

interface TerminalEntry {
  id: string;
  command: string;
  result: ContainerExecResult;
}

export function BackendObservabilityView({
  repos,
  activeRepoId,
  initialContainerId,
  onNotify,
}: BackendObservabilityViewProps) {
  const [metrics, setMetrics] = useState<ObservabilityMetricsResponse | null>(null);
  const [loadingMetrics, setLoadingMetrics] = useState(true);
  const [autoPollMetrics, setAutoPollMetrics] = useState(true);
  const [selectedContainerId, setSelectedContainerId] = useState<string>(initialContainerId || '');

  // Exec Terminal state
  const [commandInput, setCommandInput] = useState('ps');
  const [execBusy, setExecBusy] = useState(false);
  const [terminalHistory, setTerminalHistory] = useState<TerminalEntry[]>([]);

  // Live SSE Logs state
  const [liveStreaming, setLiveStreaming] = useState(false);
  const [liveLines, setLiveLines] = useState<string[]>([]);
  const stopStreamRef = useRef<(() => void) | null>(null);
  const logsEndRef = useRef<HTMLDivElement | null>(null);

  // OpenAPI & API Tester state
  const [apiRepoId, setApiRepoId] = useState(activeRepoId || repos[0]?.repo.id || '');
  const [openApiSpec, setOpenApiSpec] = useState<OpenApiInspectResult | null>(null);
  const [httpMethod, setHttpMethod] = useState('GET');
  const [httpUrl, setHttpUrl] = useState('http://127.0.0.1:3000/api/health');
  const [httpHeadersText, setHttpHeadersText] = useState('{\n  "Accept": "application/json"\n}');
  const [httpBodyText, setHttpBodyText] = useState('');
  const [sendingApi, setSendingApi] = useState(false);
  const [apiResponse, setApiResponse] = useState<ApiTestResponse | null>(null);

  const loadMetrics = useCallback(async () => {
    try {
      const data = await api.getObservabilityMetrics();
      setMetrics(data);
      setSelectedContainerId((prev) => {
        if (initialContainerId && data.containers.some((c) => c.id === initialContainerId)) {
          return initialContainerId;
        }
        if (prev && data.containers.some((c) => c.id === prev)) return prev;
        return data.containers[0]?.id || '';
      });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur collecte métriques', true);
    } finally {
      setLoadingMetrics(false);
    }
  }, [initialContainerId, onNotify]);

  useEffect(() => {
    void loadMetrics();
  }, [loadMetrics]);

  useEffect(() => {
    if (initialContainerId) {
      setSelectedContainerId(initialContainerId);
    }
  }, [initialContainerId]);

  useEffect(() => {
    if (!autoPollMetrics) return;
    const timer = setInterval(() => {
      void loadMetrics();
    }, 5000);
    return () => clearInterval(timer);
  }, [autoPollMetrics, loadMetrics]);

  // Manage SSE log stream lifecycle cleanly
  const stopStream = useCallback(() => {
    stopStreamRef.current?.();
    stopStreamRef.current = null;
    setLiveStreaming(false);
  }, []);

  const startStream = useCallback(
    (targetId: string) => {
      if (!targetId) return;
      stopStream();
      setLiveLines([]);
      setLiveStreaming(true);
      stopStreamRef.current = api.streamContainerLogs(
        targetId,
        (line) => {
          setLiveLines((prev) => [...prev.slice(-240), line]);
        },
        (errMsg) => {
          onNotify(errMsg, true);
          setLiveStreaming(false);
        }
      );
    },
    [onNotify, stopStream]
  );

  useEffect(() => {
    return () => {
      stopStreamRef.current?.();
    };
  }, []);

  useEffect(() => {
    if (liveStreaming) {
      logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [liveLines, liveStreaming]);

  useEffect(() => {
    if (!apiRepoId && (activeRepoId || repos[0]?.repo.id)) {
      setApiRepoId(activeRepoId || repos[0].repo.id);
    }
  }, [activeRepoId, repos, apiRepoId]);

  const loadOpenApi = useCallback(async (repoId: string) => {
    if (!repoId) return;
    try {
      const spec = await api.inspectOpenApi(repoId);
      setOpenApiSpec(spec);
    } catch {
      setOpenApiSpec(null);
    }
  }, []);

  useEffect(() => {
    if (apiRepoId) {
      void loadOpenApi(apiRepoId);
    }
  }, [apiRepoId, loadOpenApi]);

  const handleExecSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedContainerId || !commandInput.trim()) return;
    setExecBusy(true);
    const cmd = commandInput.trim();
    try {
      const res = await api.execContainerCommand(selectedContainerId, cmd);
      setTerminalHistory((prev) => [
        ...prev.slice(-20),
        { id: `${Date.now()}-${Math.random()}`, command: cmd, result: res },
      ]);
      setCommandInput('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur exec conteneur', true);
    } finally {
      setExecBusy(false);
    }
  };

  const handleScaffoldOpenApi = async () => {
    if (!apiRepoId) return;
    try {
      const spec = await api.scaffoldOpenApi(apiRepoId);
      setOpenApiSpec(spec);
      onNotify(`Spécification ${spec.fileName || 'openapi.json'} générée.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Génération OpenAPI impossible', true);
    }
  };

  const handleRunApiTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingApi(true);
    try {
      let parsedHeaders: Record<string, string> = {};
      if (httpHeadersText.trim()) {
        parsedHeaders = JSON.parse(httpHeadersText) as Record<string, string>;
      }
      const res = await api.runApiTest({
        url: httpUrl.trim(),
        method: httpMethod,
        headers: parsedHeaders,
        body: httpBodyText.trim() || undefined,
      });
      setApiResponse(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test API échoué', true);
    } finally {
      setSendingApi(false);
    }
  };

  const activeContainer = metrics?.containers.find((c) => c.id === selectedContainerId) || null;

  return (
    <div className="space-y-6">
      {/* 1. Container CPU & RAM Metrics */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Cpu className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Observabilité Backend : Métriques, Shell Exec &amp; Testeur API
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Supervision CPU/RAM en direct par conteneur, shell de diagnostic, streaming de logs SSE et testeur OpenAPI.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoPollMetrics}
                onChange={(e) => setAutoPollMetrics(e.target.checked)}
              />
              Métriques auto (5s)
            </label>
            <button
              type="button"
              onClick={() => void loadMetrics()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingMetrics ? 'animate-spin' : ''}`} />
              Actualiser
            </button>
          </div>
        </div>

        {metrics && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">
                  Hôte · CPU &amp; Load 1m
                </div>
                <div className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
                  {metrics.host.cpuCount} vCPU · {metrics.host.loadAvg1m}
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">
                  RAM Hôte utilisée
                </div>
                <div className="mt-1 text-base font-bold text-cyan-600 dark:text-cyan-400">
                  {metrics.host.memoryUsedMb} / {metrics.host.memoryTotalMb} Mo ({metrics.host.memoryUsedPct}%)
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">
                  Conteneurs supervisés
                </div>
                <div className="mt-1 text-base font-bold text-emerald-600 dark:text-emerald-400">
                  {metrics.containers.filter((c) => c.state === 'running').length} /{' '}
                  {metrics.containers.length} actifs
                </div>
              </div>
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">
                  Collecte
                </div>
                <div className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
                  {new Date(metrics.collectedAt).toLocaleTimeString('fr-FR')}
                </div>
              </div>
            </div>

            {metrics.containers.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-4 font-medium">Conteneur</th>
                      <th className="py-2 px-3 font-medium">CPU %</th>
                      <th className="py-2 px-3 font-medium">Mémoire RAM</th>
                      <th className="py-2 px-3 font-medium">Réseau RX / TX</th>
                      <th className="py-2 px-3 font-medium">PIDs</th>
                      <th className="py-2 pl-3 text-right font-medium">Inspecter</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                    {metrics.containers.map((c) => (
                      <tr
                        key={c.id}
                        className={
                          selectedContainerId === c.id
                            ? 'bg-cyan-50/50 dark:bg-cyan-950/20'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }
                      >
                        <td className="py-2.5 pr-4 font-sans">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {c.name}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {c.image} · {c.state === 'running' ? 'Actif' : 'Arrêté'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 w-36">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className="h-full bg-cyan-500"
                                style={{ width: `${Math.min(100, c.cpuPercent)}%` }}
                              />
                            </div>
                            <span className="w-11 text-right">{c.cpuPercent}%</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 w-52">
                          <div className="flex items-center gap-2">
                            <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full ${
                                  c.memoryPercent > 80 ? 'bg-amber-500' : 'bg-emerald-500'
                                }`}
                                style={{ width: `${Math.min(100, c.memoryPercent)}%` }}
                              />
                            </div>
                            <span>
                              {c.memoryUsedMb}/{c.memoryLimitMb} Mo
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                          {c.netRxKb} Ko / {c.netTxKb} Ko
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{c.pids}</td>
                        <td className="py-2.5 pl-3 text-right font-sans">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedContainerId(c.id);
                              startStream(c.id);
                            }}
                            className="px-2.5 py-1 text-xs font-semibold rounded-md border border-cyan-500/40 text-cyan-700 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-950/30 cursor-pointer"
                          >
                            Shell &amp; Logs
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      {/* 2. Interactive Exec Terminal + Live SSE Log Stream */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Container Exec Shell */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 flex flex-col space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Terminal conteneur (Exec)
              </h3>
            </div>
            <select
              value={selectedContainerId}
              onChange={(e) => setSelectedContainerId(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono max-w-[200px]"
            >
              {!metrics?.containers.length && <option value="">Aucun conteneur</option>}
              {metrics?.containers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
            {['ps', 'env', 'ls -la', 'pwd', 'df -h', 'free -m', 'node -v', 'help'].map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => setCommandInput(q)}
                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-[240px] max-h-[320px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-3.5 font-mono text-xs space-y-3">
            {terminalHistory.length === 0 ? (
              <div className="text-slate-400">
                Prêt : sélectionnez un conteneur et lancez une commande (ex: ps, env, ls -la, node -v, python3 --version).
              </div>
            ) : (
              terminalHistory.map((item) => (
                <div key={item.id} className="space-y-1">
                  <div className="flex items-center justify-between text-cyan-400">
                    <span>
                      root@{item.result.containerName}:/app# {item.command}
                    </span>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      exit {item.result.exitCode} · {item.result.durationMs}ms
                    </span>
                  </div>
                  {item.result.stdout && (
                    <pre className="whitespace-pre-wrap text-slate-200 leading-relaxed">
                      {item.result.stdout}
                    </pre>
                  )}
                  {item.result.stderr && (
                    <pre className="whitespace-pre-wrap text-red-400 leading-relaxed">
                      {item.result.stderr}
                    </pre>
                  )}
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleExecSubmit} className="flex items-center gap-2">
            <input
              type="text"
              value={commandInput}
              onChange={(e) => setCommandInput(e.target.value)}
              disabled={!selectedContainerId || execBusy}
              placeholder="Commande (ex: ls -la, env, node -v)..."
              className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
            />
            <button
              type="submit"
              disabled={!selectedContainerId || execBusy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {execBusy ? '...' : 'Exécuter'}
            </button>
          </form>
        </section>

        {/* Real-Time SSE Streaming Logs */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 flex flex-col space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Radio
                className={`w-4 h-4 ${
                  liveStreaming ? 'text-emerald-500' : 'text-slate-500 dark:text-slate-400'
                }`}
              />
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Logs temps réel (Streaming SSE)
              </h3>
            </div>
            <div className="flex items-center gap-2">
              {liveStreaming ? (
                <button
                  type="button"
                  onClick={stopStream}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-300 dark:border-amber-800/70 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
                >
                  <Pause className="w-3.5 h-3.5" />
                  Mettre en pause
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!selectedContainerId}
                  onClick={() => startStream(selectedContainerId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  <Activity className="w-3.5 h-3.5" />
                  Démarrer le stream
                </button>
              )}
              <button
                type="button"
                onClick={() => setLiveLines([])}
                aria-label="Effacer les logs"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center justify-between">
            <span>Cible : {activeContainer ? activeContainer.name : 'Aucun conteneur'}</span>
            <span>{liveStreaming ? '● Flux connecté' : '● Flux en veille'}</span>
          </div>

          <div className="flex-1 min-h-[260px] max-h-[340px] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 p-3.5 font-mono text-[11px] leading-relaxed space-y-1">
            {liveLines.length === 0 ? (
              <div className="text-slate-400">
                Cliquez sur « Démarrer le stream » pour observer les logs du conteneur en temps réel.
              </div>
            ) : (
              liveLines.map((line, idx) => (
                <div key={idx} className="break-all">
                  {line}
                </div>
              ))
            )}
            <div ref={logsEndRef} />
          </div>
        </section>
      </div>

      {/* 3. Integrated OpenAPI / Swagger & HTTP API Tester */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <FileJson className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                3. Testeur d&apos;API intégré (Swagger / OpenAPI / Healthcheck)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Chargez les endpoints OpenAPI d&apos;un service et exécutez des appels HTTP directement depuis la console.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {repos.length > 0 && (
              <select
                value={apiRepoId}
                onChange={(e) => setApiRepoId(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              >
                {repos.map((r) => (
                  <option key={r.repo.id} value={r.repo.id}>
                    {r.repo.name}
                  </option>
                ))}
              </select>
            )}
            {apiRepoId && !openApiSpec?.found && (
              <button
                type="button"
                onClick={handleScaffoldOpenApi}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-cyan-500/40 text-cyan-700 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-950/30 cursor-pointer"
              >
                Générer openapi.json
              </button>
            )}
          </div>
        </div>

        {openApiSpec && openApiSpec.endpoints.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {openApiSpec.endpoints.map((ep, idx) => (
              <button
                key={`${ep.method}-${ep.path}-${idx}`}
                type="button"
                onClick={() => {
                  setHttpMethod(ep.method);
                  const base = openApiSpec.serverUrl.replace(/\/$/, '');
                  setHttpUrl(`${base}${ep.path}`);
                }}
                className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 hover:border-cyan-500/60 bg-slate-50/70 dark:bg-[#06090F] cursor-pointer"
              >
                <span className="font-bold text-cyan-600 dark:text-cyan-400">{ep.method}</span>
                <span className="text-slate-800 dark:text-slate-200">{ep.path}</span>
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleRunApiTest} className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <select
              value={httpMethod}
              onChange={(e) => setHttpMethod(e.target.value)}
              className="w-28 px-3 py-2 text-xs font-mono font-bold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
            >
              {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <input
              type="url"
              required
              value={httpUrl}
              onChange={(e) => setHttpUrl(e.target.value)}
              placeholder="http://127.0.0.1:3000/api/health"
              className="flex-1 min-w-[220px] px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
            />
            <button
              type="submit"
              disabled={sendingApi}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {sendingApi ? 'Envoi...' : 'Envoyer'}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                En-têtes HTTP (JSON)
              </label>
              <textarea
                rows={4}
                value={httpHeadersText}
                onChange={(e) => setHttpHeadersText(e.target.value)}
                spellCheck={false}
                className="w-full p-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Corps de requête (JSON / Texte)
              </label>
              <textarea
                rows={4}
                value={httpBodyText}
                onChange={(e) => setHttpBodyText(e.target.value)}
                spellCheck={false}
                placeholder='{"status": "ok"}'
                className="w-full p-3 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
            </div>
          </div>
        </form>

        {apiResponse && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
              <span
                className={`font-bold ${
                  apiResponse.ok
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                HTTP {apiResponse.status} {apiResponse.statusText}
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                {apiResponse.latencyMs} ms · {apiResponse.sizeBytes} o
              </span>
            </div>
            <pre className="p-3 rounded-lg bg-white dark:bg-[#0C121D] border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto max-h-64">
              {apiResponse.body || '(corps vide)'}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
}
