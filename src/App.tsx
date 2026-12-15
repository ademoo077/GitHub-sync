import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  BookOpen,
  ChevronRight,
  Container,
  Cpu,
  Database,
  FileCode2,
  FileDown,
  Flame,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  Layers,
  Lock,
  LogOut,
  Menu,
  Moon,
  Plus,
  Rocket,
  ScrollText,
  Server,
  Shield,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { api, setAuthToken, setUnauthorizedHandler } from './api';
import { AddRepoModal } from './components/AddRepoModal';
import { BackupsView } from './components/BackupsView';
import { BackendObservabilityView } from './components/BackendObservabilityView';
import type { GuideNavigateTarget } from './components/BackendGuideView';
import { DatabaseStudioView } from './components/DatabaseStudioView';
import { DeployStudioView, type DeploySubView } from './components/DeployStudioView';
import { DockerNetworkView } from './components/DockerNetworkView';
import { FilesAndDiffView } from './components/FilesAndDiffView';
import { IdeasAndBlueprints } from './components/IdeasAndBlueprints';
import { InfraProxyFirewallView } from './components/InfraProxyFirewallView';
import { LoginView } from './components/LoginView';
import { PlatformsSecurityView } from './components/PlatformsSecurityView';
import { RepoSettingsPanel } from './components/RepoSettingsPanel';
import { SlaReportsView } from './components/SlaReportsView';
import { SyncLogsView } from './components/SyncLogsView';
import { SyncOverview } from './components/SyncOverview';
import { TeamManagementView } from './components/TeamManagementView';
import type { AuthSessionState, OperatorRole, RepoStatusDetail, SyncLogEntry, SyncPolicy } from './types';

type ActiveTab = 'platforms' | 'deploy' | 'sync' | 'docker' | 'team' | 'logs';
type SyncSubView = 'operations' | 'files' | 'ideas';
type PlatformsSubView = 'probes' | 'infra' | 'sla';
type DockerSubView = 'containers' | 'observability' | 'db' | 'backups';

const NAV_ITEMS: ReadonlyArray<{
  key: ActiveTab;
  label: string;
  icon: typeof ShieldCheck;
  secOpsOnly?: boolean;
}> = [
  { key: 'platforms', label: 'Plateformes', icon: ShieldCheck, secOpsOnly: true },
  { key: 'deploy', label: 'Déployer', icon: Rocket },
  { key: 'sync', label: 'Git Sync', icon: GitBranch },
  { key: 'docker', label: 'Docker', icon: Container },
  { key: 'team', label: 'Équipe', icon: Users, secOpsOnly: true },
  { key: 'logs', label: 'Journal', icon: ScrollText },
];

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [sessionState, setSessionState] = useState<AuthSessionState>({
    authenticated: false,
    initialized: true,
    envManaged: false,
  });
  const [repos, setRepos] = useState<RepoStatusDetail[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [logs, setLogs] = useState<SyncLogEntry[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab>('platforms');
  const [deploySubView, setDeploySubView] = useState<DeploySubView>('catalog');
  const [platformsSubView, setPlatformsSubView] = useState<PlatformsSubView>('probes');
  const [dockerSubView, setDockerSubView] = useState<DockerSubView>('containers');
  const [obsContainerId, setObsContainerId] = useState<string | null>(null);
  const [syncSubView, setSyncSubView] = useState<SyncSubView>('operations');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; isError: boolean } | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(true);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawerOpen]);

  const notify = useCallback((message: string, isError = false) => {
    setToast({ message, isError });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 4500);
  }, []);

  const checkSession = useCallback(async () => {
    try {
      const s = await api.getAuthSession();
      setSessionState(s);
      if (s.authenticated && s.role === 'backend-dev') {
        setActiveTab((prev) => (prev === 'platforms' || prev === 'team' ? 'deploy' : prev));
      }
    } catch {
      setSessionState({ authenticated: false, initialized: true, envManaged: false });
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSessionState((prev) => ({
        ...prev,
        authenticated: false,
        initialized: true,
        username: undefined,
        role: undefined,
        displayName: undefined,
      }));
    });
    void checkSession();
    return () => setUnauthorizedHandler(null);
  }, [checkSession]);

  const refreshAll = useCallback(async () => {
    if (!sessionState.authenticated) return;
    try {
      const [{ repos: repoList }, { logs: logList }] = await Promise.all([
        api.listRepos(),
        api.getLogs(),
      ]);
      setRepos(repoList);
      setLogs(logList);
      setSelectedId((prev) => {
        if (prev && repoList.some((r) => r.repo.id === prev)) return prev;
        return repoList[0]?.repo.id || '';
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur chargement des dépôts', true);
    } finally {
      setLoading(false);
    }
  }, [notify, sessionState.authenticated]);

  useEffect(() => {
    if (sessionState.authenticated) {
      setLoading(true);
      void refreshAll();
    }
  }, [sessionState.authenticated, refreshAll]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore network error on logout
    }
    setAuthToken(null);
    setRepos([]);
    setLogs([]);
    setSessionState((prev) => ({
      ...prev,
      authenticated: false,
      initialized: true,
      username: undefined,
      role: undefined,
      displayName: undefined,
    }));
  };

  const userRole: OperatorRole = sessionState.role || 'secops-lead';
  const isSecOpsLead = userRole === 'secops-lead';
  const visibleNavItems = NAV_ITEMS.filter((item) => !item.secOpsOnly || isSecOpsLead);

  useEffect(() => {
    if (!sessionState.authenticated) return;
    if (!isSecOpsLead && (activeTab === 'platforms' || activeTab === 'team')) {
      setActiveTab('deploy');
    }
  }, [activeTab, isSecOpsLead, sessionState.authenticated]);

  const activeRepo = repos.find((r) => r.repo.id === selectedId) || repos[0] || null;

  useEffect(() => {
    if (!sessionState.authenticated || !activeRepo || !activeRepo.repo.policy.driftIntervalMinutes) return;
    const ms = activeRepo.repo.policy.driftIntervalMinutes * 60 * 1000;
    const timer = setInterval(() => {
      void api.fetchRepo(activeRepo.repo.id).then(() => refreshAll()).catch(() => {});
    }, ms);
    return () => clearInterval(timer);
  }, [sessionState.authenticated, activeRepo?.repo.id, activeRepo?.repo.policy.driftIntervalMinutes, refreshAll]);

  const runAction = async (label: string, fn: () => Promise<string | void>) => {
    setBusyAction(label);
    try {
      const msg = await fn();
      await refreshAll();
      if (msg) notify(msg);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Opération échouée', true);
      await refreshAll();
    } finally {
      setBusyAction(null);
    }
  };

  if (authChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#06090F] text-slate-500 dark:text-slate-400 text-sm font-mono">
        Initialisation de la session...
      </div>
    );
  }

  if (!sessionState.authenticated) {
    return (
      <LoginView
        sessionState={sessionState}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        onAuthenticated={({ username, role, displayName }) => {
          setSessionState((prev) => ({
            ...prev,
            authenticated: true,
            initialized: true,
            username,
            role,
            displayName,
          }));
          setActiveTab(role === 'backend-dev' ? 'deploy' : 'platforms');
          setDeploySubView('catalog');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900 dark:bg-[#06090F] dark:text-slate-100">
      {/* Left Sidebar (260px, sticky on desktop >= lg) */}
      <aside className="hidden lg:flex lg:sticky lg:top-0 lg:h-screen w-[260px] shrink-0 flex-col border-r border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D]">
        <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800/90 flex items-center gap-3">
          <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-white border border-slate-200 dark:border-slate-700/80 p-0.5 shrink-0">
            <img
              src="/assets/aistudio/image_3c51aca1.png"
              alt="Emblème de la Wilaya d'Alger"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
              SecOps &amp; Git Sync
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              Cellule Tech. · Wilaya d&apos;Alger
            </div>
          </div>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Dépôts déployés
            </span>
            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-md text-cyan-600 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-500/10 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Ajouter
            </button>
          </div>

          <div className="space-y-1.5">
            {repos.map((item) => {
              const isSelected = activeRepo?.repo.id === item.repo.id;
              const stateTone =
                item.stateLabel === 'Synchronisé'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : item.stateLabel === 'Conflit' || item.stateLabel === 'Divergence'
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-amber-600 dark:text-amber-400';
              return (
                <button
                  key={item.repo.id}
                  type="button"
                  onClick={() => setSelectedId(item.repo.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                    isSelected
                      ? 'border-cyan-500/40 bg-cyan-50/80 dark:bg-cyan-950/30 text-slate-900 dark:text-slate-100'
                      : 'border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/40 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <FolderGit2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                    <span className="text-xs font-semibold truncate">{item.repo.name}</span>
                  </div>
                  <div className="mt-1 pl-6 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                    <span>{item.currentBranch}</span>
                    <span aria-hidden="true">·</span>
                    <span>+{item.ahead}/-{item.behind}</span>
                    <span aria-hidden="true">·</span>
                    <span className={stateTone}>{item.stateLabel}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-1">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              Déploiement &amp; Contrôle
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveTab('deploy');
                setDeploySubView('catalog');
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'deploy' && deploySubView === 'catalog'
                  ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
              }`}
            >
              <Rocket className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">Catalogue &amp; Déploiement 1-Clic</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('deploy');
                setDeploySubView('cicd');
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'deploy' && deploySubView === 'cicd'
                  ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
              }`}
            >
              <GitPullRequest className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">CI/CD &amp; Previews PR</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('deploy');
                setDeploySubView('bluegreen');
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'deploy' && deploySubView === 'bluegreen'
                  ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">Blue/Green &amp; Durcissement</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('deploy');
                setDeploySubView('vault');
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'deploy' && deploySubView === 'vault'
                  ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
              }`}
            >
              <Lock className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">Coffre .env &amp; Anti-Fuite</span>
            </button>
            {isSecOpsLead && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('deploy');
                    setDeploySubView('nodes');
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    activeTab === 'deploy' && deploySubView === 'nodes'
                      ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <Server className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span className="truncate">Multi-Serveurs &amp; MinIO S3</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('platforms');
                    setPlatformsSubView('infra');
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    activeTab === 'platforms' && platformsSubView === 'infra'
                      ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span className="truncate">Nginx, SSL &amp; Pare-feu</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                setActiveTab('docker');
                setDockerSubView('observability');
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'docker' && dockerSubView === 'observability'
                  ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
              }`}
            >
              <Cpu className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">Observabilité, Shell &amp; API</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('docker');
                setDockerSubView('db');
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'docker' && dockerSubView === 'db'
                  ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
              }`}
            >
              <Database className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">DB, Migrations &amp; SQL/Redis</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('deploy');
                setDeploySubView('guide');
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'deploy' && deploySubView === 'guide'
                  ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">Guide &amp; Vérification Dev</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('docker');
                setDockerSubView('backups');
              }}
              className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                activeTab === 'docker' && dockerSubView === 'backups'
                  ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
              }`}
            >
              <Database className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span className="truncate">Sauvegardes DB &amp; Volumes</span>
            </button>
            {isSecOpsLead && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('platforms');
                    setPlatformsSubView('sla');
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    activeTab === 'platforms' && platformsSubView === 'sla'
                      ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span className="truncate">SLA &amp; Rapports PDF/CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('team')}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    activeTab === 'team'
                      ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span className="truncate">Équipe &amp; Rôles</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800/90 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                {sessionState.displayName || sessionState.username || 'Opérateur'}
              </div>
              <div className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400 truncate">
                {isSecOpsLead ? 'Responsable SecOps' : 'Développeur Backend'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700/80 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
              {darkMode ? 'Clair' : 'Sombre'}
            </button>
          </div>
          <button
            type="button"
            disabled={busyAction === 'pdf-docs'}
            onClick={() =>
              runAction('pdf-docs', async () => {
                await api.downloadPlatformDocsPdf();
                return 'Documentation complète de la plateforme (PDF) téléchargée.';
              })
            }
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border border-cyan-500/30 bg-cyan-50/50 dark:bg-cyan-950/20 hover:bg-cyan-50 dark:hover:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>{busyAction === 'pdf-docs' ? 'Génération PDF...' : 'Documentation PDF'}</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Déconnexion
          </button>
          <div className="pt-1 text-[10px] font-mono text-slate-400 dark:text-slate-500 text-center leading-snug">
            Cellule Technique de Numérisation
            <br />
            Wilaya d&apos;Alger
          </div>
        </div>
      </aside>

      {/* Slide-Over Mobile & Tablet Navigation Drawer */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navigation"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative w-[min(86vw,320px)] max-w-full h-full flex flex-col bg-white dark:bg-[#0C121D] border-r border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-white border border-slate-200 dark:border-slate-700/80 p-0.5 shrink-0">
                  <img
                    src="/assets/aistudio/image_3c51aca1.png"
                    alt="Emblème de la Wilaya d'Alger"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    SecOps &amp; Git Sync
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    Wilaya d&apos;Alger
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Fermer le menu"
                className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Primary sections */}
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1 mb-1.5">
                  Espaces Principaux
                </div>
                {visibleNavItems.map(({ key, label, icon: Icon }) => {
                  const isActive = activeTab === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setActiveTab(key);
                        setMobileDrawerOpen(false);
                      }}
                      className={`w-full min-h-[42px] flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-cyan-50 dark:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Deployed projects selector */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Projets ({repos.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileDrawerOpen(false);
                      setAddModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md text-cyan-600 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-500/10 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Ajouter
                  </button>
                </div>
                <div className="space-y-1">
                  {repos.map((item) => {
                    const isSelected = activeRepo?.repo.id === item.repo.id;
                    return (
                      <button
                        key={item.repo.id}
                        type="button"
                        onClick={() => {
                          setSelectedId(item.repo.id);
                          setMobileDrawerOpen(false);
                        }}
                        className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-cyan-500/40 bg-cyan-50/80 dark:bg-cyan-950/30 text-slate-900 dark:text-slate-100'
                            : 'border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/40 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <FolderGit2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                          <span className="text-xs font-semibold truncate">{item.repo.name}</span>
                        </div>
                        <div className="mt-1 pl-6 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                          {item.repo.workspacePath || `.git-sync-workspaces/${item.repo.workspaceFolder}`}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quick shortcuts */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1 mb-1.5">
                  Raccourcis Studio
                </div>
                {[
                  {
                    label: 'Catalogue & Déploiement 1-Clic',
                    icon: Rocket,
                    action: () => {
                      setActiveTab('deploy');
                      setDeploySubView('catalog');
                    },
                  },
                  {
                    label: 'CI/CD & Previews PR',
                    icon: GitPullRequest,
                    action: () => {
                      setActiveTab('deploy');
                      setDeploySubView('cicd');
                    },
                  },
                  {
                    label: 'Blue/Green & Durcissement',
                    icon: ArrowLeftRight,
                    action: () => {
                      setActiveTab('deploy');
                      setDeploySubView('bluegreen');
                    },
                  },
                  {
                    label: 'Coffre .env & Anti-Fuite',
                    icon: Lock,
                    action: () => {
                      setActiveTab('deploy');
                      setDeploySubView('vault');
                    },
                  },
                  ...(isSecOpsLead
                    ? [
                        {
                          label: 'Multi-Serveurs & MinIO S3',
                          icon: Server,
                          action: () => {
                            setActiveTab('deploy');
                            setDeploySubView('nodes');
                          },
                        },
                        {
                          label: 'Nginx, SSL & Pare-feu',
                          icon: Flame,
                          action: () => {
                            setActiveTab('platforms');
                            setPlatformsSubView('infra');
                          },
                        },
                      ]
                    : []),
                  {
                    label: 'Observabilité, Shell & API',
                    icon: Cpu,
                    action: () => {
                      setActiveTab('docker');
                      setDockerSubView('observability');
                    },
                  },
                  {
                    label: 'DB, Migrations & SQL/Redis',
                    icon: Database,
                    action: () => {
                      setActiveTab('docker');
                      setDockerSubView('db');
                    },
                  },
                  {
                    label: 'Guide & Vérification Dev',
                    icon: BookOpen,
                    action: () => {
                      setActiveTab('deploy');
                      setDeploySubView('guide');
                    },
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => {
                        item.action();
                        setMobileDrawerOpen(false);
                      }}
                      className="w-full min-h-[40px] flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/50 cursor-pointer"
                    >
                      <Icon className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800/90 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {sessionState.displayName || sessionState.username || 'Opérateur'}
                  </div>
                  <div className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400 truncate">
                    {isSecOpsLead ? 'Responsable SecOps' : 'Développeur Backend'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDarkMode((d) => !d)}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
                  {darkMode ? 'Clair' : 'Sombre'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyAction === 'pdf-docs'}
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    void runAction('pdf-docs', async () => {
                      await api.downloadPlatformDocsPdf();
                      return 'Documentation complète de la plateforme (PDF) téléchargée.';
                    });
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 min-h-[40px] text-xs font-semibold rounded-lg border border-cyan-500/30 bg-cyan-50/50 dark:bg-cyan-950/20 text-cyan-700 dark:text-cyan-300 cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5 shrink-0" />
                  <span>Docs PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    void handleLogout();
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5 shrink-0" />
                  <span>Quitter</span>
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Single compact sticky row on mobile & desktop */}
        <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800/90 bg-white/95 dark:bg-[#0C121D]/95 backdrop-blur-md">
          <div className="h-14 lg:h-16 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-4">
            {/* Zone 1: Mobile/Tablet Drawer Trigger + Context Breadcrumb */}
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(true)}
                aria-label="Ouvrir le menu de navigation"
                className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#06090F] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="lg:hidden flex items-center justify-center w-8 h-8 rounded-lg bg-white border border-slate-200 dark:border-slate-700/80 p-0.5 shrink-0">
                <img
                  src="/assets/aistudio/image_3c51aca1.png"
                  alt="Emblème de la Wilaya d'Alger"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="flex items-center gap-1.5 text-sm font-medium text-slate-500 dark:text-slate-400 min-w-0">
                <Server className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 hidden sm:block shrink-0" />
                <span className="hidden sm:inline whitespace-nowrap">Wilaya d&apos;Alger</span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-600 hidden sm:block shrink-0" />
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(true)}
                  className="lg:pointer-events-none font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[140px] sm:max-w-[220px] text-left cursor-pointer lg:cursor-default"
                  title={activeRepo ? activeRepo.repo.workspacePath || activeRepo.repo.name : 'SecOps & Git Sync'}
                >
                  {activeRepo ? activeRepo.repo.name : 'SecOps & Git Sync'}
                </button>
              </div>
            </div>

            {/* Zone 2: Primary Navigation with Icons (Desktop >= lg) */}
            <nav
              aria-label="Navigation principale"
              className="hidden lg:flex items-center gap-1 h-16"
            >
              {visibleNavItems.map(({ key, label, icon: Icon }) => {
                const isActive = activeTab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveTab(key)}
                    className={`relative h-full inline-flex items-center px-1 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isActive
                        ? 'text-cyan-600 dark:text-cyan-400'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <span
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg transition-colors ${
                        isActive
                          ? 'bg-cyan-50 dark:bg-cyan-500/10'
                          : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{label}</span>
                    </span>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-3 bottom-0 h-0.5 bg-cyan-500 rounded-t-full"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: Quick Theme Toggle + Primary CTA */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                aria-label={darkMode ? 'Passer en thème clair' : 'Passer en thème sombre'}
                className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#06090F] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              </button>

              <button
                type="button"
                disabled={!activeRepo || busyAction !== null}
                onClick={() =>
                  activeRepo &&
                  runAction('sync', async () => {
                    const res = await api.sync(activeRepo.repo.id);
                    return res.message;
                  })
                }
                className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm shadow-cyan-950/30 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowLeftRight
                  className={`w-3.5 h-3.5 ${busyAction === 'sync' ? 'animate-spin' : ''}`}
                />
                <span className="hidden xs:inline sm:inline">
                  {busyAction === 'sync' ? 'Sync...' : 'Synchroniser'}
                </span>
              </button>
            </div>
          </div>
        </header>

        {/* Toast Banner */}
        {toast && (
          <div className="px-3 sm:px-6 pt-3 sm:pt-4 max-w-[1200px] w-full mx-auto">
            <div
              className={`rounded-lg border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-3 ${
                toast.isError
                  ? 'border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-red-800 dark:text-red-200'
                  : 'border-emerald-300 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
              }`}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="text-xs underline shrink-0 cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        )}

        {/* Main Workspace Container */}
        <main className="flex-1 p-3 sm:p-5 lg:p-6 max-w-[1200px] w-full mx-auto">
          {loading ? (
            <div className="space-y-4">
              <div className="h-44 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse" />
              <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse" />
            </div>
          ) : activeTab === 'platforms' && isSecOpsLead ? (
            <div className="space-y-6">
              <div className="flex max-w-full overflow-x-auto items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-800/90 rounded-lg">
                <button
                  type="button"
                  onClick={() => setPlatformsSubView('probes')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    platformsSubView === 'probes'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Sondes &amp; Audit
                </button>
                <button
                  type="button"
                  onClick={() => setPlatformsSubView('infra')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    platformsSubView === 'infra'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Flame className="w-3.5 h-3.5" />
                  Nginx, SSL &amp; Pare-feu
                </button>
                <button
                  type="button"
                  onClick={() => setPlatformsSubView('sla')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    platformsSubView === 'sla'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" />
                  SLA &amp; Rapports Officiels
                </button>
              </div>

              {platformsSubView === 'probes' ? (
                <PlatformsSecurityView onRefreshRepos={refreshAll} onNotify={notify} />
              ) : platformsSubView === 'infra' ? (
                <InfraProxyFirewallView onNotify={notify} />
              ) : (
                <SlaReportsView onNotify={notify} />
              )}
            </div>
          ) : activeTab === 'deploy' ? (
            <DeployStudioView
              userRole={userRole}
              repos={repos}
              activeRepoId={selectedId}
              subView={deploySubView}
              onChangeSubView={setDeploySubView}
              onSelectRepo={setSelectedId}
              onNavigate={(target: GuideNavigateTarget) => {
                if (target.repoId) setSelectedId(target.repoId);
                setActiveTab(target.tab);
                if (target.deploySubView) setDeploySubView(target.deploySubView);
                if (target.dockerSubView) setDockerSubView(target.dockerSubView);
                if (target.syncSubView) setSyncSubView(target.syncSubView);
              }}
              onRefreshRepos={refreshAll}
              onNotify={notify}
            />
          ) : activeTab === 'team' && isSecOpsLead ? (
            <TeamManagementView currentUsername={sessionState.username} onNotify={notify} />
          ) : activeTab === 'docker' ? (
            <div className="space-y-6">
              <div className="flex max-w-full overflow-x-auto items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-800/90 rounded-lg">
                <button
                  type="button"
                  onClick={() => setDockerSubView('containers')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    dockerSubView === 'containers'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Container className="w-3.5 h-3.5" />
                  Studio Docker &amp; Conteneurs
                </button>
                <button
                  type="button"
                  onClick={() => setDockerSubView('observability')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    dockerSubView === 'observability'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5" />
                  Observabilité, Shell &amp; API
                </button>
                <button
                  type="button"
                  onClick={() => setDockerSubView('db')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    dockerSubView === 'db'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Database className="w-3.5 h-3.5" />
                  DB, Migrations &amp; Console
                </button>
                <button
                  type="button"
                  onClick={() => setDockerSubView('backups')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    dockerSubView === 'backups'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Database className="w-3.5 h-3.5" />
                  Sauvegardes DB &amp; Volumes
                </button>
              </div>

              {dockerSubView === 'containers' ? (
                <DockerNetworkView
                  repos={repos}
                  activeRepo={activeRepo}
                  onUpdatePolicy={(patch: Partial<SyncPolicy>) =>
                    runAction('policy', async () => {
                      if (!activeRepo) return;
                      await api.updatePolicy(activeRepo.repo.id, patch);
                      return 'Conteneurs liés mis à jour pour le redémarrage post-sync.';
                    })
                  }
                  onRefreshRepos={refreshAll}
                  onNotify={notify}
                  onInspectContainer={(id) => {
                    setObsContainerId(id);
                    setDockerSubView('observability');
                  }}
                />
              ) : dockerSubView === 'observability' ? (
                <BackendObservabilityView
                  repos={repos}
                  activeRepoId={selectedId}
                  initialContainerId={obsContainerId}
                  onNotify={notify}
                />
              ) : dockerSubView === 'db' ? (
                <DatabaseStudioView
                  repos={repos}
                  activeRepoId={selectedId}
                  onRefreshRepos={refreshAll}
                  onNotify={notify}
                />
              ) : (
                <BackupsView repos={repos} onRefreshRepos={refreshAll} onNotify={notify} />
              )}
            </div>
          ) : activeTab === 'logs' ? (
            <SyncLogsView logs={logs} />
          ) : !activeRepo ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-12 text-center space-y-4">
              <FolderGit2 className="w-10 h-10 text-cyan-600 dark:text-cyan-400 mx-auto" />
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                Aucun dépôt connecté sur ce serveur
              </h2>
              <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Connectez un dépôt GitHub existant, créez un espace Sandbox ou déployez un modèle depuis le catalogue 1-Clic.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('deploy');
                    setDeploySubView('catalog');
                  }}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                >
                  Déployer depuis le catalogue
                </button>
                <button
                  type="button"
                  onClick={() => setAddModalOpen(true)}
                  className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                >
                  Connecter un dépôt Git
                </button>
              </div>
            </div>
          ) : (
            <>
              {activeTab === 'sync' && (
                <div className="space-y-6">
                  <div className="flex max-w-full overflow-x-auto items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-800/90 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setSyncSubView('operations')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        syncSubView === 'operations'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                      Opérations Bidirectionnelles
                    </button>
                    <button
                      type="button"
                      onClick={() => setSyncSubView('files')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        syncSubView === 'files'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      Fichiers &amp; Diff
                    </button>
                    <button
                      type="button"
                      onClick={() => setSyncSubView('ideas')}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        syncSubView === 'ideas'
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Idées &amp; Workflows (6)
                    </button>
                  </div>

                  {syncSubView === 'operations' ? (
                    <SyncOverview
                      detail={activeRepo}
                      busyAction={busyAction}
                      onFetch={() =>
                        runAction('fetch', async () => {
                          await api.fetchRepo(activeRepo.repo.id);
                          return 'État distant actualisé depuis origin.';
                        })
                      }
                      onPull={() =>
                        runAction('pull', async () => {
                          const res = await api.pull(activeRepo.repo.id);
                          return res.message;
                        })
                      }
                      onPush={(msg) =>
                        runAction('push', async () => {
                          const res = await api.push(activeRepo.repo.id, msg);
                          return res.message;
                        })
                      }
                      onBidirectionalSync={(msg) =>
                        runAction('sync', async () => {
                          const res = await api.sync(activeRepo.repo.id, msg);
                          return res.message;
                        })
                      }
                      onResolveConflict={(filePath, resolution) =>
                        runAction('conflict', async () => {
                          await api.resolveConflict(activeRepo.repo.id, filePath, resolution);
                          return `Conflit résolu sur ${filePath}.`;
                        })
                      }
                      onRollback={(tagName) =>
                        runAction('rollback', async () => {
                          await api.rollback(activeRepo.repo.id, tagName);
                          return `Serveur restauré sur ${tagName}.`;
                        })
                      }
                      onSimulateRemote={(fileName, content, commitMessage) =>
                        runAction('simulate', async () => {
                          await api.simulateGithubCommit(
                            activeRepo.repo.id,
                            fileName,
                            content,
                            commitMessage
                          );
                          return `Commit simulé sur GitHub (${fileName}).`;
                        })
                      }
                      onLinkGithub={(payload) =>
                        runAction('link-github', async () => {
                          const res = await api.linkRepoToGithub(activeRepo.repo.id, payload);
                          return `Dépôt GitHub créé et synchronisé : ${res.htmlUrl}`;
                        })
                      }
                      onOpenSettings={() => setSettingsOpen(true)}
                    />
                  ) : syncSubView === 'files' ? (
                    <FilesAndDiffView
                      detail={activeRepo}
                      onRefreshStatus={refreshAll}
                      onNotify={notify}
                    />
                  ) : (
                    <IdeasAndBlueprints
                      detail={activeRepo}
                      onApplyPolicy={(patch: Partial<SyncPolicy>) =>
                        runAction('policy', async () => {
                          await api.updatePolicy(activeRepo.repo.id, patch);
                          return 'Stratégie de synchronisation mise à jour.';
                        })
                      }
                    />
                  )}
                </div>
              )}

            </>
          )}
        </main>

        <footer className="px-6 py-4 border-t border-slate-200 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400">
          <div className="max-w-[1200px] w-full mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Shield className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span>
                Outil officiel — <strong className="font-semibold text-slate-700 dark:text-slate-300">Cellule Technique de Numérisation · Wilaya d&apos;Alger</strong>
              </span>
            </div>
            <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
              SecOps &amp; Git Sync Console
            </span>
          </div>
        </footer>
      </div>

      <AddRepoModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onSubmit={async (payload) => {
          const { repo } = await api.addRepo(payload);
          await refreshAll();
          setSelectedId(repo.repo.id);
          notify(
            `Dépôt ${repo.repo.name} prêt dans ${repo.repo.workspacePath || `.git-sync-workspaces/${repo.repo.workspaceFolder}`}.`
          );
        }}
      />

      {activeRepo && (
        <RepoSettingsPanel
          key={activeRepo.repo.id + String(settingsOpen)}
          open={settingsOpen}
          detail={activeRepo}
          onClose={() => setSettingsOpen(false)}
          onSave={(patch) =>
            runAction('policy', async () => {
              await api.updatePolicy(activeRepo.repo.id, patch);
              return 'Paramètres enregistrés.';
            })
          }
          onDeleteRepo={() =>
            runAction('delete', async () => {
              await api.removeRepo(activeRepo.repo.id);
              return 'Dépôt retiré du gestionnaire.';
            })
          }
        />
      )}
    </div>
  );
}
