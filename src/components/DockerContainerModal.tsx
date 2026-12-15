import { useEffect, useState } from 'react';
import { Container, Plus, Trash2, X } from 'lucide-react';
import type {
  ContainerEnvVar,
  ContainerUpsertInput,
  DockerContainerInfo,
  DockerImageInfo,
  RepoStatusDetail,
} from '../types';

interface DockerContainerModalProps {
  open: boolean;
  repos: RepoStatusDetail[];
  defaultRepoId: string;
  availableImages: DockerImageInfo[];
  availableNetworks: string[];
  initialContainer: DockerContainerInfo | null;
  prefillImage?: string;
  onClose: () => void;
  onSave: (payload: ContainerUpsertInput) => Promise<void>;
}

interface PortRow {
  publicPort: string;
  privatePort: string;
  type: 'tcp' | 'udp';
}

export function DockerContainerModal({
  open,
  repos,
  defaultRepoId,
  availableImages,
  availableNetworks,
  initialContainer,
  prefillImage,
  onClose,
  onSave,
}: DockerContainerModalProps) {
  const [repoId, setRepoId] = useState(defaultRepoId || repos[0]?.repo.id || '');
  const [serviceName, setServiceName] = useState('api');
  const [containerName, setContainerName] = useState('');
  const [image, setImage] = useState('node:22-alpine');
  const [restartPolicy, setRestartPolicy] =
    useState<ContainerUpsertInput['restartPolicy']>('unless-stopped');
  const [cpuLimit, setCpuLimit] = useState('1.0');
  const [memoryLimitMb, setMemoryLimitMb] = useState<number>(512);
  const [command, setCommand] = useState('');
  const [healthcheckCmd, setHealthcheckCmd] = useState('');
  const [ports, setPorts] = useState<PortRow[]>([{ publicPort: '3000', privatePort: '3000', type: 'tcp' }]);
  const [envVars, setEnvVars] = useState<ContainerEnvVar[]>([
    { key: 'NODE_ENV', value: 'production' },
  ]);
  const [volumesText, setVolumesText] = useState('');
  const [selectedNets, setSelectedNets] = useState<string[]>(['frontend-net']);
  const [customNet, setCustomNet] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (initialContainer) {
      const matchedRepo = repos.find((r) => r.repo.name === initialContainer.repoName);
      setRepoId(matchedRepo?.repo.id || defaultRepoId || repos[0]?.repo.id || '');
      const inferredSvc =
        initialContainer.serviceName ||
        initialContainer.name.replace(/^.*?-/, '').replace(/[^a-zA-Z0-9_-]/g, '') ||
        'service';
      setServiceName(inferredSvc);
      setContainerName(initialContainer.name);
      setImage(initialContainer.image);
      setRestartPolicy(
        (initialContainer.restartPolicy as ContainerUpsertInput['restartPolicy']) || 'unless-stopped'
      );
      setCpuLimit(initialContainer.cpuLimit || '1.0');
      setMemoryLimitMb(initialContainer.memoryLimitMb || 512);
      setCommand(initialContainer.command || '');
      setHealthcheckCmd(initialContainer.healthcheckCmd || '');
      setPorts(
        initialContainer.ports.length > 0
          ? initialContainer.ports.map((p) => ({
              publicPort: p.publicPort ? String(p.publicPort) : '',
              privatePort: String(p.privatePort),
              type: p.type === 'udp' ? 'udp' : 'tcp',
            }))
          : []
      );
      setEnvVars(
        initialContainer.envVars.length > 0 ? initialContainer.envVars : []
      );
      setVolumesText(initialContainer.volumes.join('\n'));
      setSelectedNets(
        initialContainer.networks.length > 0
          ? initialContainer.networks.map((n) => n.name)
          : ['frontend-net']
      );
    } else {
      const targetRepo = defaultRepoId || repos[0]?.repo.id || '';
      setRepoId(targetRepo);
      setServiceName('backend-api');
      setContainerName(targetRepo ? `${targetRepo}-backend-api` : '');
      setImage(
        prefillImage
          ? prefillImage
          : availableImages[0]?.repository
          ? `${availableImages[0].repository}:${availableImages[0].tag}`
          : 'node:22-alpine'
      );
      setRestartPolicy('unless-stopped');
      setCpuLimit('1.0');
      setMemoryLimitMb(512);
      setCommand('');
      setHealthcheckCmd('');
      setPorts([{ publicPort: '8080', privatePort: '8080', type: 'tcp' }]);
      setEnvVars([{ key: 'NODE_ENV', value: 'production' }]);
      setVolumesText('');
      setSelectedNets(
        availableNetworks.includes('frontend-net')
          ? ['frontend-net']
          : availableNetworks[0]
          ? [availableNetworks[0]]
          : ['frontend-net']
      );
    }
  }, [open, initialContainer, prefillImage, repos, defaultRepoId, availableImages, availableNetworks]);

  if (!open) return null;

  const toggleNet = (netName: string) => {
    setSelectedNets((prev) =>
      prev.includes(netName) ? prev.filter((n) => n !== netName) : [...prev, netName]
    );
  };

  const addCustomNet = () => {
    const clean = customNet.trim();
    if (!clean) return;
    if (!selectedNets.includes(clean)) {
      setSelectedNets((prev) => [...prev, clean]);
    }
    setCustomNet('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoId) {
      setError('Sélectionnez un espace de travail (dépôt) cible.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const parsedPorts = ports
        .filter((p) => p.privatePort.trim() !== '')
        .map((p) => ({
          publicPort: p.publicPort.trim() ? Number(p.publicPort) : undefined,
          privatePort: Number(p.privatePort),
          type: p.type,
        }))
        .filter((p) => Number.isFinite(p.privatePort) && p.privatePort > 0);

      const parsedEnv = envVars.filter((ev) => ev.key.trim() !== '');
      const parsedVolumes = volumesText
        .split('\n')
        .map((v) => v.trim())
        .filter(Boolean);

      await onSave({
        repoId,
        serviceName: serviceName.trim(),
        containerName: containerName.trim() || undefined,
        image: image.trim(),
        ports: parsedPorts,
        envVars: parsedEnv,
        volumes: parsedVolumes,
        networks: selectedNets.length > 0 ? selectedNets : ['frontend-net'],
        restartPolicy,
        cpuLimit: cpuLimit.trim() || undefined,
        memoryLimitMb: Number(memoryLimitMb) || undefined,
        healthcheckCmd: healthcheckCmd.trim() || undefined,
        command: command.trim() || undefined,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde du conteneur.');
    } finally {
      setSaving(false);
    }
  };

  const networkChoices = Array.from(
    new Set(['frontend-net', 'backend-net', 'internal-net', ...availableNetworks, ...selectedNets])
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm">
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Container className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                {initialContainer
                  ? `Modifier le conteneur · ${initialContainer.name}`
                  : 'Créer un nouveau conteneur Docker'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Configurez l&apos;image, les ports, variables d&apos;environnement, volumes, quotas et réseaux Compose.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Espace de travail (Dépôt)
              </label>
              <select
                value={repoId}
                onChange={(e) => setRepoId(e.target.value)}
                required
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
              >
                {repos.length === 0 && <option value="">Aucun dépôt disponible</option>}
                {repos.map((r) => (
                  <option key={r.repo.id} value={r.repo.id}>
                    {r.repo.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Nom du service Compose
              </label>
              <input
                type="text"
                required
                value={serviceName}
                onChange={(e) => setServiceName(e.target.value)}
                placeholder="api-backend"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Nom du conteneur
              </label>
              <input
                type="text"
                value={containerName}
                onChange={(e) => setContainerName(e.target.value)}
                placeholder="wilaya-api-backend"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Image Docker (ex: node:22-alpine, postgres:17-alpine)
              </label>
              <input
                type="text"
                required
                value={image}
                onChange={(e) => setImage(e.target.value)}
                list="docker-studio-images-list"
                placeholder="wilaya/api:v1.0"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
              <datalist id="docker-studio-images-list">
                {availableImages.map((img) => (
                  <option key={img.id} value={`${img.repository}:${img.tag}`} />
                ))}
                <option value="node:22-alpine" />
                <option value="python:3.13-slim" />
                <option value="golang:1.24-alpine" />
                <option value="eclipse-temurin:21-jre-alpine" />
                <option value="php:8.4-fpm-alpine" />
                <option value="postgres:17-alpine" />
                <option value="mariadb:11.4" />
                <option value="redis:7.4-alpine" />
                <option value="nginx:1.27-alpine" />
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Commande de démarrage (optionnelle)
              </label>
              <input
                type="text"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder='node dist/main.js'
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
            </div>
          </div>

          {/* Quotas & Restart */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Politique de redémarrage
              </label>
              <select
                value={restartPolicy}
                onChange={(e) =>
                  setRestartPolicy(e.target.value as ContainerUpsertInput['restartPolicy'])
                }
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              >
                <option value="unless-stopped">unless-stopped</option>
                <option value="always">always</option>
                <option value="on-failure">on-failure</option>
                <option value="no">no</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Limite CPU (vCPU)
              </label>
              <input
                type="text"
                value={cpuLimit}
                onChange={(e) => setCpuLimit(e.target.value)}
                placeholder="1.0"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Limite Mémoire (Mo)
              </label>
              <input
                type="number"
                min={64}
                step={64}
                value={memoryLimitMb}
                onChange={(e) => setMemoryLimitMb(Number(e.target.value))}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono tabular-nums"
              />
            </div>
          </div>

          {/* Ports */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Mappage des ports (Hôte → Conteneur)
              </label>
              <button
                type="button"
                onClick={() =>
                  setPorts((prev) => [...prev, { publicPort: '', privatePort: '8080', type: 'tcp' }])
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-600 dark:text-cyan-400 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Ajouter un port
              </button>
            </div>
            {ports.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Aucun port exposé vers l&apos;hôte (service purement interne).
              </p>
            ) : (
              <div className="space-y-2">
                {ports.map((row, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="number"
                      placeholder="Port hôte (ex: 8080)"
                      value={row.publicPort}
                      onChange={(e) =>
                        setPorts((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, publicPort: e.target.value } : r))
                        )
                      }
                      className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono tabular-nums"
                    />
                    <span className="text-xs text-slate-400">→</span>
                    <input
                      type="number"
                      required
                      placeholder="Port conteneur"
                      value={row.privatePort}
                      onChange={(e) =>
                        setPorts((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, privatePort: e.target.value } : r))
                        )
                      }
                      className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono tabular-nums"
                    />
                    <select
                      value={row.type}
                      onChange={(e) =>
                        setPorts((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, type: e.target.value as 'tcp' | 'udp' } : r
                          )
                        )
                      }
                      className="w-20 px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                    >
                      <option value="tcp">tcp</option>
                      <option value="udp">udp</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setPorts((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label="Retirer port"
                      className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Environment variables */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Variables d&apos;environnement runtime
              </label>
              <button
                type="button"
                onClick={() => setEnvVars((prev) => [...prev, { key: '', value: '' }])}
                className="inline-flex items-center gap-1 text-xs font-semibold text-cyan-600 dark:text-cyan-400 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Ajouter variable
              </button>
            </div>
            <div className="space-y-2">
              {envVars.map((ev, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="CLE_ENV"
                    value={ev.key}
                    onChange={(e) =>
                      setEnvVars((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, key: e.target.value.toUpperCase() } : item
                        )
                      )
                    }
                    className="w-2/5 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                  />
                  <input
                    type="text"
                    placeholder="Valeur"
                    value={ev.value}
                    onChange={(e) =>
                      setEnvVars((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                      )
                    }
                    className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setEnvVars((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Retirer variable"
                    className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Volumes & Healthcheck */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Volumes montés (1 par ligne)
              </label>
              <textarea
                rows={3}
                value={volumesText}
                onChange={(e) => setVolumesText(e.target.value)}
                placeholder={'./data:/app/data\napp_logs:/var/log/app'}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                Healthcheck Compose (optionnel)
              </label>
              <input
                type="text"
                value={healthcheckCmd}
                onChange={(e) => setHealthcheckCmd(e.target.value)}
                placeholder='["CMD", "wget", "-qO-", "http://localhost:8080/health"]'
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
              <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                Vérifié toutes les 15s (timeout 5s, 3 essais) par l&apos;orchestrateur.
              </p>
            </div>
          </div>

          {/* Networks */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Réseaux Docker attachés
            </label>
            <div className="flex flex-wrap gap-3 text-xs">
              {networkChoices.map((net) => (
                <label key={net} className="inline-flex items-center gap-1.5 cursor-pointer font-mono">
                  <input
                    type="checkbox"
                    checked={selectedNets.includes(net)}
                    onChange={() => toggleNet(net)}
                    className="rounded border-slate-300 dark:border-slate-600 text-cyan-600"
                  />
                  <span>{net}</span>
                </label>
              ))}
            </div>
            <div className="flex items-center gap-2 pt-1 max-w-xs">
              <input
                type="text"
                value={customNet}
                onChange={(e) => setCustomNet(e.target.value)}
                placeholder="Autre réseau bridge..."
                className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
              <button
                type="button"
                onClick={addCustomNet}
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                Ajouter
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={saving || !repoId}
              className="px-5 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
            >
              {saving
                ? 'Application...'
                : initialContainer
                ? 'Mettre à jour le conteneur'
                : 'Créer et démarrer le conteneur'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
