import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Check,
  Container,
  Copy,
  FileCode,
  Globe,
  Hammer,
  Layers,
  Network,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Save,
  Server,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type {
  ContainerUpsertInput,
  DockerActionLog,
  DockerBuildResult,
  DockerContainerInfo,
  DockerImageInfo,
  DockerOverview,
  RepoStatusDetail,
  SyncPolicy,
  TargetArch,
} from '../types';
import { DockerContainerModal } from './DockerContainerModal';

interface DockerNetworkViewProps {
  repos: RepoStatusDetail[];
  activeRepo: RepoStatusDetail | null;
  onUpdatePolicy: (patch: Partial<SyncPolicy>) => Promise<void>;
  onRefreshRepos: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
  onInspectContainer?: (containerId: string) => void;
}

type StudioSection = 'containers' | 'images' | 'compose';

const ARCH_OPTIONS: ReadonlyArray<{ value: TargetArch; label: string }> = [
  { value: 'linux/amd64', label: 'linux/amd64 (x86_64 Serveur)' },
  { value: 'linux/arm64', label: 'linux/arm64 (ARM64 / Graviton)' },
  { value: 'linux/arm/v7', label: 'linux/arm/v7 (Edge ARM)' },
];

const DOCKERFILE_PRESETS: ReadonlyArray<{ id: string; label: string; baseImage: string }> = [
  { id: 'nestjs', label: 'NestJS 12 / Node 26 LTS', baseImage: 'node:26-alpine' },
  { id: 'nextjs-node', label: 'Next.js 16.5 / Node 26 LTS', baseImage: 'node:26-alpine' },
  { id: 'python-fastapi', label: 'FastAPI 0.165 / Python 3.15', baseImage: 'python:3.15-slim' },
  { id: 'go-microservice', label: 'Go 1.27 / Distroless Debian 13', baseImage: 'golang:1.27-alpine → static-debian13:nonroot' },
  { id: 'java-springboot', label: 'Spring Boot 4.2 / Java 25 LTS', baseImage: 'maven:3.9-eclipse-temurin-25-alpine → 25-jre-alpine' },
  { id: 'laravel-php', label: 'Laravel 13 / PHP 8.5 FPM', baseImage: 'composer:2 → php:8.5-fpm-alpine' },
];

const COMPOSE_SNIPPETS: ReadonlyArray<{
  key: string;
  label: string;
  serviceName: string;
  block: string;
}> = [
  {
    key: 'postgres',
    label: '+ PostgreSQL 17',
    serviceName: 'postgres',
    block: `  postgres:
    image: postgres:17-alpine
    restart: unless-stopped
    environment:
      POSTGRES_DB: app_db
      POSTGRES_USER: app_user
      POSTGRES_PASSWORD: "\${DB_PASSWORD:-change_me}"
    volumes:
      - pg_data:/var/lib/postgresql/data
    networks:
      - backend-net`,
  },
  {
    key: 'redis',
    label: '+ Redis 7.4',
    serviceName: 'redis',
    block: `  redis:
    image: redis:7.4-alpine
    command: redis-server --appendonly yes
    restart: unless-stopped
    networks:
      - backend-net`,
  },
  {
    key: 'rabbitmq',
    label: '+ RabbitMQ 4.0',
    serviceName: 'rabbitmq',
    block: `  rabbitmq:
    image: rabbitmq:4.0-management-alpine
    restart: unless-stopped
    ports:
      - "15672:15672"
    networks:
      - backend-net`,
  },
  {
    key: 'worker',
    label: '+ Worker Queue',
    serviceName: 'worker',
    block: `  worker:
    image: node:22-alpine
    command: node dist/worker.js
    restart: unless-stopped
    networks:
      - backend-net`,
  },
];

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
  repos,
  activeRepo,
  onUpdatePolicy,
  onRefreshRepos,
  onNotify,
  onInspectContainer,
}: DockerNetworkViewProps) {
  const [studioSection, setStudioSection] = useState<StudioSection>('containers');
  const [overview, setOverview] = useState<DockerOverview | null>(null);
  const [images, setImages] = useState<DockerImageInfo[]>([]);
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

  // Container Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingContainer, setEditingContainer] = useState<DockerContainerInfo | null>(null);
  const [prefillImage, setPrefillImage] = useState<string | undefined>(undefined);

  // Images & Buildx Studio state
  const [selectedRepoId, setSelectedRepoId] = useState(
    activeRepo?.repo.id || repos[0]?.repo.id || ''
  );
  const [imageRepoName, setImageRepoName] = useState('wilaya-alger/backend-api');
  const [imageTag, setImageTag] = useState('v1.0.0');
  const [targetPlatforms, setTargetPlatforms] = useState<TargetArch[]>([
    'linux/amd64',
    'linux/arm64',
  ]);
  const [dockerfileText, setDockerfileText] = useState('');
  const [dockerBakeHcl, setDockerBakeHcl] = useState<string | null>(null);
  const [dockerfileExists, setDockerfileExists] = useState(false);
  const [copiedCmdKey, setCopiedCmdKey] = useState<string | null>(null);
  const [buildingImage, setBuildingImage] = useState(false);
  const [lastBuildResult, setLastBuildResult] = useState<DockerBuildResult | null>(null);

  // Compose Editor state
  const [composeYaml, setComposeYaml] = useState('');
  const [composeFileName, setComposeFileName] = useState('docker-compose.yml');
  const [loadingCompose, setLoadingCompose] = useState(false);
  const [savingCompose, setSavingCompose] = useState(false);

  useEffect(() => {
    if (!selectedRepoId && (activeRepo?.repo.id || repos[0]?.repo.id)) {
      setSelectedRepoId(activeRepo?.repo.id || repos[0].repo.id);
    }
  }, [activeRepo, repos, selectedRepoId]);

  const loadData = useCallback(
    async (quiet = false) => {
      if (!quiet) setScanning(true);
      try {
        const [ov, logsRes, imgRes] = await Promise.all([
          api.getDockerOverview(),
          api.getDockerLogs(),
          api.listDockerImages(),
        ]);
        setOverview(ov);
        setActionLogs(logsRes.logs);
        setImages(imgRes.images);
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

  const loadWorkspaceFiles = useCallback(
    async (repoId: string) => {
      if (!repoId) return;
      setLoadingCompose(true);
      try {
        const [dfRes, compRes] = await Promise.all([
          api.getWorkspaceDockerfile(repoId),
          api.getWorkspaceCompose(repoId),
        ]);
        setDockerfileText(dfRes.dockerfile);
        setDockerfileExists(dfRes.exists);
        setDockerBakeHcl(dfRes.dockerBakeHcl);
        setComposeYaml(compRes.yaml);
        setComposeFileName(compRes.fileName);
        setImageRepoName(`wilaya-alger/${repoId.toLowerCase().replace(/[^a-z0-9-]/g, '-')}`);
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Chargement Dockerfile/Compose échoué', true);
      } finally {
        setLoadingCompose(false);
      }
    },
    [onNotify]
  );

  useEffect(() => {
    if (selectedRepoId && (studioSection === 'images' || studioSection === 'compose')) {
      void loadWorkspaceFiles(selectedRepoId);
    }
  }, [selectedRepoId, studioSection, loadWorkspaceFiles]);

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

  const handleDeleteContainer = async (c: DockerContainerInfo) => {
    setBusyContainerId(c.id);
    try {
      const matchedRepo = repos.find((r) => r.repo.name === c.repoName);
      const res = await api.removeContainer(c.id, matchedRepo?.repo.id);
      setOverview(res.overview);
      const logsRes = await api.getDockerLogs();
      setActionLogs(logsRes.logs);
      await onRefreshRepos();
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
    } finally {
      setBusyContainerId(null);
    }
  };

  const handleSaveContainer = async (payload: ContainerUpsertInput) => {
    const res = await api.upsertContainer(payload);
    setOverview(res.overview);
    const logsRes = await api.getDockerLogs();
    setActionLogs(logsRes.logs);
    await onRefreshRepos();
    onNotify(res.message);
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

  const handleApplyPreset = async (stack: string) => {
    try {
      const res = await api.getDockerfilePreset(stack);
      setDockerfileText(res.dockerfile);
      onNotify(`Modèle Dockerfile ${stack} chargé dans l'éditeur.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Impossible de charger le preset', true);
    }
  };

  const togglePlatform = (arch: TargetArch) => {
    setTargetPlatforms((prev) =>
      prev.includes(arch) ? prev.filter((a) => a !== arch) : [...prev, arch]
    );
  };

  const handleBuildImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepoId) {
      onNotify('Sélectionnez un dépôt/espace de travail cible.', true);
      return;
    }
    if (targetPlatforms.length === 0) {
      onNotify('Sélectionnez au moins une architecture cible.', true);
      return;
    }
    setBuildingImage(true);
    try {
      const res = await api.buildDockerImage({
        repoId: selectedRepoId,
        imageName: imageRepoName.trim(),
        tag: imageTag.trim() || 'latest',
        platforms: targetPlatforms,
        dockerfileContent: dockerfileText,
      });
      setLastBuildResult(res);
      await Promise.all([loadData(true), loadWorkspaceFiles(selectedRepoId), onRefreshRepos()]);
      onNotify(`Image ${res.image.repository}:${res.image.tag} compilée (${res.image.platforms.join(', ')}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Échec compilation image', true);
    } finally {
      setBuildingImage(false);
    }
  };

  const handleRemoveImage = async (img: DockerImageInfo) => {
    try {
      await api.removeDockerImage(img.id);
      await loadData(true);
      onNotify(`Image ${img.repository}:${img.tag} retirée.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression image impossible', true);
    }
  };

  const handleInsertComposeSnippet = (serviceName: string, block: string) => {
    if (new RegExp(`^  ${serviceName}:`, 'm').test(composeYaml)) {
      onNotify(`Le service ${serviceName} est déjà présent dans ce fichier Compose.`, true);
      return;
    }
    const base = composeYaml.trim() ? composeYaml : 'services:\n\nnetworks:\n  backend-net:\n    driver: bridge\n';
    const lines = base.split('\n');
    const servicesIdx = lines.findIndex((l) => /^services:\s*$/.test(l));
    if (servicesIdx === -1) {
      setComposeYaml(`services:\n${block}\n\n${base}`);
      return;
    }
    let insertAt = lines.length;
    for (let i = servicesIdx + 1; i < lines.length; i += 1) {
      if (/^[a-zA-Z0-9_-]+:\s*$/.test(lines[i])) {
        insertAt = i;
        break;
      }
    }
    lines.splice(insertAt, 0, block, '');
    let next = lines.join('\n');
    if (!/^networks:\s*$/m.test(next)) {
      next += '\nnetworks:\n  backend-net:\n    driver: bridge\n    internal: true\n';
    } else if (!/^  backend-net:/m.test(next)) {
      next = next.replace(
        /^networks:\s*$/m,
        'networks:\n  backend-net:\n    driver: bridge\n    internal: true'
      );
    }
    if (serviceName === 'postgres' && !/^volumes:\s*$/m.test(next)) {
      next += '\nvolumes:\n  pg_data:\n';
    } else if (serviceName === 'postgres' && !/^  pg_data:/m.test(next)) {
      next = next.replace(/^volumes:\s*$/m, 'volumes:\n  pg_data:');
    }
    setComposeYaml(next);
  };

  const handleSaveCompose = async () => {
    if (!selectedRepoId) return;
    setSavingCompose(true);
    try {
      const res = await api.saveWorkspaceCompose(selectedRepoId, composeYaml);
      setOverview(res.overview);
      const logsRes = await api.getDockerLogs();
      setActionLogs(logsRes.logs);
      await onRefreshRepos();
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur sauvegarde Docker Compose', true);
    } finally {
      setSavingCompose(false);
    }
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
      : 'Studio Compose & Interfaces Serveur (mode manifeste)';

  const linkedSet = new Set(activeRepo?.repo.policy.linkedContainers || []);
  const networkNames = overview.networks.map((n) => n.name);

  return (
    <div className="space-y-6">
      {/* Header Summary Strip + Studio Sub-Navigation */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Docker Studio : Conteneurs, Images Multi-Arch &amp; Compose
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium text-cyan-600 dark:text-cyan-400">{modeLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {overview.containers.length} conteneur{overview.containers.length > 1 ? 's' : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {images.length} image{images.length > 1 ? 's' : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {overview.networks.length} réseau{overview.networks.length > 1 ? 'x' : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                Buildx {overview.buildxAvailable ? 'natif' : 'Bake/CI prêt'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none mr-1">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
              />
              Auto-scan (10s)
            </label>
            <button
              type="button"
              disabled={scanning}
              onClick={() => loadData(false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              Actualiser
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingContainer(null);
                setPrefillImage(undefined);
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Créer un conteneur
            </button>
          </div>
        </div>

        {/* Studio Tabs */}
        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap gap-1.5">
          {(
            [
              { key: 'containers', label: 'Conteneurs & Topologie', icon: Container },
              { key: 'images', label: 'Images & Buildx Multi-Arch', icon: Layers },
              { key: 'compose', label: 'Éditeur Docker Compose', icon: FileCode },
            ] as const
          ).map(({ key, label, icon: Icon }) => {
            const active = studioSection === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setStudioSection(key)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-cyan-600 text-white shadow-sm'
                    : 'bg-slate-100/90 dark:bg-[#06090F] text-slate-600 dark:text-slate-300 hover:bg-slate-200/80 dark:hover:bg-slate-800/70'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {studioSection === 'containers' ? (
        <>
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
                Aucun conteneur ni fichier docker-compose.yml détecté. Cliquez sur « Créer un conteneur » pour démarrer un service.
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
                        {overview.hostInterfaces.find((i) => !i.internal && i.family === 'IPv4')
                          ?.address ||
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
                              isSel ? 'stroke-cyan-500' : 'stroke-slate-300 dark:stroke-slate-700'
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
                              .map((p) =>
                                p.publicPort ? `${p.publicPort}:${p.privatePort}` : `${p.privatePort}`
                              )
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
                  Conteneurs actifs &amp; Pilotage complet
                </h3>
              </div>
              {activeRepo && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Auto-restart après sync de{' '}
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
                    <th className="py-2.5 px-4 font-medium">Image &amp; Quotas</th>
                    <th className="py-2.5 px-4 font-medium">État</th>
                    <th className="py-2.5 px-4 font-medium">Réseaux &amp; IP</th>
                    <th className="py-2.5 px-4 font-medium">Ports</th>
                    {activeRepo && <th className="py-2.5 px-4 font-medium">Sync</th>}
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
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {c.name}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {c.shortId}
                            {c.repoName ? ` · ${c.repoName}` : ''}
                            {c.envVars.length > 0 ? ` · ${c.envVars.length} env` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-700 dark:text-slate-300">
                          <div>{c.image}</div>
                          {(c.cpuLimit || c.memoryLimitMb) && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                              {c.cpuLimit ? `${c.cpuLimit} vCPU` : ''}{' '}
                              {c.memoryLimitMb ? `· ${c.memoryLimitMb} Mo` : ''}
                            </div>
                          )}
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
                              onClick={() => {
                                setEditingContainer(c);
                                setPrefillImage(undefined);
                                setModalOpen(true);
                              }}
                              title="Modifier image, ports, env et réseaux"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                            >
                              <Pencil className="w-3 h-3" />
                              Modifier
                            </button>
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
                              className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                            >
                              <Terminal className="w-3 h-3" />
                              Logs
                            </button>
                            {onInspectContainer && (
                              <button
                                type="button"
                                onClick={() => onInspectContainer(c.id)}
                                title="Ouvrir Shell, Logs temps réel et CPU/RAM"
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium rounded-md border border-cyan-200 dark:border-cyan-800/70 bg-cyan-50/70 dark:bg-cyan-950/30 hover:bg-cyan-100 dark:hover:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300 cursor-pointer whitespace-nowrap"
                              >
                                <Terminal className="w-3 h-3" />
                                Shell &amp; Live
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeleteContainer(c)}
                              aria-label="Supprimer conteneur"
                              className="p-1.5 rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 cursor-pointer"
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
          </section>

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
                  Créez, modifiez ou redémarrez un conteneur pour voir les événements ici.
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
        </>
      ) : studioSection === 'images' ? (
        <div className="space-y-6">
          {/* Buildx Multi-Architecture Image Builder */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Studio Images Docker &amp; Buildx Multi-Architecture
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Éditez votre Dockerfile multi-stage, générez docker-bake.hcl + workflow CI/CD et compilez pour amd64 / arm64.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedRepoId}
                  onChange={(e) => setSelectedRepoId(e.target.value)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                >
                  {repos.map((r) => (
                    <option key={r.repo.id} value={r.repo.id}>
                      Espace : {r.repo.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <form onSubmit={handleBuildImage} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Nom de l&apos;image (Repository)
                  </label>
                  <input
                    type="text"
                    required
                    value={imageRepoName}
                    onChange={(e) => setImageRepoName(e.target.value)}
                    placeholder="wilaya-alger/api-service"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Tag de version
                  </label>
                  <input
                    type="text"
                    required
                    value={imageTag}
                    onChange={(e) => setImageTag(e.target.value)}
                    placeholder="v1.0.0"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Modèle Dockerfile multi-stack
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {DOCKERFILE_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleApplyPreset(p.id)}
                        className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Architectures cibles Buildx
                  </label>
                </div>
                <div className="flex flex-wrap gap-4 text-xs font-mono">
                  {ARCH_OPTIONS.map((arch) => (
                    <label key={arch.value} className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={targetPlatforms.includes(arch.value)}
                        onChange={() => togglePlatform(arch.value)}
                        className="rounded border-slate-300 dark:border-slate-600 text-cyan-600"
                      />
                      <span>{arch.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Dockerfile ({selectedRepoId}/Dockerfile)
                  </label>
                  <span
                    className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                      dockerfileExists
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {dockerfileExists
                      ? 'Dockerfile propre détecté dans le projet'
                      : 'Modèle prêt à écrire — cliquez Compiler pour enregistrer'}
                  </span>
                </div>
                <textarea
                  rows={14}
                  value={dockerfileText}
                  onChange={(e) => setDockerfileText(e.target.value)}
                  spellCheck={false}
                  className="w-full p-3.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono leading-relaxed"
                />
              </div>

              {/* Build Guide for Deployment */}
              <div className="rounded-xl border border-cyan-500/30 bg-cyan-50/40 dark:bg-cyan-950/15 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      Comment construire l&apos;image à déployer
                    </h4>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Tout projet créé depuis un modèle génère son propre <code className="font-mono">Dockerfile</code> multi-étapes (non-root) dans son dossier workspace.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px] font-mono">
                  {[
                    {
                      key: 'local',
                      label: '1. Build local (architecture hôte)',
                      cmd: `docker build -t ${imageRepoName || 'wilaya-alger/app'}:${imageTag || 'v1.0.0'} .`,
                    },
                    {
                      key: 'buildx',
                      label: '2. Buildx multi-arch & push registre',
                      cmd: `docker buildx build --platform ${(targetPlatforms.length ? targetPlatforms : ['linux/amd64', 'linux/arm64']).join(',')} -t ${imageRepoName || 'wilaya-alger/app'}:${imageTag || 'v1.0.0'} --push .`,
                    },
                    {
                      key: 'bake',
                      label: '3. Build reproductible via docker-bake.hcl',
                      cmd: `docker buildx bake -f docker-bake.hcl`,
                    },
                    {
                      key: 'compose',
                      label: '4. Construire & démarrer la stack complète',
                      cmd: `docker compose up -d --build`,
                    },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-2.5 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 font-sans">
                        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                          {item.label}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(item.cmd);
                            setCopiedCmdKey(item.key);
                            setTimeout(() => setCopiedCmdKey(null), 1800);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          {copiedCmdKey === item.key ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          Copier
                        </button>
                      </div>
                      <div className="text-cyan-700 dark:text-cyan-300 break-all">{item.cmd}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Génère automatiquement <code className="font-mono">Dockerfile</code>,{' '}
                  <code className="font-mono">docker-bake.hcl</code> et{' '}
                  <code className="font-mono">.github/workflows/docker-multiarch.yml</code>.
                </span>
                <button
                  type="submit"
                  disabled={buildingImage || !selectedRepoId}
                  className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                >
                  <Hammer className={`w-3.5 h-3.5 ${buildingImage ? 'animate-spin' : ''}`} />
                  {buildingImage ? 'Compilation en cours...' : "Compiler l'image (Buildx)"}
                </button>
              </div>
            </form>

            {lastBuildResult && (
              <div className="p-4 rounded-xl border border-emerald-300 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-emerald-900 dark:text-emerald-200">
                  <span>
                    Image prête : {lastBuildResult.image.repository}:{lastBuildResult.image.tag} (
                    {lastBuildResult.mode})
                  </span>
                  <span className="font-mono font-normal">
                    Fichiers : {lastBuildResult.generatedFiles.join(' · ')}
                  </span>
                </div>
                <pre className="p-3 rounded-lg bg-white dark:bg-[#0C121D] border border-emerald-200 dark:border-emerald-900/40 text-[11px] font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-44">
                  {lastBuildResult.buildLog}
                </pre>
              </div>
            )}

            {dockerBakeHcl && !lastBuildResult && (
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F]">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Manifeste Buildx actif (<code className="font-mono">docker-bake.hcl</code>)
                </div>
                <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-400 overflow-x-auto">
                  {dockerBakeHcl}
                </pre>
              </div>
            )}
          </section>

          {/* Images Registry Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Box className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Images Docker enregistrées ({images.length})
                </h3>
              </div>
            </div>
            {images.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Aucune image Buildx enregistrée. Compilez une image ci-dessus pour l&apos;utiliser dans vos conteneurs.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800/90 text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4 font-medium">Image &amp; Tag</th>
                      <th className="py-2.5 px-4 font-medium">Architectures</th>
                      <th className="py-2.5 px-4 font-medium">Taille</th>
                      <th className="py-2.5 px-4 font-medium">Source</th>
                      <th className="py-2.5 px-4 font-medium">Digest</th>
                      <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono">
                    {images.map((img) => (
                      <tr key={img.id}>
                        <td className="py-3 px-4 font-semibold text-slate-900 dark:text-slate-100">
                          {img.repository}:{img.tag}
                        </td>
                        <td className="py-3 px-4 text-cyan-600 dark:text-cyan-400">
                          {img.platforms.join(' · ')}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300 tabular-nums">
                          {img.sizeLabel}
                        </td>
                        <td className="py-3 px-4 text-slate-500 dark:text-slate-400">
                          {img.source === 'docker-engine' ? 'Docker Engine' : 'Buildx Manifest'}
                        </td>
                        <td className="py-3 px-4 text-slate-500 dark:text-slate-400">
                          {img.digest}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap font-sans">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingContainer(null);
                                setPrefillImage(`${img.repository}:${img.tag}`);
                                setModalOpen(true);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              Déployer conteneur
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveImage(img)}
                              aria-label="Supprimer image"
                              className="p-1.5 rounded-md text-slate-400 hover:text-red-500 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : (
        /* Compose Editor */
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Éditeur Docker Compose ({composeFileName})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Modifiez directement l&apos;architecture multi-services de votre espace de travail et appliquez la topologie.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedRepoId}
                onChange={(e) => setSelectedRepoId(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              >
                {repos.map((r) => (
                  <option key={r.repo.id} value={r.repo.id}>
                    {r.repo.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={loadingCompose || !selectedRepoId}
                onClick={() => loadWorkspaceFiles(selectedRepoId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingCompose ? 'animate-spin' : ''}`} />
                Recharger
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Injecter un service complémentaire :
            </span>
            {COMPOSE_SNIPPETS.map((snip) => (
              <button
                key={snip.key}
                type="button"
                onClick={() => handleInsertComposeSnippet(snip.serviceName, snip.block)}
                className="px-2.5 py-1 text-xs font-mono font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {snip.label}
              </button>
            ))}
          </div>

          <textarea
            rows={18}
            value={composeYaml}
            onChange={(e) => setComposeYaml(e.target.value)}
            spellCheck={false}
            className="w-full p-4 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono leading-relaxed"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              L&apos;enregistrement met à jour le graphe réseau et exécute <code className="font-mono">docker compose up -d</code> si Docker est actif.
            </span>
            <button
              type="button"
              disabled={savingCompose || !selectedRepoId}
              onClick={handleSaveCompose}
              className="inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {savingCompose ? 'Application...' : 'Enregistrer & Appliquer Compose'}
            </button>
          </div>
        </section>
      )}

      <DockerContainerModal
        open={modalOpen}
        repos={repos}
        defaultRepoId={selectedRepoId}
        availableImages={images}
        availableNetworks={networkNames}
        initialContainer={editingContainer}
        prefillImage={prefillImage}
        onClose={() => {
          setModalOpen(false);
          setEditingContainer(null);
          setPrefillImage(undefined);
        }}
        onSave={handleSaveContainer}
      />
    </div>
  );
}
