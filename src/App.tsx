import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Building2,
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
  LayoutTemplate,
  Lock,
  LogOut,
  Menu,
  MessageSquarePlus,
  Moon,
  Plus,
  Presentation,
  Rocket,
  ScrollText,
  Search,
  Server,
  Shield,
  ShieldCheck,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api, setAuthToken, setUnauthorizedHandler } from './api';
import { AddRepoModal } from './components/AddRepoModal';
import { BackupsView } from './components/BackupsView';
import { BackendObservabilityView } from './components/BackendObservabilityView';
import type { GuideNavigateTarget } from './components/BackendGuideView';
import { DatabaseStudioView } from './components/DatabaseStudioView';
import { DeleteProjectModal, type DeleteModalTarget } from './components/DeleteProjectModal';
import { DeployStudioView, type DeploySubView } from './components/DeployStudioView';
import { DockerNetworkView } from './components/DockerNetworkView';
import { FeedbackView } from './components/FeedbackView';
import { FilesAndDiffView } from './components/FilesAndDiffView';
import { FrontendSyncHubView } from './components/FrontendSyncHubView';
import { GithubOrgWizardModal } from './components/GithubOrgWizardModal';
import { IdeasAndBlueprints } from './components/IdeasAndBlueprints';
import { InfraProxyFirewallView } from './components/InfraProxyFirewallView';
import { LoginView } from './components/LoginView';
import { PlatformsSecurityView } from './components/PlatformsSecurityView';
import { PublicPresentationPage } from './components/PublicPresentationPage';
import { RepoSettingsPanel } from './components/RepoSettingsPanel';
import { SlaReportsView } from './components/SlaReportsView';
import { SyncLogsView } from './components/SyncLogsView';
import { SyncOverview } from './components/SyncOverview';
import { CommandPaletteModal, type CommandPaletteItem } from './components/CommandPaletteModal';
import { TeamManagementView } from './components/TeamManagementView';
import {
  ToastCenter,
  buildSmartToast,
  type ToastInput,
  type ToastItem,
} from './components/ToastCenter';
import { useRealtimeSync, type RealtimeEvent } from './hooks/useRealtimeSync';
import { LanguageToggle, TechTerm, TechText, useLanguage } from './i18n/language';
import type { PresentationLaunchTarget } from './presentation/platformPresentationData';
import type {
  AuthSessionState,
  GithubConfigStatus,
  OperatorRole,
  PlatformDeploymentRecord,
  RepoStatusDetail,
  SyncLogEntry,
  SyncPolicy,
} from './types';

type ActiveTab =
  | 'platforms'
  | 'deploy'
  | 'frontend-hub'
  | 'sync'
  | 'docker'
  | 'team'
  | 'logs'
  | 'feedback';
type SyncSubView = 'operations' | 'files' | 'ideas';
type PlatformsSubView = 'probes' | 'infra' | 'sla';
type DockerSubView = 'containers' | 'observability' | 'db' | 'backups';

const NAV_ITEMS: ReadonlyArray<{
  key: ActiveTab;
  labelFr: string;
  labelAr: string;
  icon: typeof ShieldCheck;
  secOpsOnly?: boolean;
  hideForFrontend?: boolean;
}> = [
  { key: 'platforms', labelFr: 'Plateformes', labelAr: 'المنصات', icon: ShieldCheck, secOpsOnly: true },
  { key: 'deploy', labelFr: 'Déployer', labelAr: 'النشر', icon: Rocket, hideForFrontend: true },
  { key: 'frontend-hub', labelFr: 'API & Front', labelAr: 'API والواجهة', icon: LayoutTemplate },
  { key: 'sync', labelFr: 'Git Sync', labelAr: 'Git Sync', icon: GitBranch },
  { key: 'docker', labelFr: 'Docker', labelAr: 'Docker', icon: Container, hideForFrontend: true },
  { key: 'team', labelFr: 'Équipe', labelAr: 'الفريق', icon: Users, secOpsOnly: true },
  { key: 'logs', labelFr: 'Journal', labelAr: 'السجل', icon: ScrollText },
  { key: 'feedback', labelFr: 'Feedback', labelAr: 'الملاحظات', icon: MessageSquarePlus },
];

const REPO_STATE_AR: Record<string, string> = {
  Synchronisé: 'متزامن',
  Serveur: 'الخادم',
  Distant: 'عن بُعد',
  Conflit: 'تعارض',
  Divergence: 'تباعد',
};

export default function App() {
  const { lang } = useLanguage();
  const isAr = lang === 'ar';
  const [authChecking, setAuthChecking] = useState(true);
  const [sessionState, setSessionState] = useState<AuthSessionState>({
    authenticated: false,
    initialized: true,
    envManaged: false,
  });
  const [repos, setRepos] = useState<RepoStatusDetail[]>([]);
  const [deployments, setDeployments] = useState<PlatformDeploymentRecord[]>([]);
  const [githubStatus, setGithubStatus] = useState<GithubConfigStatus | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [repoSearch, setRepoSearch] = useState('');
  const [logs, setLogs] = useState<SyncLogEntry[]>([]);
  const [activeTab, setActiveTab] = useState<ActiveTab>('platforms');
  const [deploySubView, setDeploySubView] = useState<DeploySubView>('catalog');
  const [platformsSubView, setPlatformsSubView] = useState<PlatformsSubView>('probes');
  const [dockerSubView, setDockerSubView] = useState<DockerSubView>('containers');
  const [obsContainerId, setObsContainerId] = useState<string | null>(null);
  const [syncSubView, setSyncSubView] = useState<SyncSubView>('operations');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [hubRealtimeTick, setHubRealtimeTick] = useState(0);
  const [feedbackRealtimeTick, setFeedbackRealtimeTick] = useState(0);
  const [teamRealtimeTick, setTeamRealtimeTick] = useState(0);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [orgWizardOpen, setOrgWizardOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteModalTarget | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(true);
  const [feedbackContextTab, setFeedbackContextTab] = useState<string>('general');
  const [currentRoute, setCurrentRoute] = useState<'/' | '/presentation'>(() =>
    typeof window !== 'undefined' &&
    window.location.pathname.replace(/\/+$/, '') === '/presentation'
      ? '/presentation'
      : '/'
  );
  const [pendingLaunchTarget, setPendingLaunchTarget] =
    useState<PresentationLaunchTarget | null>(null);

  useEffect(() => {
    const onPopState = () => {
      const next =
        window.location.pathname.replace(/\/+$/, '') === '/presentation' ? '/presentation' : '/';
      setCurrentRoute(next);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateRoute = useCallback((route: '/' | '/presentation') => {
    if (window.location.pathname.replace(/\/+$/, '') !== (route === '/' ? '' : route)) {
      window.history.pushState({}, '', route);
    }
    setCurrentRoute(route);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileDrawerOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawerOpen]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    setToasts([]);
  }, []);

  const pushToast = useCallback((input: ToastInput) => {
    const now = Date.now();
    const id = `${now}-${Math.random().toString(36).slice(2, 7)}`;
    const nextItem: ToastItem = {
      id,
      tone: input.tone || 'info',
      title: input.title || (input.tone === 'error' ? 'Erreur' : 'Notification'),
      message: input.message,
      detail: input.detail,
      durationMs: input.durationMs ?? (input.tone === 'error' ? 8000 : 4500),
      createdAt: now,
      action: input.action,
    };
    setToasts((prev) => {
      // Avoid spamming duplicate toast messages back-to-back
      const hasRecentDup = prev.some(
        (p) => p.message === nextItem.message && p.tone === nextItem.tone && now - p.createdAt < 1200
      );
      if (hasRecentDup) return prev;
      return [...prev.slice(-3), nextItem];
    });
  }, []);

  const notify = useCallback(
    (message: string, isError = false, overrides?: Partial<ToastInput>) => {
      pushToast(buildSmartToast(message, isError, isAr, overrides));
    },
    [isAr, pushToast]
  );

  useEffect(() => {
    if (!sessionState.authenticated) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sessionState.authenticated]);

  const checkSession = useCallback(async () => {
    try {
      const s = await api.getAuthSession();
      setSessionState(s);
      if (s.authenticated && s.role === 'backend-dev') {
        setActiveTab((prev) => (prev === 'platforms' || prev === 'team' ? 'deploy' : prev));
      } else if (s.authenticated && s.role === 'frontend-dev') {
        setActiveTab((prev) =>
          prev === 'platforms' || prev === 'team' || prev === 'deploy' || prev === 'docker'
            ? 'frontend-hub'
            : prev
        );
      }
    } catch {
      setSessionState({ authenticated: false, initialized: true, envManaged: false });
    } finally {
      setAuthChecking(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSessionState((prev) => {
        if (prev.authenticated) {
          pushToast({
            tone: 'warning',
            title: isAr ? 'انتهت الجلسة' : 'Session expirée',
            message: isAr
              ? 'يرجى إعادة تسجيل الدخول لمواصلة العمل.'
              : 'Votre session a expiré. Veuillez vous reconnecter.',
            durationMs: 7000,
          });
        }
        return {
          ...prev,
          authenticated: false,
          initialized: true,
          username: undefined,
          role: undefined,
          displayName: undefined,
        };
      });
    });
    void checkSession();
    return () => setUnauthorizedHandler(null);
  }, [checkSession, isAr, pushToast]);

  const refreshAll = useCallback(async () => {
    if (!sessionState.authenticated) return;
    try {
      const canReadGhStatus = sessionState.role !== 'frontend-dev';
      const [{ repos: repoList }, { logs: logList }, depRes, ghRes] = await Promise.all([
        api.listRepos(),
        api.getLogs(),
        api.listDeployments().catch(() => ({ deployments: [] as PlatformDeploymentRecord[] })),
        canReadGhStatus ? api.getGithubStatus().catch(() => null) : Promise.resolve(null),
      ]);
      setRepos(repoList);
      setLogs(logList);
      setDeployments(depRes.deployments);
      if (ghRes) setGithubStatus(ghRes);
      setSelectedId((prev) => {
        if (prev && repoList.some((r) => r.repo.id === prev)) return prev;
        return repoList[0]?.repo.id || '';
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur chargement des dépôts', true);
    } finally {
      setLoading(false);
    }
  }, [notify, sessionState.authenticated, sessionState.role]);

  const handleRealtimeEvent = useCallback(
    (event: RealtimeEvent) => {
      const isRemote =
        !event.actor ||
        !sessionState.username ||
        event.actor.toLowerCase() !== sessionState.username.toLowerCase();

      if (event.type === 'frontend-hub:updated') {
        setHubRealtimeTick((n) => n + 1);
        if (isRemote && event.summary) {
          pushToast({
            tone: 'info',
            title: isAr
              ? `تحديث فوري · ${event.actorDisplayName || event.actor || 'فريق'}`
              : `Sync temps réel · ${event.actorDisplayName || event.actor || 'Équipe'}`,
            message: event.summary,
            durationMs: 3600,
          });
        }
      } else if (event.type === 'feedback:updated') {
        setFeedbackRealtimeTick((n) => n + 1);
        if (isRemote && event.summary) {
          pushToast({
            tone: 'info',
            title: isAr ? 'ملاحظات الفريق' : 'Feedback équipe',
            message: event.summary,
            durationMs: 3600,
          });
        }
      } else if (event.type === 'team:updated') {
        setTeamRealtimeTick((n) => n + 1);
      } else if (event.type === 'repos:updated' || event.type === 'deployments:updated') {
        void refreshAll();
        if (isRemote && event.summary) {
          pushToast({
            tone: 'info',
            title: isAr ? 'تحديث المستودع' : 'Mise à jour live',
            message: event.summary,
            durationMs: 3800,
          });
        }
      }
    },
    [isAr, pushToast, refreshAll, sessionState.username]
  );

  const { connected: realtimeConnected, onlineOperators } = useRealtimeSync({
    enabled: sessionState.authenticated,
    onEvent: handleRealtimeEvent,
  });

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
    pushToast({
      tone: 'info',
      title: isAr ? 'تم تسجيل الخروج' : 'Déconnexion effectuée',
      message: isAr
        ? 'تم إنهاء جلستك بأمان.'
        : 'Votre session a été fermée en toute sécurité.',
      durationMs: 3500,
    });
  };

  const userRole: OperatorRole = sessionState.role || 'secops-lead';
  const isSecOpsLead = userRole === 'secops-lead';
  const isFrontendDev = userRole === 'frontend-dev';
  const visibleNavItems = NAV_ITEMS.filter((item) => {
    if (item.secOpsOnly && !isSecOpsLead) return false;
    if (item.hideForFrontend && isFrontendDev) return false;
    return true;
  });

  useEffect(() => {
    if (!sessionState.authenticated) return;
    if (!isSecOpsLead && (activeTab === 'platforms' || activeTab === 'team')) {
      setActiveTab(isFrontendDev ? 'frontend-hub' : 'deploy');
    } else if (isFrontendDev && (activeTab === 'deploy' || activeTab === 'docker')) {
      setActiveTab('frontend-hub');
    }
  }, [activeTab, isFrontendDev, isSecOpsLead, sessionState.authenticated]);

  const activeRepo = repos.find((r) => r.repo.id === selectedId) || repos[0] || null;

  useEffect(() => {
    if (
      !sessionState.authenticated ||
      isFrontendDev ||
      !activeRepo ||
      !activeRepo.repo.policy.driftIntervalMinutes
    ) {
      return;
    }
    const ms = activeRepo.repo.policy.driftIntervalMinutes * 60 * 1000;
    const timer = setInterval(() => {
      void api.fetchRepo(activeRepo.repo.id).then(() => refreshAll()).catch(() => {});
    }, ms);
    return () => clearInterval(timer);
  }, [
    sessionState.authenticated,
    isFrontendDev,
    activeRepo?.repo.id,
    activeRepo?.repo.policy.driftIntervalMinutes,
    refreshAll,
  ]);

  const runAction = async (label: string, fn: () => Promise<string | void>) => {
    setBusyAction(label);
    try {
      const msg = await fn();
      await refreshAll();
      if (msg) notify(msg, false);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : isAr ? 'فشلت العملية.' : 'Opération échouée';
      notify(errMsg, true);
      await refreshAll();
    } finally {
      setBusyAction(null);
    }
  };

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      pushToast({
        tone: 'info',
        title: isAr ? 'المظهر' : 'Apparence',
        message: next
          ? isAr
            ? 'تم تفعيل الوضع الداكن.'
            : 'Thème sombre activé.'
          : isAr
          ? 'تم تفعيل الوضع الفاتح.'
          : 'Thème clair activé.',
        durationMs: 2400,
      });
      return next;
    });
  }, [isAr, pushToast]);

  const commandPaletteItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [];

    if (!isFrontendDev) {
      items.push({
        id: 'act-new-repo',
        group: 'actions',
        label: isAr ? 'مشروع جديد / استنساخ مستودع' : 'Nouveau projet / Ajouter un dépôt',
        description: isAr ? 'ربط مشروع محلي أو مستودع GitHub' : 'Créer ou lier un dépôt Git à la console',
        keywords: 'repo add create clone new projet dépôt',
        icon: Plus,
        onSelect: () => setAddModalOpen(true),
      });
      if (activeRepo) {
        items.push({
          id: 'act-sync',
          group: 'actions',
          label: isAr ? `مزامنة ${activeRepo.repo.name}` : `Synchroniser ${activeRepo.repo.name}`,
          description: isAr ? 'Pull & Push فوري مع GitHub' : 'Exécuter Pull & Push sur le projet actif',
          keywords: 'sync git pull push fetch synchroniser',
          icon: ArrowLeftRight,
          onSelect: () => {
            void runAction('sync', async () => {
              const res = await api.sync(activeRepo.repo.id);
              return res.message;
            });
          },
        });
      }
      if (isSecOpsLead) {
        items.push({
          id: 'act-org-wizard',
          group: 'actions',
          label: isAr ? 'ربط منظمة GitHub' : 'Assistant Org GitHub',
          description: githubStatus?.defaultOrg
            ? `@${githubStatus.defaultOrg}`
            : isAr
            ? 'إعداد سريع للمنظمة المحلية'
            : 'Configurer et lier une organisation GitHub',
          keywords: 'github org wizard organisation lier token app',
          icon: Building2,
          onSelect: () => setOrgWizardOpen(true),
        });
      }
    }

    items.push(
      {
        id: 'act-refresh',
        group: 'actions',
        label: isAr ? 'تحديث البيانات' : 'Actualiser les données',
        description: isAr ? 'إعادة جلب المشاريع والسجلات' : 'Recharger les dépôts, déploiements et journaux',
        keywords: 'refresh reload actualiser recharger',
        icon: Activity,
        onSelect: () => {
          void refreshAll().then(() =>
            pushToast({
              tone: 'success',
              title: isAr ? 'تم التحديث' : 'Actualisé',
              message: isAr ? 'تم تحديث بيانات المنصة.' : 'Les données de la console sont à jour.',
              durationMs: 2600,
            })
          );
        },
      },
      {
        id: 'act-pdf',
        group: 'actions',
        label: isAr ? 'تحميل دليل المنصة PDF' : 'Télécharger la documentation PDF',
        description: isAr ? 'توثيق كامل للمنصة' : 'Guide complet de la plateforme Cellule Numérisation',
        keywords: 'pdf docs documentation guide export',
        icon: FileDown,
        onSelect: () => {
          void runAction('pdf-docs', async () => {
            await api.downloadPlatformDocsPdf();
            return isAr
              ? 'تم تحميل التوثيق الكامل للمنصة بصيغة PDF.'
              : 'Documentation complète de la plateforme (PDF) téléchargée.';
          });
        },
      },
      {
        id: 'act-theme',
        group: 'actions',
        label: darkMode
          ? isAr
            ? 'التبديل إلى الوضع الفاتح'
            : 'Passer en thème clair'
          : isAr
          ? 'التبديل إلى الوضع الداكن'
          : 'Passer en thème sombre',
        keywords: 'theme dark light mode clair sombre apparence',
        icon: darkMode ? Sun : Moon,
        onSelect: toggleDarkMode,
      },
      {
        id: 'act-presentation',
        group: 'actions',
        label: isAr ? 'فتح العرض التقديمي' : 'Ouvrir la présentation',
        description: isAr ? 'عرض شامل لميزات المنصة' : 'Page de présentation de la plateforme',
        keywords: 'presentation demo showcase عرض',
        icon: Presentation,
        onSelect: () => navigateRoute('/presentation'),
      },
      {
        id: 'act-logout',
        group: 'actions',
        label: isAr ? 'تسجيل الخروج' : 'Se déconnecter',
        keywords: 'logout quit exit deconnexion sortir',
        icon: LogOut,
        onSelect: () => void handleLogout(),
      }
    );

    // Navigation items strictly respecting user role
    for (const nav of visibleNavItems) {
      items.push({
        id: `nav-${nav.key}`,
        group: 'navigation',
        label: isAr ? nav.labelAr : nav.labelFr,
        description: isAr ? 'الانتقال إلى هذا القسم' : `Ouvrir l’espace ${nav.labelFr}`,
        keywords: `${nav.key} ${nav.labelFr} ${nav.labelAr}`,
        icon: nav.icon,
        onSelect: () => {
          if (nav.key === 'feedback' && activeTab !== 'feedback') {
            setFeedbackContextTab(activeTab);
          }
          setActiveTab(nav.key);
        },
      });
    }

    // Projects
    for (const r of repos) {
      items.push({
        id: `repo-${r.repo.id}`,
        group: 'projects',
        label: r.repo.name,
        description: `${r.currentBranch} · ${r.stateLabel}`,
        keywords: `${r.repo.name} ${r.repo.id} ${r.repo.githubOwnerRepo || ''}`,
        icon: FolderGit2,
        onSelect: () => {
          setSelectedId(r.repo.id);
          if (isFrontendDev) setActiveTab('frontend-hub');
          pushToast({
            tone: 'info',
            title: isAr ? 'المشروع النشط' : 'Projet sélectionné',
            message: r.repo.name,
            durationMs: 2200,
          });
        },
      });
    }

    return items;
  }, [
    activeRepo,
    activeTab,
    darkMode,
    githubStatus?.defaultOrg,
    isAr,
    isFrontendDev,
    isSecOpsLead,
    navigateRoute,
    pushToast,
    refreshAll,
    repos,
    toggleDarkMode,
    visibleNavItems,
  ]);

  const applyLaunchTarget = useCallback(
    (target: PresentationLaunchTarget, role: OperatorRole) => {
      if (target.secOpsOnly && role !== 'secops-lead') {
        setActiveTab('deploy');
        setDeploySubView('catalog');
        notify(
          isAr
            ? `قسم « ${target.launchLabel} » مخصّص لمسؤول SecOps.`
            : `L'espace « ${target.launchLabel} » est réservé au Responsable SecOps.`,
          true
        );
        return;
      }
      setActiveTab(target.tab);
      if (target.deploySubView) setDeploySubView(target.deploySubView);
      if (target.platformsSubView) setPlatformsSubView(target.platformsSubView);
      if (target.dockerSubView) setDockerSubView(target.dockerSubView);
      if (target.syncSubView) setSyncSubView(target.syncSubView);
      notify(
        isAr
          ? `تم فتح القسم: ${target.launchLabel}`
          : `Espace ouvert : ${target.launchLabel}`
      );
    },
    [isAr, notify]
  );

  const handleLaunchFromPresentation = useCallback(
    (target: PresentationLaunchTarget) => {
      if (sessionState.authenticated) {
        navigateRoute('/');
        applyLaunchTarget(target, sessionState.role || 'secops-lead');
      } else {
        setPendingLaunchTarget(target);
        navigateRoute('/');
      }
    },
    [applyLaunchTarget, navigateRoute, sessionState.authenticated, sessionState.role]
  );

  if (currentRoute === '/presentation') {
    return (
      <PublicPresentationPage
        isAuthenticated={sessionState.authenticated}
        onOpenConsole={() => navigateRoute('/')}
        onLaunchFeature={handleLaunchFromPresentation}
      />
    );
  }

  if (authChecking) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#06090F] text-slate-500 dark:text-slate-400 text-sm font-mono">
        {isAr ? 'جاري تهيئة الجلسة...' : 'Initialisation de la session...'}
      </div>
    );
  }

  if (!sessionState.authenticated) {
    return (
      <LoginView
        sessionState={sessionState}
        darkMode={darkMode}
        onToggleDarkMode={toggleDarkMode}
        onOpenPresentation={() => navigateRoute('/presentation')}
        pendingLaunchLabel={pendingLaunchTarget?.launchLabel || null}
        onAuthenticated={({ username, role, displayName }) => {
          setSessionState((prev) => ({
            ...prev,
            authenticated: true,
            initialized: true,
            username,
            role,
            displayName,
          }));
          if (pendingLaunchTarget) {
            applyLaunchTarget(pendingLaunchTarget, role);
            setPendingLaunchTarget(null);
          } else {
            setActiveTab(
              role === 'frontend-dev'
                ? 'frontend-hub'
                : role === 'backend-dev'
                ? 'deploy'
                : 'platforms'
            );
            setDeploySubView('catalog');
          }
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900 dark:bg-[#06090F] dark:text-slate-100">
      {/* Left Sidebar (260px, sticky on desktop >= lg) */}
      <aside className="hidden lg:flex lg:sticky lg:top-0 lg:h-screen w-[260px] shrink-0 flex-col border-e border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D]">
        <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800/90 flex items-center gap-3">
          <div className="flex items-center justify-center w-9 h-9 rounded-lg bg-white border border-slate-200 dark:border-slate-700/80 p-0.5 shrink-0">
            <img
              src="/assets/aistudio/image_3c51aca1.png"
              alt={isAr ? 'شعار ولاية الجزائر' : "Emblème de la Wilaya d'Alger"}
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap truncate">
              <TechTerm>SecOps &amp; Git Sync</TechTerm>
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
              {isAr
                ? 'الخلية التقنية · ولاية الجزائر'
                : "Cellule Tech. · Wilaya d'Alger"}
            </div>
          </div>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              {isAr ? `المشاريع (${repos.length})` : `Projets (${repos.length})`}
            </span>
            {!isFrontendDev && (
              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold rounded-md text-cyan-600 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-500/10 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {isAr ? 'إضافة' : 'Ajouter'}
              </button>
            )}
          </div>

          {repos.length > 4 && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={repoSearch}
                onChange={(e) => setRepoSearch(e.target.value)}
                placeholder={isAr ? 'تصفية المشاريع...' : 'Filtrer les projets...'}
                className="w-full ps-8 pe-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-200"
              />
            </div>
          )}

          <div className="space-y-1.5">
            {repos
              .filter((item) => {
                const q = repoSearch.trim().toLowerCase();
                if (!q) return true;
                return (
                  item.repo.name.toLowerCase().includes(q) ||
                  item.repo.id.toLowerCase().includes(q) ||
                  (item.repo.githubOwnerRepo || '').toLowerCase().includes(q)
                );
              })
              .map((item) => {
                const isSelected = activeRepo?.repo.id === item.repo.id;
                const stateTone =
                  item.stateLabel === 'Synchronisé'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : item.stateLabel === 'Conflit' || item.stateLabel === 'Divergence'
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-amber-600 dark:text-amber-400';
                const displayState = isAr
                  ? REPO_STATE_AR[item.stateLabel] || item.stateLabel
                  : item.stateLabel;
                const linkedDeps = deployments.filter((d) => d.repoId === item.repo.id);
                return (
                  <div
                    key={item.repo.id}
                    className={`group flex items-center gap-1 rounded-lg border transition-colors ${
                      isSelected
                        ? 'border-cyan-500/40 bg-cyan-50/80 dark:bg-cyan-950/30 text-slate-900 dark:text-slate-100'
                        : 'border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/40 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.repo.id)}
                      className="flex-1 min-w-0 text-start px-3 py-2.5 cursor-pointer"
                    >
                      <div className="flex items-center gap-2">
                        <FolderGit2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                        <span className="text-xs font-semibold truncate">{item.repo.name}</span>
                      </div>
                      <div className="mt-1 ps-6 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums truncate">
                        <TechTerm mono>{item.currentBranch}</TechTerm>
                        <span aria-hidden="true">·</span>
                        <TechTerm mono>{`+${item.ahead}/-${item.behind}`}</TechTerm>
                        <span aria-hidden="true">·</span>
                        <span className={stateTone}>{displayState}</span>
                      </div>
                    </button>
                    {!isFrontendDev && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDeleteTarget({
                            mode: 'repo',
                            repo: item,
                            linkedDeployments: linkedDeps,
                          });
                        }}
                        title={isAr ? `حذف ${item.repo.name}` : `Supprimer ${item.repo.name}`}
                        aria-label={isAr ? `حذف ${item.repo.name}` : `Supprimer ${item.repo.name}`}
                        className="me-1.5 inline-flex items-center justify-center w-7 h-7 rounded-md text-slate-400 opacity-70 group-hover:opacity-100 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors shrink-0 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-1">
            <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
              {isAr ? 'اختصارات سريعة' : 'Accès rapides'}
            </div>
            {[
              ...(isSecOpsLead
                ? [
                    {
                      label: isAr
                        ? githubStatus?.defaultOrg
                          ? `منظمة GitHub (@${githubStatus.defaultOrg})`
                          : 'ربط منظمة GitHub'
                        : githubStatus?.defaultOrg
                        ? `Org GitHub (@${githubStatus.defaultOrg})`
                        : 'Lier Org GitHub',
                      icon: Building2,
                      active: orgWizardOpen,
                      onClick: () => setOrgWizardOpen(true),
                    },
                  ]
                : []),
              {
                label: isAr ? 'مركز API والواجهة' : 'Frontend Hub & API',
                icon: LayoutTemplate,
                active: activeTab === 'frontend-hub',
                onClick: () => setActiveTab('frontend-hub'),
              },
              ...(!isFrontendDev
                ? [
                    {
                      label: isAr ? 'النشر الفوري 1-Clic' : 'Déploiement 1-Clic',
                      icon: Rocket,
                      active: activeTab === 'deploy' && deploySubView === 'catalog',
                      onClick: () => {
                        setActiveTab('deploy');
                        setDeploySubView('catalog');
                      },
                    },
                    {
                      label: isAr ? 'مسار E2E & SecOps' : 'Pipeline E2E & SecOps',
                      icon: Shield,
                      active: activeTab === 'deploy' && deploySubView === 'secops',
                      onClick: () => {
                        setActiveTab('deploy');
                        setDeploySubView('secops');
                      },
                    },
                    {
                      label: isAr ? 'CI/CD ومعاينات PR' : 'CI/CD & Previews PR',
                      icon: GitPullRequest,
                      active: activeTab === 'deploy' && deploySubView === 'cicd',
                      onClick: () => {
                        setActiveTab('deploy');
                        setDeploySubView('cicd');
                      },
                    },
                    {
                      label: isAr ? 'خزينة .env والأسرار' : 'Coffre .env & Secrets',
                      icon: Lock,
                      active: activeTab === 'deploy' && deploySubView === 'vault',
                      onClick: () => {
                        setActiveTab('deploy');
                        setDeploySubView('vault');
                      },
                    },
                  ]
                : [
                    {
                      label: isAr ? 'تصفح الملفات (قراءة)' : 'Fichiers projet (lecture)',
                      icon: FileCode2,
                      active: activeTab === 'sync',
                      onClick: () => {
                        setActiveTab('sync');
                        setSyncSubView('files');
                      },
                    },
                  ]),
              ...(isSecOpsLead
                ? [
                    {
                      label: isAr ? 'Nginx، SSL وجدار الحماية' : 'Nginx, SSL & Pare-feu',
                      icon: Flame,
                      active: activeTab === 'platforms' && platformsSubView === 'infra',
                      onClick: () => {
                        setActiveTab('platforms');
                        setPlatformsSubView('infra');
                      },
                    },
                  ]
                : []),
              ...(!isFrontendDev
                ? [
                    {
                      label: isAr ? 'المراقبة و Shell' : 'Observabilité & Shell',
                      icon: Cpu,
                      active: activeTab === 'docker' && dockerSubView === 'observability',
                      onClick: () => {
                        setActiveTab('docker');
                        setDockerSubView('observability');
                      },
                    },
                    {
                      label: isAr ? 'DB، الترحيل و SQL' : 'DB, Migrations & SQL',
                      icon: Database,
                      active: activeTab === 'docker' && dockerSubView === 'db',
                      onClick: () => {
                        setActiveTab('docker');
                        setDockerSubView('db');
                      },
                    },
                  ]
                : []),
              ...(isSecOpsLead
                ? [
                    {
                      label: isAr ? 'SLA وتقارير PDF' : 'SLA & Rapports PDF',
                      icon: Activity,
                      active: activeTab === 'platforms' && platformsSubView === 'sla',
                      onClick: () => {
                        setActiveTab('platforms');
                        setPlatformsSubView('sla');
                      },
                    },
                  ]
                : []),
              {
                label: isAr ? 'العرض التقديمي للمنصة' : 'Présentation Plateforme',
                icon: Presentation,
                active: false,
                onClick: () => navigateRoute('/presentation'),
              },
            ].map((shortcut) => {
              const Icon = shortcut.icon;
              return (
                <button
                  key={shortcut.label}
                  type="button"
                  onClick={shortcut.onClick}
                  className={`w-full flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    shortcut.active
                      ? 'bg-cyan-50/80 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
                  <span className="truncate">
                    <TechText text={shortcut.label} />
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800/90 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                {sessionState.displayName || sessionState.username || (isAr ? 'المشرف' : 'Opérateur')}
              </div>
              <div
                className={`text-[11px] font-mono truncate ${
                  isFrontendDev
                    ? 'text-violet-600 dark:text-violet-400'
                    : 'text-cyan-600 dark:text-cyan-400'
                }`}
              >
                {isSecOpsLead ? (
                  isAr ? (
                    <TechText text="مسؤول SecOps" />
                  ) : (
                    'Responsable SecOps'
                  )
                ) : isFrontendDev ? (
                  isAr ? (
                    <TechText text="مطور Frontend" />
                  ) : (
                    'Développeur Frontend'
                  )
                ) : isAr ? (
                  <TechText text="مطور Backend" />
                ) : (
                  'Développeur Backend'
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={toggleDarkMode}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700/80 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
              {darkMode ? (isAr ? 'فاتح' : 'Clair') : isAr ? 'داكن' : 'Sombre'}
            </button>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {isAr ? 'لغة الواجهة' : 'Langue'}
            </span>
            <LanguageToggle variant="adaptive" />
          </div>
          {onlineOperators.length > 0 && (
            <div
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-[11px] text-slate-600 dark:text-slate-300"
              title={onlineOperators
                .map((u) => `${u.displayName} (${u.role})`)
                .join(' · ')}
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <Users className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="tabular-nums font-medium truncate">
                  {isAr
                    ? `${onlineOperators.length} متصل الآن`
                    : `${onlineOperators.length} en ligne${realtimeConnected ? '' : ' (sync)'}`}
                </span>
              </span>
              <span className="text-[10px] font-mono text-slate-400 truncate max-w-[100px]">
                {onlineOperators.slice(0, 2).map((u) => u.username).join(', ')}
              </span>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => navigateRoute('/presentation')}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border border-cyan-500/30 bg-cyan-50/50 dark:bg-cyan-950/20 hover:bg-cyan-50 dark:hover:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 transition-colors cursor-pointer"
            >
              <Presentation className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{isAr ? 'العرض' : 'Présentation'}</span>
            </button>
            <button
              type="button"
              disabled={busyAction === 'pdf-docs'}
              onClick={() =>
                runAction('pdf-docs', async () => {
                  await api.downloadPlatformDocsPdf();
                  return isAr
                    ? 'تم تحميل التوثيق الكامل للمنصة بصيغة PDF.'
                    : 'Documentation complète de la plateforme (PDF) téléchargée.';
                })
              }
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border border-cyan-500/30 bg-cyan-50/50 dark:bg-cyan-950/20 hover:bg-cyan-50 dark:hover:bg-cyan-950/40 text-cyan-700 dark:text-cyan-300 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {busyAction === 'pdf-docs' ? (
                  'PDF...'
                ) : isAr ? (
                  <TechText text="دليل PDF" />
                ) : (
                  'Docs PDF'
                )}
              </span>
            </button>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700/80 hover:bg-slate-100 dark:hover:bg-slate-800/70 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            {isAr ? 'تسجيل الخروج' : 'Déconnexion'}
          </button>
          <div className="pt-1 text-[10px] font-mono text-slate-400 dark:text-slate-500 text-center leading-snug">
            {isAr ? (
              <>
                الخلية التقنية للرقمنة
                <br />
                ولاية الجزائر
              </>
            ) : (
              <>
                Cellule Technique de Numérisation
                <br />
                Wilaya d&apos;Alger
              </>
            )}
          </div>
        </div>
      </aside>

      {/* Slide-Over Mobile & Tablet Navigation Drawer */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'قائمة التنقل' : 'Menu de navigation'}
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileDrawerOpen(false)}
          />
          <aside className="relative w-[min(86vw,320px)] max-w-full h-full flex flex-col bg-white dark:bg-[#0C121D] border-e border-slate-200 dark:border-slate-800 shadow-2xl">
            <div className="h-14 px-4 border-b border-slate-200 dark:border-slate-800/90 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-white border border-slate-200 dark:border-slate-700/80 p-0.5 shrink-0">
                  <img
                    src="/assets/aistudio/image_3c51aca1.png"
                    alt={isAr ? 'شعار ولاية الجزائر' : "Emblème de la Wilaya d'Alger"}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                    <TechTerm>SecOps &amp; Git Sync</TechTerm>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                    {isAr ? 'ولاية الجزائر' : "Wilaya d'Alger"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label={isAr ? 'إغلاق القائمة' : 'Fermer le menu'}
                className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              {/* Primary sections */}
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1 mb-1.5">
                  {isAr ? 'الأقسام الرئيسية' : 'Espaces Principaux'}
                </div>
                {visibleNavItems.map(({ key, labelFr, labelAr, icon: Icon }) => {
                  const isActive = activeTab === key;
                  const label = isAr ? labelAr : labelFr;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        if (key === 'feedback' && activeTab !== 'feedback') {
                          setFeedbackContextTab(activeTab);
                        }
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
                      <span>
                        <TechText text={label} />
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Deployed projects selector */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {isAr ? `المشاريع (${repos.length})` : `Projets (${repos.length})`}
                  </span>
                  {!isFrontendDev && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileDrawerOpen(false);
                        setAddModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md text-cyan-600 dark:text-cyan-400 hover:bg-cyan-50 dark:hover:bg-cyan-500/10 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {isAr ? 'إضافة' : 'Ajouter'}
                    </button>
                  )}
                </div>
                <div className="space-y-1">
                  {repos.map((item) => {
                    const isSelected = activeRepo?.repo.id === item.repo.id;
                    const linkedDeps = deployments.filter((d) => d.repoId === item.repo.id);
                    return (
                      <div
                        key={item.repo.id}
                        className={`flex items-center gap-1 rounded-lg border transition-colors ${
                          isSelected
                            ? 'border-cyan-500/40 bg-cyan-50/80 dark:bg-cyan-950/30 text-slate-900 dark:text-slate-100'
                            : 'border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800/40 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedId(item.repo.id);
                            setMobileDrawerOpen(false);
                          }}
                          className="flex-1 min-w-0 text-start px-3 py-2.5 cursor-pointer"
                        >
                          <div className="flex items-center gap-2">
                            <FolderGit2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                            <span className="text-xs font-semibold truncate">{item.repo.name}</span>
                          </div>
                          <div className="mt-1 ps-6 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate tabular-nums">
                            <TechTerm mono>
                              {item.repo.workspacePath || `.git-sync-workspaces/${item.repo.workspaceFolder}`}
                            </TechTerm>
                          </div>
                        </button>
                        {!isFrontendDev && (
                          <button
                            type="button"
                            onClick={() => {
                              setMobileDrawerOpen(false);
                              setDeleteTarget({
                                mode: 'repo',
                                repo: item,
                                linkedDeployments: linkedDeps,
                              });
                            }}
                            aria-label={isAr ? `حذف ${item.repo.name}` : `Supprimer ${item.repo.name}`}
                            className="me-1.5 inline-flex items-center justify-center w-8 h-8 rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Quick shortcuts */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 px-1 mb-1.5">
                  {isAr ? 'اختصارات سريعة' : 'Accès rapides'}
                </div>
                {[
                  ...(isSecOpsLead
                    ? [
                        {
                          label: isAr
                            ? githubStatus?.defaultOrg
                              ? `منظمة GitHub (@${githubStatus.defaultOrg})`
                              : 'ربط منظمة GitHub'
                            : githubStatus?.defaultOrg
                            ? `Org GitHub (@${githubStatus.defaultOrg})`
                            : 'Lier Org GitHub',
                          icon: Building2,
                          action: () => setOrgWizardOpen(true),
                        },
                      ]
                    : []),
                  {
                    label: isAr ? 'مركز API والواجهة' : 'Frontend Hub & API',
                    icon: LayoutTemplate,
                    action: () => setActiveTab('frontend-hub'),
                  },
                  ...(!isFrontendDev
                    ? [
                        {
                          label: isAr ? 'النشر الفوري 1-Clic' : 'Déploiement 1-Clic',
                          icon: Rocket,
                          action: () => {
                            setActiveTab('deploy');
                            setDeploySubView('catalog');
                          },
                        },
                        {
                          label: isAr ? 'CI/CD ومعاينات PR' : 'CI/CD & Previews PR',
                          icon: GitPullRequest,
                          action: () => {
                            setActiveTab('deploy');
                            setDeploySubView('cicd');
                          },
                        },
                        {
                          label: isAr ? 'خزينة .env والأسرار' : 'Coffre .env & Secrets',
                          icon: Lock,
                          action: () => {
                            setActiveTab('deploy');
                            setDeploySubView('vault');
                          },
                        },
                      ]
                    : []),
                  ...(isSecOpsLead
                    ? [
                        {
                          label: isAr ? 'Nginx، SSL وجدار الحماية' : 'Nginx, SSL & Pare-feu',
                          icon: Flame,
                          action: () => {
                            setActiveTab('platforms');
                            setPlatformsSubView('infra');
                          },
                        },
                      ]
                    : []),
                  ...(!isFrontendDev
                    ? [
                        {
                          label: isAr ? 'المراقبة و Shell' : 'Observabilité & Shell',
                          icon: Cpu,
                          action: () => {
                            setActiveTab('docker');
                            setDockerSubView('observability');
                          },
                        },
                        {
                          label: isAr ? 'DB، الترحيل و SQL' : 'DB, Migrations & SQL',
                          icon: Database,
                          action: () => {
                            setActiveTab('docker');
                            setDockerSubView('db');
                          },
                        },
                      ]
                    : []),
                  {
                    label: isAr ? 'العرض التقديمي للمنصة' : 'Présentation Plateforme',
                    icon: Presentation,
                    action: () => {
                      navigateRoute('/presentation');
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
                      <span className="truncate">
                        <TechText text={item.label} />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-4 border-t border-slate-200 dark:border-slate-800/90 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {sessionState.displayName || sessionState.username || (isAr ? 'المشرف' : 'Opérateur')}
                  </div>
                  <div
                    className={`text-[11px] font-mono truncate ${
                      isFrontendDev
                        ? 'text-violet-600 dark:text-violet-400'
                        : 'text-cyan-600 dark:text-cyan-400'
                    }`}
                  >
                    {isSecOpsLead ? (
                      isAr ? (
                        <TechText text="مسؤول SecOps" />
                      ) : (
                        'Responsable SecOps'
                      )
                    ) : isFrontendDev ? (
                      isAr ? (
                        <TechText text="مطور Frontend" />
                      ) : (
                        'Développeur Frontend'
                      )
                    ) : isAr ? (
                      <TechText text="مطور Backend" />
                    ) : (
                      'Développeur Backend'
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={toggleDarkMode}
                  className="inline-flex items-center gap-1.5 px-3 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
                  {darkMode ? (isAr ? 'فاتح' : 'Clair') : isAr ? 'داكن' : 'Sombre'}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {isAr ? 'لغة الواجهة' : 'Langue'}
                </span>
                <LanguageToggle variant="adaptive" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busyAction === 'pdf-docs'}
                  onClick={() => {
                    setMobileDrawerOpen(false);
                    void runAction('pdf-docs', async () => {
                      await api.downloadPlatformDocsPdf();
                      return isAr
                        ? 'تم تحميل التوثيق الكامل للمنصة بصيغة PDF.'
                        : 'Documentation complète de la plateforme (PDF) téléchargée.';
                    });
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 min-h-[40px] text-xs font-semibold rounded-lg border border-cyan-500/30 bg-cyan-50/50 dark:bg-cyan-950/20 text-cyan-700 dark:text-cyan-300 cursor-pointer"
                >
                  <FileDown className="w-3.5 h-3.5 shrink-0" />
                  <span>{isAr ? <TechText text="دليل PDF" /> : 'Docs PDF'}</span>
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
                  <span>{isAr ? 'خروج' : 'Quitter'}</span>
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
                aria-label={isAr ? 'فتح قائمة التنقل' : 'Ouvrir le menu de navigation'}
                className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#06090F] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors shrink-0 cursor-pointer"
              >
                <Menu className="w-4 h-4" />
              </button>
              <div className="lg:hidden flex items-center justify-center w-8 h-8 rounded-lg bg-white border border-slate-200 dark:border-slate-700/80 p-0.5 shrink-0">
                <img
                  src="/assets/aistudio/image_3c51aca1.png"
                  alt={isAr ? 'شعار ولاية الجزائر' : "Emblème de la Wilaya d'Alger"}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="flex items-center gap-1.5 text-sm font-medium text-slate-500 dark:text-slate-400 min-w-0">
                <Server className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 hidden sm:block shrink-0" />
                <span className="hidden sm:inline whitespace-nowrap">
                  {isAr ? 'ولاية الجزائر' : "Wilaya d'Alger"}
                </span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-600 hidden sm:block shrink-0 rtl:rotate-180" />
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(true)}
                  className="lg:pointer-events-none font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[140px] sm:max-w-[220px] text-start cursor-pointer lg:cursor-default"
                  title={activeRepo ? activeRepo.repo.workspacePath || activeRepo.repo.name : 'SecOps & Git Sync'}
                >
                  {activeRepo ? activeRepo.repo.name : <TechTerm>SecOps &amp; Git Sync</TechTerm>}
                </button>
              </div>
            </div>

            {/* Zone 2: Primary Navigation with Icons (Desktop >= lg) */}
            <nav
              aria-label={isAr ? 'التنقل الرئيسي' : 'Navigation principale'}
              className="hidden lg:flex items-center gap-1 h-16"
            >
              {visibleNavItems.map(({ key, labelFr, labelAr, icon: Icon }) => {
                const isActive = activeTab === key;
                const label = isAr ? labelAr : labelFr;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      if (key === 'feedback' && activeTab !== 'feedback') {
                        setFeedbackContextTab(activeTab);
                      }
                      setActiveTab(key);
                    }}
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
                      <span>
                        <TechText text={label} />
                      </span>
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

            {/* Zone 3: Quick Search (Ctrl+K) / Language / Theme Toggle + Primary CTA */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                aria-label={isAr ? 'بحث سريع' : 'Recherche rapide (Ctrl+K)'}
                title={isAr ? 'بحث سريع (Ctrl+K)' : 'Ouvrir la palette de commandes (Ctrl+K)'}
                className="inline-flex items-center gap-2 px-2.5 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-[#06090F] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:border-cyan-500/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="hidden xl:inline text-slate-500 dark:text-slate-400">
                  {isAr ? 'بحث...' : 'Actions...'}
                </span>
                <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400">
                  Ctrl K
                </kbd>
              </button>

              <div className="lg:hidden">
                <LanguageToggle variant="adaptive" />
              </div>

              <button
                type="button"
                onClick={toggleDarkMode}
                aria-label={
                  darkMode
                    ? isAr
                      ? 'التبديل إلى الوضع الفاتح'
                      : 'Passer en thème clair'
                    : isAr
                    ? 'التبديل إلى الوضع الداكن'
                    : 'Passer en thème sombre'
                }
                className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#06090F] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
              </button>

              {!isFrontendDev && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('deploy');
                    setDeploySubView('catalog');
                  }}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#06090F] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                  <span>{isAr ? 'مشروع جديد' : 'Nouveau projet'}</span>
                </button>
              )}

              {activeRepo && !isFrontendDev ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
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
                    {busyAction === 'sync'
                      ? isAr
                        ? 'جاري المزامنة...'
                        : 'Sync...'
                      : isAr
                      ? 'مزامنة'
                      : 'Synchroniser'}
                  </span>
                </button>
              ) : isFrontendDev ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('frontend-hub')}
                  className="inline-flex items-center gap-1.5 px-3 sm:px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LayoutTemplate className="w-3.5 h-3.5" />
                  <span>{isAr ? 'مركز API' : 'API & Front'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('deploy');
                    setDeploySubView('catalog');
                  }}
                  className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm shadow-cyan-950/30 transition-colors whitespace-nowrap shrink-0 cursor-pointer sm:hidden"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isAr ? 'جديد' : 'Projet'}</span>
                </button>
              )}
            </div>
          </div>
        </header>



        {/* Main Workspace Container */}
        <main className="flex-1 p-3 sm:p-5 lg:p-6 max-w-[1200px] w-full mx-auto">
          {loading ? (
            <div className="space-y-4">
              <div className="h-44 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse" />
              <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse" />
            </div>
          ) : activeTab === 'platforms' && isSecOpsLead ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-800/90 rounded-lg">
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
                  {isAr ? 'المجسات والتدقيق' : 'Sondes & Audit'}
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
                  {isAr ? <TechText text="Nginx، SSL وجدار الحماية" /> : 'Nginx, SSL & Pare-feu'}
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
                  {isAr ? <TechText text="SLA والتقارير الرسمية" /> : 'SLA & Rapports Officiels'}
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
          ) : activeTab === 'frontend-hub' ? (
            <FrontendSyncHubView
              repos={repos}
              activeRepoId={selectedId}
              userRole={userRole}
              currentUsername={sessionState.username}
              realtimeTick={hubRealtimeTick}
              onSelectRepo={setSelectedId}
              onNotify={notify}
            />
          ) : activeTab === 'deploy' && !isFrontendDev ? (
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
              defaultGithubOrg={githubStatus?.defaultOrg}
              onOpenOrgWizard={isSecOpsLead ? () => setOrgWizardOpen(true) : undefined}
            />
          ) : activeTab === 'team' && isSecOpsLead ? (
            <TeamManagementView
              currentUsername={sessionState.username}
              realtimeTick={teamRealtimeTick}
              onNotify={notify}
            />
          ) : activeTab === 'docker' && !isFrontendDev ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-800/90 rounded-lg">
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
                  {isAr ? <TechText text="استوديو Docker والحاويات" /> : 'Studio Docker & Conteneurs'}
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
                  {isAr ? <TechText text="المراقبة، Shell و API" /> : 'Observabilité, Shell & API'}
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
                  {isAr ? <TechText text="DB، الترحيل ووحدة التحكم" /> : 'DB, Migrations & Console'}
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
                  {isAr ? <TechText text="النسخ الاحتياطي لـ DB والأحجام" /> : 'Sauvegardes DB & Volumes'}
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
          ) : activeTab === 'feedback' ? (
            <FeedbackView
              userRole={userRole}
              currentUsername={sessionState.username}
              initialContextTab={feedbackContextTab}
              realtimeTick={feedbackRealtimeTick}
              onNotify={notify}
            />
          ) : !activeRepo ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-8 sm:p-10 space-y-6">
              <div className="text-center space-y-2 max-w-xl mx-auto">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-500/25 mx-auto">
                  <Rocket className="w-6 h-6 text-cyan-600 dark:text-cyan-400" />
                </div>
                <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                  {isAr
                    ? 'مرحباً بك في منصة الخلية التقنية للرقمنة'
                    : 'Bienvenue sur la plateforme — Cellule Technique de Numérisation'}
                </h2>
                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  {isSecOpsLead
                    ? isAr
                      ? 'ابدأ بربط منظمة GitHub ثم أنشئ مشاريعك مع الحماية الكاملة والمراقبة من لوحة واحدة.'
                      : 'Reliez votre organisation GitHub, puis créez, sécurisez et supervisez vos projets depuis un espace unique.'
                    : isAr
                    ? 'أنشئ مشروعك الأول وانشره مباشرة في منظمة الفريق دون أي إعدادات تقنية.'
                    : 'Créez votre premier projet et publiez-le directement dans l’organisation de l’équipe, sans aucune configuration technique.'}
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 max-w-3xl mx-auto">
                {(isSecOpsLead
                  ? [
                      {
                        step: '1',
                        title: isAr ? 'ربط منظمة GitHub' : 'Lier l’organisation GitHub',
                        desc: isAr
                          ? 'اربط المنظمة الافتراضية مرة واحدة عبر المعالج السريع.'
                          : 'Configurez l’organisation une seule fois via l’assistant rapide.',
                      },
                      {
                        step: '2',
                        title: isAr ? 'إنشاء ونشر مشروع' : 'Créer & déployer un projet',
                        desc: isAr
                          ? 'اختر القالب المناسب وانشره تلقائياً.'
                          : 'Choisissez une stack prête à l’emploi et publiez en 1 clic.',
                      },
                      {
                        step: '3',
                        title: isAr ? 'المراقبة والأمان' : 'Superviser & sécuriser',
                        desc: isAr
                          ? 'تابع الحالة وملفات Docker والنسخ الاحتياطي.'
                          : 'Suivez la disponibilité, Docker, SSL et les sauvegardes.',
                      },
                    ]
                  : [
                      {
                        step: '1',
                        title: isAr ? 'اختيار التقنية' : 'Choisir une stack',
                        desc: isAr
                          ? 'NestJS أو FastAPI أو Laravel أو Spring Boot جاهزة.'
                          : 'NestJS, FastAPI, Laravel ou Spring Boot prêtes à coder.',
                      },
                      {
                        step: '2',
                        title: isAr ? 'تسمية المشروع' : 'Nommer le projet',
                        desc: isAr
                          ? 'حدد الاسم والخصوصية فقط.'
                          : 'Indiquez simplement le nom et la visibilité (Privé / Public).',
                      },
                      {
                        step: '3',
                        title: isAr ? 'النشر المباشر' : 'Publier en 1 clic',
                        desc: isAr
                          ? 'يتم إنشاء المستودع في المنظمة تلقائياً.'
                          : 'Le dépôt est créé dans l’organisation automatiquement.',
                      },
                    ]
                ).map((item) => (
                  <div
                    key={item.step}
                    className="p-4 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-slate-50/70 dark:bg-[#06090F]"
                  >
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-cyan-600 text-white text-[11px] font-bold mb-2">
                      {item.step}
                    </span>
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                      {item.desc}
                    </p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3">
                {isSecOpsLead && !githubStatus?.defaultOrg && (
                  <button
                    type="button"
                    onClick={() => setOrgWizardOpen(true)}
                    className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-xs font-semibold rounded-lg border border-cyan-500/40 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-100 dark:hover:bg-cyan-950/50 cursor-pointer"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    {isAr ? 'ربط منظمة GitHub' : 'Lier l’organisation GitHub'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('deploy');
                    setDeploySubView('catalog');
                  }}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  {isAr ? 'إنشاء ونشر مشروع' : 'Créer & publier un projet'}
                </button>
                <button
                  type="button"
                  onClick={() => setAddModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {isAr
                    ? 'إضافة مشروع'
                    : isSecOpsLead
                    ? 'Connecter un dépôt Git'
                    : 'Ajouter un projet'}
                </button>
              </div>
            </div>
          ) : (
            <>
              {activeTab === 'sync' && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-800/90 rounded-lg">
                    {!isFrontendDev && (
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
                        {isAr ? 'المزامنة ثنائية الاتجاه' : 'Opérations Bidirectionnelles'}
                      </button>
                    )}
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
                      {isAr ? <TechText text="الملفات و Diff" /> : 'Fichiers & Diff'}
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
                      {isAr ? 'المسارات الذكية (6)' : 'Idées & Workflows (6)'}
                    </button>
                  </div>

                  {syncSubView === 'operations' && !isFrontendDev ? (
                    <SyncOverview
                      detail={activeRepo}
                      userRole={userRole}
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
                      onDeleteProject={() =>
                        setDeleteTarget({
                          mode: 'repo',
                          repo: activeRepo,
                          linkedDeployments: deployments.filter((d) => d.repoId === activeRepo.repo.id),
                        })
                      }
                    />
                  ) : syncSubView === 'files' || isFrontendDev ? (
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
                {isAr ? (
                  <>
                    أداة رسمية —{' '}
                    <strong className="font-semibold text-slate-700 dark:text-slate-300">
                      الخلية التقنية للرقمنة · ولاية الجزائر
                    </strong>
                  </>
                ) : (
                  <>
                    Outil officiel —{' '}
                    <strong className="font-semibold text-slate-700 dark:text-slate-300">
                      Cellule Technique de Numérisation · Wilaya d&apos;Alger
                    </strong>
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => navigateRoute('/presentation')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
              >
                <Presentation className="w-3.5 h-3.5" />
                <span>{isAr ? 'العرض التقديمي' : 'Présentation'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (activeTab !== 'feedback') setFeedbackContextTab(activeTab);
                  setActiveTab('feedback');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline cursor-pointer"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                <span>{isAr ? 'إرسال ملاحظة' : 'Donner un feedback'}</span>
              </button>
              <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                <TechTerm mono>SecOps &amp; Git Sync Console</TechTerm>
              </span>
            </div>
          </div>
        </footer>
      </div>

      <AddRepoModal
        open={addModalOpen}
        userRole={sessionState.role}
        onClose={() => setAddModalOpen(false)}
        onOpenOrgWizard={
          isSecOpsLead
            ? () => {
                setAddModalOpen(false);
                setOrgWizardOpen(true);
              }
            : undefined
        }
        onSubmit={async (payload) => {
          const { repo } = await api.addRepo(payload);
          await refreshAll();
          setSelectedId(repo.repo.id);
          notify(
            `Dépôt ${repo.repo.name} prêt dans ${repo.repo.workspacePath || `.git-sync-workspaces/${repo.repo.workspaceFolder}`}.`
          );
        }}
      />

      <GithubOrgWizardModal
        open={orgWizardOpen}
        userRole={sessionState.role}
        initialStatus={githubStatus}
        onClose={() => setOrgWizardOpen(false)}
        onLinked={refreshAll}
        onRepoCreated={async (repoId) => {
          await refreshAll();
          setSelectedId(repoId);
          setActiveTab('sync');
        }}
        onNotify={notify}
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
          onDeleteRepo={async () => {
            setSettingsOpen(false);
            setDeleteTarget({
              mode: 'repo',
              repo: activeRepo,
              linkedDeployments: deployments.filter((d) => d.repoId === activeRepo.repo.id),
            });
          }}
        />
      )}

      <DeleteProjectModal
        target={deleteTarget}
        githubStatus={githubStatus}
        onClose={() => setDeleteTarget(null)}
        onDeleted={async () => {
          await refreshAll();
        }}
        onNotify={notify}
      />

      <CommandPaletteModal
        open={commandPaletteOpen}
        items={commandPaletteItems}
        onClose={() => setCommandPaletteOpen(false)}
      />

      <ToastCenter
        toasts={toasts}
        onDismiss={dismissToast}
        onClearAll={clearToasts}
      />
    </div>
  );
}
