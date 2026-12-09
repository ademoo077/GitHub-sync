import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Database,
  Download,
  HardDrive,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type {
  BackupsOverview,
  BackupScheduleFreq,
  BackupTarget,
  BackupTargetType,
  RepoStatusDetail,
} from '../types';

interface BackupsViewProps {
  repos: RepoStatusDetail[];
  onRefreshRepos: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} Mo`;
}

export function BackupsView({ repos, onRefreshRepos, onNotify }: BackupsViewProps) {
  const [overview, setOverview] = useState<BackupsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningTargetId, setRunningTargetId] = useState<string | null>(null);
  const [restoringRecordId, setRestoringRecordId] = useState<string | null>(null);
  const [confirmRestoreId, setConfirmRestoreId] = useState<string | null>(null);

  // Add target form
  const [showAddForm, setShowAddForm] = useState(false);
  const [tName, setTName] = useState('');
  const [tType, setTType] = useState<BackupTargetType>('postgres');
  const [tRepoId, setTRepoId] = useState(repos[0]?.repo.id || '');
  const [tHost, setTHost] = useState('127.0.0.1');
  const [tPort, setTPort] = useState('5432');
  const [tDatabase, setTDatabase] = useState('app_prod');
  const [tUsername, setTUsername] = useState('postgres');
  const [tPassword, setTPassword] = useState('');
  const [tVolume, setTVolume] = useState(repos[0]?.repo.workspaceFolder || 'sandbox-platforme');
  const [tSchedule, setTSchedule] = useState<BackupScheduleFreq>('daily');
  const [tPreDeploy, setTPreDeploy] = useState(true);
  const [tRetention, setTRetention] = useState(5);
  const [adding, setAdding] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const data = await api.getBackupsOverview();
      setOverview(data);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur chargement sauvegardes', true);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleRunBackup = async (target: BackupTarget) => {
    setRunningTargetId(target.id);
    try {
      const { record } = await api.runBackupNow(target.id);
      await loadData();
      onNotify(`Sauvegarde réussie : ${record.fileName} (${formatBytes(record.sizeBytes)}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sauvegarde échouée', true);
      await loadData();
    } finally {
      setRunningTargetId(null);
    }
  };

  const handleUpdateTarget = async (
    id: string,
    patch: Partial<Pick<BackupTarget, 'schedule' | 'preDeployBackup' | 'retentionCount' | 'enabled'>>
  ) => {
    try {
      await api.updateBackupTarget(id, patch);
      await loadData();
      onNotify('Planification de sauvegarde mise à jour.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Mise à jour impossible', true);
    }
  };

  const handleDeleteTarget = async (id: string) => {
    try {
      await api.removeBackupTarget(id);
      await loadData();
      onNotify('Cible de sauvegarde supprimée.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
    }
  };

  const handleAddTarget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tName.trim()) return;
    setAdding(true);
    try {
      await api.addBackupTarget({
        name: tName.trim(),
        type: tType,
        repoId: tRepoId || null,
        host: tHost,
        port: Number(tPort),
        database: tDatabase,
        username: tUsername,
        password: tPassword || undefined,
        volumePathOrName: tVolume,
        schedule: tSchedule,
        preDeployBackup: tPreDeploy,
        retentionCount: tRetention,
      });
      setTName('');
      setTPassword('');
      setShowAddForm(false);
      await loadData();
      onNotify('Nouvelle cible de sauvegarde ajoutée.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Ajout cible impossible', true);
    } finally {
      setAdding(false);
    }
  };

  const handleRestore = async (recordId: string) => {
    setRestoringRecordId(recordId);
    setConfirmRestoreId(null);
    try {
      const res = await api.restoreBackup(recordId);
      await loadData();
      await onRefreshRepos();
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Restauration échouée', true);
    } finally {
      setRestoringRecordId(null);
    }
  };

  const handleDownload = async (recordId: string, fileName: string) => {
    try {
      await api.downloadBackupArchive(recordId, fileName);
      onNotify(`Téléchargement de ${fileName} lancé.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Téléchargement refusé', true);
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    try {
      await api.deleteBackupRecord(recordId);
      await loadData();
      onNotify('Archive supprimée.');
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

  const successCount = overview.records.filter((r) => r.status === 'success').length;
  const preDeployCount = overview.targets.filter((t) => t.preDeployBackup).length;

  return (
    <div className="space-y-6">
      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Cibles configurées</span>
            <Database className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {overview.targets.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {preDeployCount} liée(s) aux déploiements Git
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Archives vérifiées</span>
            <Archive className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {successCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Contrôle d’intégrité SHA-256 actif
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Volume archivé total</span>
            <HardDrive className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatBytes(overview.totalArchiveBytes)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Compression gzip (.tar.gz / .sql.gz)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Outils système disponibles</span>
            <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
          </div>
          <div className="mt-2 text-sm font-mono font-semibold text-slate-900 dark:text-slate-100">
            tar {overview.availableTools.tar ? 'OK' : '—'} · pg {overview.availableTools.pgDump ? 'OK' : '—'} · mysql{' '}
            {overview.availableTools.mysqlDump ? 'OK' : '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Repli automatique snapshot si DB distante
          </div>
        </div>
      </div>

      {/* Backup Targets & Schedules */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Planification des Dumps Bases de Données &amp; Volumes Docker
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Planifiez des sauvegardes automatiques ou activez l’instantané automatique avant chaque Pull/Sync Git.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadData}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Actualiser
            </button>
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Ajouter une cible
            </button>
          </div>
        </div>

        {showAddForm && (
          <form
            onSubmit={handleAddTarget}
            className="p-5 border-b border-slate-200 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#06090F] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
          >
            <input
              type="text"
              required
              value={tName}
              onChange={(e) => setTName(e.target.value)}
              placeholder="Nom (ex: PostgreSQL Portail)"
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            />
            <select
              value={tType}
              onChange={(e) => {
                const next = e.target.value as BackupTargetType;
                setTType(next);
                setTPort(next === 'postgres' ? '5432' : next === 'mysql' ? '3306' : '27017');
              }}
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            >
              <option value="postgres">PostgreSQL (pg_dump)</option>
              <option value="mysql">MySQL / MariaDB (mysqldump)</option>
              <option value="mongodb">MongoDB (mongodump)</option>
              <option value="volume">Volume Docker / Espace (.tar.gz)</option>
            </select>
            <select
              value={tRepoId}
              onChange={(e) => setTRepoId(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            >
              <option value="">Aucun dépôt lié</option>
              {repos.map((r) => (
                <option key={r.repo.id} value={r.repo.id}>
                  Dépôt : {r.repo.name}
                </option>
              ))}
            </select>
            <select
              value={tSchedule}
              onChange={(e) => setTSchedule(e.target.value as BackupScheduleFreq)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
            >
              <option value="manual">Manuel uniquement</option>
              <option value="hourly">Toutes les heures</option>
              <option value="every-6h">Toutes les 6 heures</option>
              <option value="daily">Quotidien (24h)</option>
              <option value="weekly">Hebdomadaire (7j)</option>
            </select>

            {tType === 'volume' ? (
              <input
                type="text"
                required
                value={tVolume}
                onChange={(e) => setTVolume(e.target.value)}
                placeholder="Nom du volume / workspace"
                className="sm:col-span-2 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
              />
            ) : (
              <>
                <input
                  type="text"
                  required
                  value={tHost}
                  onChange={(e) => setTHost(e.target.value)}
                  placeholder="Hôte (127.0.0.1)"
                  className="px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                />
                <input
                  type="number"
                  required
                  value={tPort}
                  onChange={(e) => setTPort(e.target.value)}
                  placeholder="Port"
                  className="px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                />
                <input
                  type="text"
                  required
                  value={tDatabase}
                  onChange={(e) => setTDatabase(e.target.value)}
                  placeholder="Nom de base"
                  className="px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={tUsername}
                    onChange={(e) => setTUsername(e.target.value)}
                    placeholder="Utilisateur"
                    className="w-1/2 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                  />
                  <input
                    type="password"
                    value={tPassword}
                    onChange={(e) => setTPassword(e.target.value)}
                    placeholder="Mot de passe"
                    className="w-1/2 px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                  />
                </div>
              </>
            )}

            <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={tPreDeploy}
                    onChange={(e) => setTPreDeploy(e.target.checked)}
                  />
                  Sauvegarde automatique avant déploiement Git
                </label>
                <label className="inline-flex items-center gap-2">
                  <span>Rétention :</span>
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={tRetention}
                    onChange={(e) => setTRetention(Number(e.target.value))}
                    className="w-14 px-2 py-1 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D]"
                  />
                </label>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={adding}
                  className="px-4 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                >
                  {adding ? 'Enregistrement...' : 'Enregistrer la cible'}
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/90 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Cible</th>
                <th className="py-2.5 px-4 font-medium">Type</th>
                <th className="py-2.5 px-4 font-medium">Planification</th>
                <th className="py-2.5 px-4 font-medium">Pré-déploiement</th>
                <th className="py-2.5 px-4 font-medium">Rétention</th>
                <th className="py-2.5 px-4 font-medium">Dernière exécution</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {overview.targets.map((t) => {
                const isRunning = runningTargetId === t.id;
                return (
                  <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{t.name}</div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {t.type === 'volume'
                          ? `Volume: ${t.volumePathOrName}`
                          : `${t.host}:${t.port}/${t.database}`}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs uppercase text-cyan-700 dark:text-cyan-400">
                      {t.type}
                    </td>
                    <td className="py-3 px-4">
                      <select
                        value={t.schedule}
                        onChange={(e) =>
                          handleUpdateTarget(t.id, {
                            schedule: e.target.value as BackupScheduleFreq,
                            enabled: e.target.value !== 'manual',
                          })
                        }
                        className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                      >
                        <option value="manual">Manuel</option>
                        <option value="hourly">Toutes les heures</option>
                        <option value="every-6h">Toutes les 6h</option>
                        <option value="daily">Quotidien</option>
                        <option value="weekly">Hebdomadaire</option>
                      </select>
                    </td>
                    <td className="py-3 px-4">
                      <input
                        type="checkbox"
                        checked={t.preDeployBackup}
                        aria-label={`Sauvegarde pré-déploiement pour ${t.name}`}
                        onChange={(e) =>
                          handleUpdateTarget(t.id, { preDeployBackup: e.target.checked })
                        }
                        className="cursor-pointer"
                      />
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                      {t.retentionCount} archives
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {t.lastRunAt ? new Date(t.lastRunAt).toLocaleString('fr-FR') : 'Jamais'}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isRunning}
                          onClick={() => handleRunBackup(t)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
                        >
                          <Play className={`w-3 h-3 ${isRunning ? 'animate-spin' : ''}`} />
                          {isRunning ? 'En cours...' : 'Sauvegarder'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTarget(t.id)}
                          aria-label={`Supprimer ${t.name}`}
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
      </section>

      {/* Backup Archives & Fast Recovery */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Historique des Sauvegardes &amp; Restauration Rapide
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Chaque restauration vérifie d’abord l’empreinte SHA-256 et crée une sauvegarde de sûreté préalable.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {overview.records.length} entrée(s)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800/90 text-xs text-slate-500 dark:text-slate-400">
                <th className="py-2.5 px-4 font-medium">Archive</th>
                <th className="py-2.5 px-4 font-medium">Déclencheur</th>
                <th className="py-2.5 px-4 font-medium">Mode</th>
                <th className="py-2.5 px-4 font-medium">Taille</th>
                <th className="py-2.5 px-4 font-medium">SHA-256</th>
                <th className="py-2.5 px-4 font-medium">Date</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {overview.records.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    Aucune sauvegarde créée. Cliquez sur « Sauvegarder » sur une cible ci-dessus pour générer une première archive vérifiée.
                  </td>
                </tr>
              ) : (
                overview.records.map((rec) => {
                  const isRestoring = restoringRecordId === rec.id;
                  const isConfirming = confirmRestoreId === rec.id;
                  return (
                    <tr key={rec.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                          <CheckCircle2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              rec.status === 'success'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-red-500'
                            }`}
                          />
                          <span>{rec.targetName}</span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-xs">
                          {rec.fileName || rec.note}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-600 dark:text-slate-300">
                        {rec.trigger}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono text-slate-500 dark:text-slate-400">
                        {rec.mode}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {formatBytes(rec.sizeBytes)}
                      </td>
                      <td className="py-3 px-4 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {rec.sha256 ? `${rec.sha256.slice(0, 12)}…` : '—'}
                      </td>
                      <td className="py-3 px-4 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {new Date(rec.createdAt).toLocaleString('fr-FR')}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {rec.status === 'success' && (
                          <div className="inline-flex items-center gap-1.5">
                            {isConfirming ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isRestoring}
                                  onClick={() => handleRestore(rec.id)}
                                  className="px-2.5 py-1 text-xs font-semibold rounded-md bg-amber-600 hover:bg-amber-500 text-white cursor-pointer"
                                >
                                  Confirmer restauration
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRestoreId(null)}
                                  className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 cursor-pointer"
                                >
                                  Annuler
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={isRestoring}
                                  onClick={() => setConfirmRestoreId(rec.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
                                >
                                  <RotateCcw className={`w-3 h-3 ${isRestoring ? 'animate-spin' : ''}`} />
                                  Restaurer
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDownload(rec.id, rec.fileName)}
                                  aria-label={`Télécharger ${rec.fileName}`}
                                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeleteRecord(rec.id)}
                              aria-label="Supprimer archive"
                              className="p-1.5 text-slate-400 hover:text-red-500 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
