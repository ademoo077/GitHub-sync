import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  FilePlus2,
  FolderGit2,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sprout,
  Terminal,
  Trash2,
} from 'lucide-react';
import { api } from '../api';
import type {
  DbConsoleEngine,
  DbConsoleResult,
  MigrationAction,
  MigrationFramework,
  RepoStatusDetail,
  WorkspaceDbOverview,
} from '../types';

interface DatabaseStudioViewProps {
  repos: RepoStatusDetail[];
  activeRepoId: string;
  onRefreshRepos: () => Promise<void>;
  onNotify: (msg: string, isError?: boolean) => void;
}

const FRAMEWORKS: ReadonlyArray<{
  id: MigrationFramework;
  label: string;
  stackHint: string;
}> = [
  { id: 'prisma', label: 'Prisma 6', stackHint: 'NestJS 11 / Node 22' },
  { id: 'typeorm', label: 'TypeORM', stackHint: 'NestJS 11 / TypeScript 5.8' },
  { id: 'alembic', label: 'Alembic', stackHint: 'FastAPI 0.115 / Python 3.13' },
  { id: 'artisan', label: 'Artisan', stackHint: 'Laravel 12 / PHP 8.4' },
  { id: 'flyway', label: 'Flyway', stackHint: 'Spring Boot 3.4 / Java 21' },
];

export function DatabaseStudioView({
  repos,
  activeRepoId,
  onRefreshRepos,
  onNotify,
}: DatabaseStudioViewProps) {
  const [repoId, setRepoId] = useState(activeRepoId || repos[0]?.repo.id || '');
  const [framework, setFramework] = useState<MigrationFramework>('prisma');
  const [overview, setOverview] = useState<WorkspaceDbOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<MigrationAction | null>(null);
  const [lastMigOutput, setLastMigOutput] = useState<string | null>(null);

  // SQL / Redis Console state
  const [consoleEngine, setConsoleEngine] = useState<DbConsoleEngine>('postgres');
  const [dbHost, setDbHost] = useState('127.0.0.1');
  const [dbPort, setDbPort] = useState(5432);
  const [dbName, setDbName] = useState('app_db');
  const [dbUser, setDbUser] = useState('postgres');
  const [dbPassword, setDbPassword] = useState('');
  const [queryText, setQueryText] = useState('SELECT * FROM service_audit LIMIT 25;');
  const [runningQuery, setRunningQuery] = useState(false);
  const [consoleResult, setConsoleResult] = useState<DbConsoleResult | null>(null);

  // Seeds state
  const [seedFileName, setSeedFileName] = useState('01_demo_services.sql');
  const [seedContent, setSeedContent] = useState(
    "CREATE TABLE IF NOT EXISTS service_audit (id SERIAL, service TEXT, status TEXT);\nINSERT INTO service_audit (id, service, status) VALUES (10, 'api-urbanisme', 'active');\n"
  );
  const [savingSeed, setSavingSeed] = useState(false);
  const [runningSeedName, setRunningSeedName] = useState<string | null>(null);

  useEffect(() => {
    if (!repoId && (activeRepoId || repos[0]?.repo.id)) {
      setRepoId(activeRepoId || repos[0].repo.id);
    }
  }, [activeRepoId, repos, repoId]);

  const loadOverview = useCallback(
    async (targetRepo: string, fw?: MigrationFramework) => {
      if (!targetRepo) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const res = await api.getDbStudioOverview(targetRepo, fw);
        setOverview(res);
        if (!fw) {
          setFramework(res.recommendedFramework);
        }
        if (res.seedFiles.length > 0 && !res.seedFiles.some((s) => s.fileName === seedFileName)) {
          setSeedFileName(res.seedFiles[0].fileName);
          setSeedContent(res.seedFiles[0].preview);
        }
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Erreur chargement studio DB', true);
      } finally {
        setLoading(false);
      }
    },
    [onNotify, seedFileName]
  );

  useEffect(() => {
    if (repoId) {
      void loadOverview(repoId, framework);
    }
  }, [repoId, framework, loadOverview]);

  const handleMigration = async (action: MigrationAction) => {
    if (!repoId) return;
    setBusyAction(action);
    try {
      const res = await api.runDbMigration(repoId, framework, action);
      setOverview(res.overview);
      setLastMigOutput(res.record.output);
      await onRefreshRepos();
      onNotify(`Action ${framework.toUpperCase()} (${action}) exécutée.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Migration échouée', true);
    } finally {
      setBusyAction(null);
    }
  };

  const handleEngineSwitch = (eng: DbConsoleEngine) => {
    setConsoleEngine(eng);
    if (eng === 'postgres') {
      setDbPort(5432);
      setDbName('app_db');
      setDbUser('postgres');
      setQueryText('SELECT * FROM service_audit LIMIT 25;');
    } else if (eng === 'mysql') {
      setDbPort(3306);
      setDbName('app_db');
      setDbUser('root');
      setQueryText('SHOW TABLES;');
    } else {
      setDbPort(6379);
      setDbName('0');
      setDbUser('');
      setQueryText('KEYS *');
    }
  };

  const handleRunQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningQuery(true);
    try {
      const res = await api.runDbConsoleQuery({
        engine: consoleEngine,
        host: dbHost,
        port: Number(dbPort),
        database: dbName,
        username: dbUser,
        password: dbPassword || undefined,
        query: queryText,
      });
      setConsoleResult(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur exécution requête', true);
    } finally {
      setRunningQuery(false);
    }
  };

  const handleSaveSeed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoId || !seedFileName.trim()) return;
    setSavingSeed(true);
    try {
      const res = await api.saveDbSeed(repoId, seedFileName.trim(), seedContent);
      setOverview((prev) => (prev ? { ...prev, seedFiles: res.seedFiles } : prev));
      await onRefreshRepos();
      onNotify(`Script seed ${seedFileName.trim()} enregistré.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Sauvegarde seed impossible', true);
    } finally {
      setSavingSeed(false);
    }
  };

  const handleRunSeed = async (fileName: string) => {
    if (!repoId) return;
    setRunningSeedName(fileName);
    try {
      const res = await api.runDbSeed(repoId, fileName, {
        engine: consoleEngine === 'redis' ? 'postgres' : consoleEngine,
        host: dbHost,
        port: Number(dbPort),
        database: dbName,
        username: dbUser,
        password: dbPassword || undefined,
      });
      setConsoleResult(res);
      onNotify(`Seed ${fileName} exécuté (${res.durationMs} ms).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Exécution seed échouée', true);
    } finally {
      setRunningSeedName(null);
    }
  };

  const handleDeleteSeed = async (fileName: string) => {
    if (!repoId) return;
    try {
      const res = await api.deleteDbSeed(repoId, fileName);
      setOverview((prev) => (prev ? { ...prev, seedFiles: res.seedFiles } : prev));
      onNotify(`Seed ${fileName} supprimé.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
    }
  };

  if (repos.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-10 text-center space-y-2">
        <FolderGit2 className="w-8 h-8 text-cyan-600 dark:text-cyan-400 mx-auto" />
        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Aucun dépôt disponible pour les migrations et seeds
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Déployez une plateforme ou connectez un dépôt pour gérer ses migrations et sa console SQL/Redis.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Workspace Selector */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Bases de données, Migrations 1-Clic &amp; Console SQL / Redis
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Pilotez vos schémas Prisma, TypeORM, Alembic, Artisan et Flyway, gérez les seeds de test et interrogez vos bases.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={repoId}
              onChange={(e) => setRepoId(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-medium"
            >
              {repos.map((r) => (
                <option key={r.repo.id} value={r.repo.id}>
                  Espace : {r.repo.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => loadOverview(repoId, framework)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Actualiser
            </button>
          </div>
        </div>
      </section>

      {/* 1. Migrations Engine */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              1. Orchestrateur de Migrations en 1 Clic
            </h3>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FRAMEWORKS.map((fw) => {
              const active = framework === fw.id;
              const detected = overview?.detectedFrameworks.includes(fw.id);
              return (
                <button
                  key={fw.id}
                  type="button"
                  onClick={() => setFramework(fw.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-cyan-600 text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-[#06090F] text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  {fw.label}
                  {detected ? ' · détecté' : ''}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {FRAMEWORKS.find((f) => f.id === framework)?.label}
            </span>{' '}
            · {FRAMEWORKS.find((f) => f.id === framework)?.stackHint} ·{' '}
            <span className="font-mono tabular-nums">
              {overview?.migrationFiles.length ?? 0} fichier(s) de migration
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => handleMigration('init')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              Initialiser squelette
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => handleMigration('status')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              Statut
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => handleMigration('rollback')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-amber-300 dark:border-amber-800/70 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Rollback
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => handleMigration('seed')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-500/40 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50 cursor-pointer"
            >
              <Sprout className="w-3.5 h-3.5" />
              Lancer Seeds
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => handleMigration('migrate')}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {busyAction === 'migrate' ? 'Exécution...' : 'Appliquer Migrations'}
            </button>
          </div>
        </div>

        {lastMigOutput && (
          <pre className="p-3.5 rounded-xl border border-emerald-300 dark:border-emerald-900/60 bg-slate-50 dark:bg-[#06090F] text-xs font-mono text-slate-800 dark:text-slate-200 overflow-x-auto max-h-48">
            {lastMigOutput}
          </pre>
        )}

        {overview && overview.migrationFiles.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-4 font-medium">Migration</th>
                  <th className="py-2 px-4 font-medium">Chemin</th>
                  <th className="py-2 px-4 font-medium">Taille</th>
                  <th className="py-2 pl-4 text-right font-medium">État</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono">
                {overview.migrationFiles.map((m) => (
                  <tr key={m.relativePath}>
                    <td className="py-2.5 pr-4 font-semibold text-slate-900 dark:text-slate-100">
                      {m.name}
                    </td>
                    <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400">
                      {m.relativePath}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 tabular-nums">
                      {m.sizeBytes} o
                    </td>
                    <td className="py-2.5 pl-4 text-right">
                      {m.applied ? (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Appliquée
                        </span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400 font-semibold">
                          En attente
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 2. Fast SQL / Redis Console */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                2. Console SQL &amp; Redis rapide
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Connectée automatiquement aux services détectés dans Compose ou au moteur sandbox du workspace.
              </p>
            </div>
          </div>
          <div className="inline-flex p-1 rounded-lg bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800">
            {(['postgres', 'mysql', 'redis'] as const).map((eng) => (
              <button
                key={eng}
                type="button"
                onClick={() => handleEngineSwitch(eng)}
                className={`px-3 py-1 text-xs font-semibold rounded-md uppercase cursor-pointer ${
                  consoleEngine === eng
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {eng}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleRunQuery} className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            <input
              type="text"
              value={dbHost}
              onChange={(e) => setDbHost(e.target.value)}
              placeholder="Hôte (127.0.0.1)"
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
            />
            <input
              type="number"
              value={dbPort}
              onChange={(e) => setDbPort(Number(e.target.value))}
              placeholder="Port"
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono tabular-nums"
            />
            <input
              type="text"
              value={dbName}
              onChange={(e) => setDbName(e.target.value)}
              placeholder={consoleEngine === 'redis' ? 'DB Index (0)' : 'Base de données'}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
            />
            <input
              type="text"
              value={dbUser}
              onChange={(e) => setDbUser(e.target.value)}
              placeholder="Utilisateur"
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
            />
            <input
              type="password"
              value={dbPassword}
              onChange={(e) => setDbPassword(e.target.value)}
              placeholder="Mot de passe (opt.)"
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
            />
          </div>

          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
            {consoleEngine === 'redis' ? (
              <>
                {['PING', 'KEYS *', 'GET cache:wilaya:version', 'SET api:ready true', 'INFO'].map(
                  (preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setQueryText(preset)}
                      className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {preset}
                    </button>
                  )
                )}
              </>
            ) : (
              <>
                {[
                  'SHOW TABLES;',
                  'SELECT * FROM service_audit LIMIT 25;',
                  'SELECT COUNT(*) FROM service_audit;',
                  "INSERT INTO service_audit (id, service, status) VALUES (3, 'api-paiement', 'active');",
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setQueryText(preset)}
                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {preset}
                  </button>
                ))}
              </>
            )}
          </div>

          <textarea
            rows={4}
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            spellCheck={false}
            placeholder={
              consoleEngine === 'redis'
                ? 'Saisissez une commande Redis (ex: KEYS *, GET session:health)...'
                : 'Saisissez vos requêtes SQL (SELECT, INSERT, CREATE TABLE, SHOW TABLES)...'
            }
            className="w-full p-3.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono leading-relaxed"
          />

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {consoleResult
                ? `Dernière exécution : ${consoleResult.mode === 'live-db' ? 'Serveur DB Live' : 'Sandbox SQL/Redis'} · ${consoleResult.durationMs} ms`
                : 'Prêt pour exécution SQL / Redis'}
            </span>
            <button
              type="submit"
              disabled={runningQuery}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {runningQuery ? 'Exécution...' : 'Exécuter la requête'}
            </button>
          </div>
        </form>

        {consoleResult && (
          <div className="space-y-3 pt-2">
            {consoleResult.columns && consoleResult.rows && consoleResult.rows.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left border-collapse text-xs font-mono">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-500 dark:text-slate-400">
                      {consoleResult.columns.map((col) => (
                        <th key={col} className="py-2 px-3 font-semibold">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {consoleResult.rows.map((row, idx) => (
                      <tr key={idx}>
                        {consoleResult.columns!.map((col) => (
                          <td key={col} className="py-2 px-3 text-slate-800 dark:text-slate-200">
                            {row[col] === null || row[col] === undefined ? 'NULL' : String(row[col])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <pre className="p-3 rounded-lg bg-slate-50 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto max-h-48">
              {consoleResult.rawOutput}
            </pre>
          </div>
        )}
      </section>

      {/* 3. Test Seeds Management */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sprout className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                3. Gestion des Seeds de Test ({overview?.seedFiles.length ?? 0})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Créez, modifiez et injectez des jeux de données de test dans <code className="font-mono">database/seeds/</code>.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 space-y-2">
            {(!overview || overview.seedFiles.length === 0) ? (
              <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
                Aucun script seed dans ce dépôt. Utilisez le formulaire à droite pour en créer un.
              </div>
            ) : (
              overview.seedFiles.map((s) => (
                <div
                  key={s.fileName}
                  className={`p-3 rounded-xl border transition-colors ${
                    seedFileName === s.fileName
                      ? 'border-cyan-500/60 bg-cyan-50/60 dark:bg-cyan-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-[#06090F]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSeedFileName(s.fileName);
                        setSeedContent(s.preview);
                      }}
                      className="text-left font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 truncate cursor-pointer"
                    >
                      {s.fileName}
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={runningSeedName === s.fileName}
                        onClick={() => handleRunSeed(s.fileName)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 cursor-pointer"
                      >
                        <Play className="w-3 h-3" />
                        {runningSeedName === s.fileName ? '...' : 'Exécuter'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSeed(s.fileName)}
                        aria-label="Supprimer seed"
                        className="p-1 text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {s.sizeBytes} o · MàJ {new Date(s.updatedAt).toLocaleString('fr-FR')}
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleSaveSeed} className="lg:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                required
                value={seedFileName}
                onChange={(e) => setSeedFileName(e.target.value)}
                placeholder="02_users_seed.sql"
                className="flex-1 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono"
              />
              <button
                type="submit"
                disabled={savingSeed}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSeed ? 'Enregistrement...' : 'Enregistrer Seed'}
              </button>
            </div>
            <textarea
              rows={7}
              value={seedContent}
              onChange={(e) => setSeedContent(e.target.value)}
              spellCheck={false}
              className="w-full p-3.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] font-mono leading-relaxed"
            />
          </form>
        </div>
      </section>
    </div>
  );
}
