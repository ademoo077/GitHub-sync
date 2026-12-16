import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Container,
  Cpu,
  Database,
  FileDown,
  GitBranch,
  Lock,
  Play,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import { api } from '../api';
import type { RepoStatusDetail } from '../types';

export interface GuideNavigateTarget {
  tab: 'deploy' | 'docker' | 'sync' | 'logs';
  deploySubView?: 'catalog' | 'secops' | 'cicd' | 'bluegreen' | 'vault' | 'nodes' | 'guide';
  dockerSubView?: 'containers' | 'observability' | 'db' | 'backups';
  syncSubView?: 'operations' | 'files' | 'ideas';
  repoId?: string;
}

interface BackendGuideViewProps {
  repos: RepoStatusDetail[];
  activeRepoId: string;
  onNavigate: (target: GuideNavigateTarget) => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type CheckStatus = 'idle' | 'running' | 'ok' | 'warn' | 'error';

interface DiagnosticCheckItem {
  id: string;
  title: string;
  endpoint: string;
  status: CheckStatus;
  durationMs?: number;
  detail: string;
}

const INITIAL_CHECKS: DiagnosticCheckItem[] = [
  {
    id: 'health',
    title: '1. Serveur & API Santé',
    endpoint: 'GET /api/health',
    status: 'idle',
    detail: 'Vérifie que le backend Express répond sur le port configuré.',
  },
  {
    id: 'repos',
    title: '2. Dépôts & Espaces Git',
    endpoint: 'GET /api/repos',
    status: 'idle',
    detail: 'Contrôle l’accès aux dépôts déployés et à l’état Git.',
  },
  {
    id: 'docker',
    title: '3. Studio Docker, Réseaux & Images',
    endpoint: 'GET /api/docker/overview',
    status: 'idle',
    detail: 'Vérifie la détection des conteneurs, bridges et définitions Compose.',
  },
  {
    id: 'metrics',
    title: '4. Observabilité CPU/RAM & CLI Docker',
    endpoint: 'GET /api/observability/metrics',
    status: 'idle',
    detail: 'Contrôle la collecte des métriques temps réel et la disponibilité Docker CLI.',
  },
  {
    id: 'db',
    title: '5. Studio Migrations & Seeds',
    endpoint: 'GET /api/db-studio/:repoId',
    status: 'idle',
    detail: 'Inspecte les frameworks détectés (Prisma, TypeORM, Alembic, Artisan, Flyway).',
  },
  {
    id: 'console',
    title: '6. Console SQL / Redis (PING)',
    endpoint: 'POST /api/db-studio/console',
    status: 'idle',
    detail: 'Teste l’exécution rapide d’une commande Redis PING sans modification.',
  },
  {
    id: 'apitest',
    title: '7. Testeur HTTP & Garde réseau',
    endpoint: 'POST /api/observability/api-test',
    status: 'idle',
    detail: 'Exécute une requête HTTP réelle vers /api/health via le proxy backend.',
  },
];

interface ChecklistDefinition {
  id: string;
  label: string;
  hint: string;
}

const PRE_PROD_CHECKLIST: ReadonlyArray<ChecklistDefinition> = [
  {
    id: 'stack-deployed',
    label: 'Stack backend créée et configurée en staging',
    hint: 'Déployer → Déploiement 1-Clic (NestJS, FastAPI, Go, Spring Boot ou Laravel)',
  },
  {
    id: 'env-vault',
    label: 'Secrets placés dans le coffre .env et scan anti-fuite validé',
    hint: 'Déployer → Coffre .env & Anti-Fuite (aucun secret en clair dans Git)',
  },
  {
    id: 'compose-hardened',
    label: 'Conteneurs, limites CPU/RAM et docker-compose.yml vérifiés',
    hint: 'Docker → Studio Docker & Conteneurs (réseau isolé pour DB/Redis)',
  },
  {
    id: 'migrations-ok',
    label: 'Migrations et seeds de test exécutés sans erreur',
    hint: 'Docker → DB, Migrations & Console (Prisma, TypeORM, Alembic, Artisan ou Flyway)',
  },
  {
    id: 'logs-exec-ok',
    label: 'Logs temps réel (SSE) et diagnostic shell vérifiés',
    hint: 'Docker → Observabilité, Shell & API (ps, métriques CPU/RAM)',
  },
  {
    id: 'openapi-health',
    label: 'Endpoint /health testé (HTTP 200) via OpenAPI & Testeur API',
    hint: 'Docker → Observabilité → Inspecteur OpenAPI / Testeur HTTP',
  },
  {
    id: 'cicd-preview',
    label: 'Workflow .github/workflows/ci-cd.yml généré et Preview PR validée',
    hint: 'Déployer → CI/CD & Previews PR (lint, tests, Docker Buildx et déploiement pr-<N>)',
  },
  {
    id: 'backup-snapshot',
    label: 'Sauvegarde base de données / volume créée avant bascule',
    hint: 'Docker → Sauvegardes DB & Volumes',
  },
  {
    id: 'git-sync-clean',
    label: 'Modifications synchronisées avec GitHub (tag backup/pre-sync créé)',
    hint: 'Git Sync → Opérations Bidirectionnelles & Diff',
  },
];

const CHECKLIST_STORAGE_KEY = 'secops_backend_checklist_v1';

const WORKFLOW_CARDS: ReadonlyArray<{
  step: string;
  title: string;
  summary: string;
  actions: string[];
  ctaLabel: string;
  target: GuideNavigateTarget;
  icon: typeof Rocket;
}> = [
  {
    step: '01',
    title: 'Créer le projet, GitHub & Coffre .env',
    summary:
      'Générez un projet complet (NestJS 12, Laravel 13, Next.js 16.5, FastAPI, Go 1.27, Spring Boot 4.2), créez son dépôt GitHub automatiquement et sécurisez les secrets.',
    actions: [
      'Sélectionnez la stack dans Déploiement 1-Clic et cochez « Créer sur GitHub ».',
      'Activez l’installation automatique des dépendances (npm / composer si disponible).',
      'Vérifiez vos secrets dans le Coffre .env et lancez un scan anti-fuite pré-push.',
    ],
    ctaLabel: 'Ouvrir Catalogue 1-Clic',
    target: { tab: 'deploy', deploySubView: 'catalog' },
    icon: Rocket,
  },
  {
    step: '02',
    title: 'Conteneurs, Buildx Multi-Arch & Compose',
    summary:
      'Créez ou modifiez les conteneurs, ajustez les quotas CPU/RAM, buildez en amd64/arm64 et éditez docker-compose.yml.',
    actions: [
      'Ajoutez ou modifiez ports, variables env et réseaux depuis Conteneurs.',
      'Générez un Dockerfile multi-stage (Node 26 LTS, PHP 8.5, Python 3.15, Go 1.27) + docker-bake.hcl.',
      'Insérez PostgreSQL 18, Redis 8.2, RabbitMQ 4.2 ou Worker en 1 clic dans Compose.',
    ],
    ctaLabel: 'Ouvrir Studio Docker',
    target: { tab: 'docker', dockerSubView: 'containers' },
    icon: Container,
  },
  {
    step: '03',
    title: 'Migrations 1-Clic, Seeds & Console SQL/Redis',
    summary:
      'Initialisez et appliquez vos migrations (Prisma, TypeORM, Alembic, Artisan, Flyway), gérez vos seeds et interrogez vos bases.',
    actions: [
      'Sélectionnez le dépôt puis cliquez sur Initialiser, Statut, Migrer ou Rollback.',
      'Créez et exécutez vos scripts dans database/seeds/.',
      'Testez vos requêtes PostgreSQL, MySQL ou commandes Redis en direct.',
    ],
    ctaLabel: 'Ouvrir DB & Migrations',
    target: { tab: 'docker', dockerSubView: 'db' },
    icon: Database,
  },
  {
    step: '04',
    title: 'Observabilité, Shell Exec, Logs & Testeur API',
    summary:
      'Diagnostiquez vos services en direct : CPU/RAM, streaming de logs SSE, commandes conteneur sécurisées et testeur Swagger/OpenAPI.',
    actions: [
      'Suivez la charge CPU/RAM hôte et par conteneur en temps réel.',
      'Démarrez le flux SSE des logs ou lancez ps / node / prisma dans le Shell.',
      'Générez ou chargez openapi.yaml pour tester vos routes HTTP.',
    ],
    ctaLabel: 'Ouvrir Observabilité & API',
    target: { tab: 'docker', dockerSubView: 'observability' },
    icon: Cpu,
  },
  {
    step: '05',
    title: 'Pipelines CI/CD, Previews PR & Git Sync',
    summary:
      'Générez .github/workflows/ci-cd.yml adapté à votre stack, lancez des environnements de prévisualisation PR isolés et synchronisez avec GitHub.',
    actions: [
      'Générez et poussez le workflow CI/CD (lint, tests, Buildx, deploy) depuis CI/CD & Previews PR.',
      'Suivez les exécutions GitHub Actions en direct ou créez une Preview PR (pr-<N>.domaine).',
      'Synchronisez le code bidirectionnellement avec tags automatiques backup/pre-sync-*.',
    ],
    ctaLabel: 'Ouvrir CI/CD & Previews PR',
    target: { tab: 'deploy', deploySubView: 'cicd' },
    icon: GitBranch,
  },
  {
    step: '06',
    title: 'Déploiement SSH réel & Bascule Blue/Green',
    summary:
      'Exécutez docker compose up -d --build en local ou via SSH Ed25519 sur un nœud distant, vérifiez /health et basculez Nginx/Traefik avec rollback auto.',
    actions: [
      'Enregistrez une sauvegarde puis déployez le slot candidat (:port ou :port+100).',
      'La console vérifie /health avant de basculer Nginx (/etc/nginx/conf.d/) ou Traefik.',
      'En cas d’échec /health, le slot candidat est stoppé et le trafic reste protégé.',
    ],
    ctaLabel: 'Ouvrir Blue/Green',
    target: { tab: 'deploy', deploySubView: 'bluegreen' },
    icon: ShieldCheck,
  },
];

const FRAMEWORK_STACK_MAP: ReadonlyArray<{
  framework: string;
  stack: string;
  files: string;
}> = [
  { framework: 'Prisma 7', stack: 'NestJS 12 / Node 26 LTS', files: 'prisma/schema.prisma, prisma/migrations/' },
  { framework: 'TypeORM', stack: 'NestJS 12 / TypeScript 6.0', files: 'src/migrations/, ormconfig' },
  { framework: 'Alembic', stack: 'FastAPI 0.165+ / Python 3.15', files: 'alembic.ini, alembic/versions/' },
  { framework: 'Artisan', stack: 'Laravel 13 / PHP 8.5', files: 'database/migrations/, database/seeders/' },
  { framework: 'Flyway', stack: 'Spring Boot 4.2 / Java 25 LTS', files: 'src/main/resources/db/migration/V*.sql' },
];

const ALLOWED_SHELL_COMMANDS = [
  'ls',
  'pwd',
  'whoami',
  'id',
  'uname',
  'ps',
  'df',
  'free',
  'uptime',
  'cat',
  'head',
  'tail',
  'grep',
  'find',
  'which',
  'env',
  'printenv',
  'node',
  'npm',
  'npx',
  'python',
  'python3',
  'pip',
  'php',
  'artisan',
  'go',
  'java',
  'curl',
  'wget',
  'netstat',
  'ss',
  'ip',
  'ping',
  'prisma',
  'alembic',
];

function loadChecklistState(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(CHECKLIST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function BackendGuideView({
  repos,
  activeRepoId,
  onNavigate,
  onNotify,
}: BackendGuideViewProps) {
  const [checks, setChecks] = useState<DiagnosticCheckItem[]>(INITIAL_CHECKS);
  const [runningDiagnostics, setRunningDiagnostics] = useState(false);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>(() =>
    loadChecklistState()
  );
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      await api.downloadPlatformDocsPdf();
      onNotify('Documentation complète (PDF) téléchargée.');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Téléchargement de la documentation PDF échoué',
        true
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(checkedMap));
    } catch {
      // ignore storage quota failure
    }
  }, [checkedMap]);

  const updateCheck = (
    id: string,
    patch: Partial<Pick<DiagnosticCheckItem, 'status' | 'durationMs' | 'detail'>>
  ) => {
    setChecks((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const runSelfVerification = async () => {
    setRunningDiagnostics(true);
    setChecks(INITIAL_CHECKS.map((c) => ({ ...c, status: 'running' })));

    let targetRepoId = activeRepoId || repos[0]?.repo.id || '';
    let hasWarnOrError = false;

    // 1. Health
    {
      const t0 = performance.now();
      try {
        const res = await fetch('/api/health');
        const ms = Math.round(performance.now() - t0);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { ok?: boolean };
        updateCheck('health', {
          status: data.ok ? 'ok' : 'warn',
          durationMs: ms,
          detail: `Serveur opérationnel (ok: ${String(Boolean(data.ok))}, réponse ${ms} ms).`,
        });
      } catch (err) {
        hasWarnOrError = true;
        updateCheck('health', {
          status: 'error',
          durationMs: Math.round(performance.now() - t0),
          detail: err instanceof Error ? err.message : 'Échec santé serveur',
        });
      }
    }

    // 2. Repos
    {
      const t0 = performance.now();
      try {
        const res = await api.listRepos();
        const ms = Math.round(performance.now() - t0);
        if (!targetRepoId && res.repos[0]?.repo.id) {
          targetRepoId = res.repos[0].repo.id;
        }
        updateCheck('repos', {
          status: res.repos.length > 0 ? 'ok' : 'warn',
          durationMs: ms,
          detail:
            res.repos.length > 0
              ? `${res.repos.length} dépôt(s) connecté(s) (actif : ${targetRepoId}).`
              : 'Aucun dépôt connecté pour le moment — déployez un modèle ou créez un Sandbox.',
        });
        if (res.repos.length === 0) hasWarnOrError = true;
      } catch (err) {
        hasWarnOrError = true;
        updateCheck('repos', {
          status: 'error',
          durationMs: Math.round(performance.now() - t0),
          detail: err instanceof Error ? err.message : 'Erreur lecture dépôts',
        });
      }
    }

    // 3. Docker overview
    {
      const t0 = performance.now();
      try {
        const ov = await api.getDockerOverview();
        const ms = Math.round(performance.now() - t0);
        const isLive = ov.engineMode !== 'compose-fallback';
        if (!isLive) hasWarnOrError = true;
        updateCheck('docker', {
          status: isLive ? 'ok' : 'warn',
          durationMs: ms,
          detail: `${ov.containers.length} conteneur(s), ${ov.networks.length} réseau(x) · mode : ${ov.engineMode}${
            isLive ? '' : ' (mode Compose sans démon Docker local)'
          }.`,
        });
      } catch (err) {
        hasWarnOrError = true;
        updateCheck('docker', {
          status: 'error',
          durationMs: Math.round(performance.now() - t0),
          detail: err instanceof Error ? err.message : 'Erreur Docker overview',
        });
      }
    }

    // 4. Metrics
    {
      const t0 = performance.now();
      try {
        const met = await api.getObservabilityMetrics();
        const ms = Math.round(performance.now() - t0);
        const metricSource = met.containers[0]?.source || 'host-telemetry';
        const live = metricSource === 'docker-stats';
        if (!live) hasWarnOrError = true;
        updateCheck('metrics', {
          status: live ? 'ok' : 'warn',
          durationMs: ms,
          detail: `${met.containers.length} conteneur(s) supervisé(s) · RAM hôte ${met.host.memoryUsedPct}% · source : ${metricSource}.`,
        });
      } catch (err) {
        hasWarnOrError = true;
        updateCheck('metrics', {
          status: 'error',
          durationMs: Math.round(performance.now() - t0),
          detail: err instanceof Error ? err.message : 'Erreur métriques',
        });
      }
    }

    // 5. DB Studio
    {
      const t0 = performance.now();
      if (!targetRepoId) {
        hasWarnOrError = true;
        updateCheck('db', {
          status: 'warn',
          durationMs: 0,
          detail: 'Aucun dépôt disponible pour inspecter les migrations.',
        });
      } else {
        try {
          const ov = await api.getDbStudioOverview(targetRepoId);
          const ms = Math.round(performance.now() - t0);
          const clisCount = Object.values(ov.availableClis).filter(Boolean).length;
          updateCheck('db', {
            status: 'ok',
            durationMs: ms,
            detail: `Dépôt ${ov.repoId} · framework recommandé : ${ov.recommendedFramework} · ${ov.seedFiles.length} seed(s) · ${clisCount}/7 CLI locales détectées.`,
          });
        } catch (err) {
          hasWarnOrError = true;
          updateCheck('db', {
            status: 'error',
            durationMs: Math.round(performance.now() - t0),
            detail: err instanceof Error ? err.message : 'Erreur DB Studio',
          });
        }
      }
    }

    // 6. Console Redis PING
    {
      const t0 = performance.now();
      try {
        const res = await api.runDbConsoleQuery({ engine: 'redis', query: 'PING' });
        const ms = Math.round(performance.now() - t0);
        updateCheck('console', {
          status: 'ok',
          durationMs: ms,
          detail: `Réponse "${res.rawOutput.trim()}" (${res.mode}, ${res.durationMs} ms).`,
        });
      } catch (err) {
        hasWarnOrError = true;
        updateCheck('console', {
          status: 'error',
          durationMs: Math.round(performance.now() - t0),
          detail: err instanceof Error ? err.message : 'Erreur console SQL/Redis',
        });
      }
    }

    // 7. API Tester self healthcheck
    {
      const t0 = performance.now();
      try {
        const res = await api.runApiTest({
          method: 'GET',
          url: `${window.location.origin}/api/health`,
        });
        const ms = Math.round(performance.now() - t0);
        if (res.status >= 200 && res.status < 300) {
          updateCheck('apitest', {
            status: 'ok',
            durationMs: ms,
            detail: `Requête HTTP ${res.status} ${res.statusText} réussie en ${res.latencyMs} ms.`,
          });
        } else {
          hasWarnOrError = true;
          updateCheck('apitest', {
            status: 'warn',
            durationMs: ms,
            detail: `Réponse inattendue : HTTP ${res.status} ${res.statusText}.`,
          });
        }
      } catch (err) {
        hasWarnOrError = true;
        updateCheck('apitest', {
          status: 'error',
          durationMs: Math.round(performance.now() - t0),
          detail: err instanceof Error ? err.message : 'Erreur testeur HTTP',
        });
      }
    }

    setLastRunAt(new Date().toLocaleTimeString('fr-FR'));
    setRunningDiagnostics(false);
    onNotify(
      hasWarnOrError
        ? 'Auto-vérification terminée avec certains modules en mode repli/sandbox.'
        : 'Auto-vérification complète réussie : tous les modules backend répondent.',
      false
    );
  };

  const completedChecklistCount = PRE_PROD_CHECKLIST.filter((i) => checkedMap[i.id]).length;
  const okCount = checks.filter((c) => c.status === 'ok').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const errCount = checks.filter((c) => c.status === 'error').length;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-mono text-cyan-600 dark:text-cyan-400">
              <BookOpen className="w-4 h-4" />
              <span>Documentation Développeur Backend &amp; Auto-Vérification</span>
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Guide d&apos;utilisation &amp; Diagnostic rapide de la plateforme
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Suivez ce parcours pour déployer vos services multi-plateformes, exécuter vos
              migrations/seeds, inspecter vos conteneurs en direct et valider que toute la chaîne
              backend fonctionne avant bascule en production.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700/80 hover:border-cyan-500/60 hover:bg-cyan-50/70 dark:hover:bg-cyan-950/30 text-slate-800 dark:text-slate-100 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <FileDown className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <span>
                {downloadingPdf ? 'Génération PDF...' : 'Documentation complète (PDF)'}
              </span>
            </button>
            <button
              type="button"
              disabled={runningDiagnostics}
              onClick={runSelfVerification}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm disabled:opacity-60 transition-colors cursor-pointer"
            >
              {runningDiagnostics ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              <span>
                {runningDiagnostics
                  ? 'Vérification en cours...'
                  : 'Lancer l’auto-vérification complète'}
              </span>
            </button>
          </div>
        </div>
      </section>

      {/* Live Diagnostics Panel */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Banc de test en direct (7 contrôles backend)
            </h3>
          </div>
          <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
            {lastRunAt && (
              <span className="text-slate-500 dark:text-slate-400">
                Dernier test : {lastRunAt}
              </span>
            )}
            <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
              {okCount} OK
            </span>
            {warnCount > 0 && (
              <span className="text-amber-600 dark:text-amber-400 font-semibold">
                {warnCount} Repli
              </span>
            )}
            {errCount > 0 && (
              <span className="text-red-600 dark:text-red-400 font-semibold">
                {errCount} Échec
              </span>
            )}
          </div>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
          {checks.map((item) => (
            <div
              key={item.id}
              className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/30 transition-colors"
            >
              <div className="flex items-start gap-3 min-w-0 flex-1">
                <div className="mt-0.5 shrink-0">
                  {item.status === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                  ) : item.status === 'warn' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-500" />
                  ) : item.status === 'error' ? (
                    <XCircle className="w-4 h-4 text-red-500" />
                  ) : item.status === 'running' ? (
                    <RefreshCw className="w-4 h-4 text-cyan-500 animate-spin" />
                  ) : (
                    <div className="w-4 h-4 rounded-full border-2 border-slate-300 dark:border-slate-700" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {item.endpoint}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 break-words">
                    {item.detail}
                  </p>
                </div>
              </div>
              <div className="text-right font-mono text-xs tabular-nums shrink-0">
                {item.durationMs !== undefined ? (
                  <span className="text-slate-500 dark:text-slate-400">{item.durationMs} ms</span>
                ) : (
                  <span className="text-slate-400 dark:text-slate-600">—</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 6-Step Workflow Cards */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Parcours complet de production Backend (6 étapes)
          </h3>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Documentation complète : GUIDE_DEVELOPPEUR_BACKEND.md
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {WORKFLOW_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <div
                key={card.step}
                className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-cyan-600 dark:text-cyan-400">
                        #{card.step}
                      </span>
                      <Icon className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                    </div>
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {card.title}
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                      {card.summary}
                    </p>
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                    {card.actions.map((act) => (
                      <li key={act} className="flex items-start gap-2">
                        <span className="mt-1.5 w-1 h-1 rounded-full bg-cyan-500 shrink-0" />
                        <span>{act}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate(card.target)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700/80 hover:border-cyan-500/60 hover:bg-cyan-50/70 dark:hover:bg-cyan-950/30 text-slate-800 dark:text-slate-200 transition-colors cursor-pointer"
                >
                  <span>{card.ctaLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Reference Tables & Pre-Prod Checklist */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Interactive Pre-Production Checklist */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Checklist de validation pré-production
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Progression mémorisée localement ({completedChecklistCount} /{' '}
                {PRE_PROD_CHECKLIST.length} validées)
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCheckedMap({})}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Réinitialiser
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {PRE_PROD_CHECKLIST.map((item) => {
              const checked = Boolean(checkedMap[item.id]);
              return (
                <label
                  key={item.id}
                  className="px-5 py-3 flex items-start gap-3 hover:bg-slate-50/80 dark:hover:bg-slate-800/30 cursor-pointer transition-colors"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      setCheckedMap((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                    }
                    className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-cyan-600 cursor-pointer"
                  />
                  <div className="min-w-0">
                    <div
                      className={`text-xs font-medium ${
                        checked
                          ? 'line-through text-slate-400 dark:text-slate-500'
                          : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {item.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {item.hint}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </section>

        {/* Technical Reference: Frameworks + Allowed Exec Commands + Guardrails */}
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800/90 flex items-center gap-2">
              <Database className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Correspondance Stacks &amp; Migrations 1-Clic
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800/90 text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-4 font-medium">Framework</th>
                    <th className="py-2 px-4 font-medium">Stack cible</th>
                    <th className="py-2 px-4 font-medium">Fichiers détectés</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono">
                  {FRAMEWORK_STACK_MAP.map((row) => (
                    <tr key={row.framework}>
                      <td className="py-2 px-4 font-semibold text-cyan-600 dark:text-cyan-400">
                        {row.framework}
                      </td>
                      <td className="py-2 px-4 text-slate-700 dark:text-slate-300 font-sans">
                        {row.stack}
                      </td>
                      <td className="py-2 px-4 text-[11px] text-slate-500 dark:text-slate-400">
                        {row.files}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Commandes autorisées dans le Shell conteneur (`exec`)
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Exécution directe sans sous-shell : les opérateurs <code>;</code>, <code>|</code>,{' '}
              <code>&amp;&amp;</code>, <code>$()</code> et redirections sont bloqués.
            </p>
            <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
              {ALLOWED_SHELL_COMMANDS.map((cmd) => (
                <span
                  key={cmd}
                  className="px-2 py-0.5 rounded bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
                >
                  {cmd}
                </span>
              ))}
            </div>
            <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400">
              <Lock className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
              <span>
                Les secrets (<code>TOKEN</code>, <code>PASSWORD</code>, <code>SECRET</code>,{' '}
                <code>KEY</code>) ne sont pas exposés dans <code>env</code> et les appels HTTP du
                testeur bloquent les plages réseau privées ou métadonnées cloud.
              </span>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
