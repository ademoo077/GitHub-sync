import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Eye,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  Globe,
  Layers,
  Monitor,
  Pencil,
  Plus,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AppEnvironment,
  LanNetworkInfo,
  OperatorRole,
  PlatformDeploymentRecord,
  ProjectWithCounts,
  RepoStatusDetail,
} from '../types';
import { ProjectComponentsSection } from './ProjectComponentsSection';
import { ProjectRepoCard } from './ProjectRepoCard';
import { StackLogoSvg } from './StackLogoSvg';

interface ProjectsWorkspaceViewProps {
  projects: ProjectWithCounts[];
  repos: RepoStatusDetail[];
  deployments?: PlatformDeploymentRecord[];
  selectedProjectId: string | null;
  userRole: OperatorRole;
  isAr: boolean;
  loading?: boolean;
  onSelectProject: (projectId: string | null) => void;
  onOpenCreateRepo: (projectId: string) => void;
  onOpenRepo: (detail: RepoStatusDetail) => void;
  onDeployRepo?: (detail: RepoStatusDetail) => void;
  onDeleteRepo: (detail: RepoStatusDetail) => void;
  onRefresh: () => Promise<void>;
  onNotify: (message: string, isError?: boolean) => void;
}

const DEFAULT_PROJECT_ID = 'proj-default';
const ACTIVE_ENV_STORAGE_KEY = 'secops_projects_active_env';

export function ProjectsWorkspaceView({
  projects,
  repos,
  deployments = [],
  selectedProjectId,
  userRole,
  isAr,
  loading,
  onSelectProject,
  onOpenCreateRepo,
  onOpenRepo,
  onDeployRepo,
  onDeleteRepo,
  onRefresh,
  onNotify,
}: ProjectsWorkspaceViewProps) {
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState<'all' | 'populated' | 'empty'>('all');
  const [activeEnv, setActiveEnv] = useState<AppEnvironment>(() => {
    try {
      const saved = window.localStorage.getItem(ACTIVE_ENV_STORAGE_KEY);
      if (saved === 'production' || saved === 'staging') return saved;
    } catch {
      // ignore storage errors
    }
    return 'staging';
  });
  const [lanNetwork, setLanNetwork] = useState<LanNetworkInfo>({
    serverHost: '192.168.117.144',
    subnet: '192.168.117.0/24',
  });
  const [projectDialogMode, setProjectDialogMode] = useState<'create' | 'rename' | null>(null);
  const [dialogName, setDialogName] = useState('');
  const [dialogDesc, setDialogDesc] = useState('');
  const [dialogTarget, setDialogTarget] = useState<ProjectWithCounts | null>(null);
  const [savingDialog, setSavingDialog] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const isSecOpsLead = userRole === 'secops-lead';
  const isFrontendDev = userRole === 'frontend-dev';
  const isBackendDev = userRole === 'backend-dev';
  const isCelluleLead = userRole === 'cellule-lead';
  const isProd = activeEnv === 'production';

  useEffect(() => {
    void api
      .listProjects()
      .then((res) => {
        if (res.lanNetwork?.serverHost) {
          setLanNetwork(res.lanNetwork);
        }
      })
      .catch(() => {
        // keep default LAN info
      });
  }, []);

  const handleChangeEnv = (nextEnv: AppEnvironment) => {
    setActiveEnv(nextEnv);
    try {
      window.localStorage.setItem(ACTIVE_ENV_STORAGE_KEY, nextEnv);
    } catch {
      // ignore storage errors
    }
  };

  const activeProject = useMemo(
    () => (selectedProjectId ? projects.find((p) => p.id === selectedProjectId) || null : null),
    [projects, selectedProjectId]
  );

  // Map each project ID to unique stack template IDs for quick visual previews on project cards
  const projectStackLogos = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const r of repos) {
      const pid = r.repo.projectId || DEFAULT_PROJECT_ID;
      const logoId = r.repo.templateId || (r.repo.kind === 'frontend' ? 'react-vite' : 'nestjs-node');
      const existing = map.get(pid);
      if (!existing) {
        map.set(pid, [logoId]);
      } else if (!existing.includes(logoId)) {
        existing.push(logoId);
      }
    }
    return map;
  }, [repos]);

  const totalBackendCount = useMemo(
    () => repos.filter((r) => (r.repo.kind || 'backend') === 'backend').length,
    [repos]
  );
  const totalFrontendCount = useMemo(
    () => repos.filter((r) => r.repo.kind === 'frontend').length,
    [repos]
  );

  useEffect(() => {
    if (!projectDialogMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProjectDialogMode(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [projectDialogMode]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (projectFilter === 'populated' && p.repoCount === 0) return false;
      if (projectFilter === 'empty' && p.repoCount > 0) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q)
      );
    });
  }, [projectFilter, projects, search]);

  const projectRepos = useMemo(() => {
    if (!activeProject) return [];
    const q = search.trim().toLowerCase();
    return repos
      .filter((r) => (r.repo.projectId || DEFAULT_PROJECT_ID) === activeProject.id)
      .filter((r) => {
        if (!q) return true;
        return (
          r.repo.name.toLowerCase().includes(q) ||
          (r.repo.templateId || '').toLowerCase().includes(q) ||
          (r.repo.githubOwnerRepo || '').toLowerCase().includes(q)
        );
      });
  }, [activeProject, repos, search]);

  const backendRepos = projectRepos.filter((r) => (r.repo.kind || 'backend') === 'backend');
  const frontendRepos = projectRepos.filter((r) => r.repo.kind === 'frontend');

  const roleAccent = isFrontendDev ? 'violet' : 'cyan';
  const roleLabel = isSecOpsLead
    ? 'SecOps Lead'
    : isCelluleLead
      ? isAr
        ? 'مسؤول الخلية (قراءة فقط)'
        : 'Resp. Cellule (Lecture seule)'
      : isFrontendDev
        ? isAr
          ? 'مطوّر Frontend'
          : 'Profil Frontend'
        : isAr
          ? 'مطوّر Backend'
          : 'Profil Backend';

  const openCreateDialog = () => {
    setDialogTarget(null);
    setDialogName('');
    setDialogDesc('');
    setDialogError(null);
    setProjectDialogMode('create');
  };

  const openRenameDialog = (proj: ProjectWithCounts) => {
    setDialogTarget(proj);
    setDialogName(proj.name);
    setDialogDesc(proj.description || '');
    setDialogError(null);
    setProjectDialogMode('rename');
  };

  const handleSubmitDialog = async (e: React.FormEvent) => {
    e.preventDefault();
    setDialogError(null);
    const trimmed = dialogName.trim();
    if (trimmed.length < 2) {
      setDialogError(
        isAr
          ? 'يجب أن يتكون اسم المشروع من حرفين على الأقل.'
          : 'Le nom du projet doit contenir au moins 2 caractères.'
      );
      return;
    }

    setSavingDialog(true);
    try {
      if (projectDialogMode === 'create') {
        const res = await api.createProject({
          name: trimmed,
          description: dialogDesc.trim() || undefined,
        });
        await onRefresh();
        setProjectDialogMode(null);
        onSelectProject(res.project.id);
        onNotify(isAr ? `تم إنشاء المشروع ${res.project.name}.` : `Projet « ${res.project.name} » créé.`);
      } else if (projectDialogMode === 'rename' && dialogTarget) {
        await api.updateProject(dialogTarget.id, {
          name: trimmed,
          description: dialogDesc.trim(),
        });
        await onRefresh();
        setProjectDialogMode(null);
        onNotify(isAr ? 'تم تحديث المشروع.' : `Projet mis à jour.`);
      }
    } catch (err) {
      setDialogError(err instanceof Error ? err.message : 'Erreur');
    } finally {
      setSavingDialog(false);
    }
  };

  const handleDeleteProject = async (proj: ProjectWithCounts) => {
    try {
      await api.deleteProject(proj.id);
      await onRefresh();
      if (selectedProjectId === proj.id) onSelectProject(null);
      onNotify(isAr ? 'تم حذف المشروع.' : `Projet « ${proj.name} » supprimé.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible', true);
    }
  };

  const handleMoveRepo = async (repoId: string, targetProjectId: string) => {
    try {
      await api.moveRepoToProject(repoId, targetProjectId);
      await onRefresh();
      const targetName = projects.find((p) => p.id === targetProjectId)?.name || targetProjectId;
      onNotify(
        isAr ? `تم نقل المستودع إلى ${targetName}.` : `Dépôt déplacé vers « ${targetName} ».`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Déplacement impossible', true);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-10 w-64 rounded-lg bg-slate-200/70 dark:bg-slate-800/70 animate-pulse" />
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-32 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse"
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Contextual Navigation */}
      <div className="space-y-3">
        {activeProject && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              onSelectProject(null);
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded"
          >
            <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" aria-hidden="true" />
            <span>{isAr ? 'العودة إلى المشاريع' : 'Retour aux projets'}</span>
          </button>
        )}

        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                activeProject
                  ? roleAccent === 'violet'
                    ? 'bg-violet-50/80 dark:bg-violet-950/35 border-violet-200/80 dark:border-violet-900/60 text-violet-600 dark:text-violet-400'
                    : 'bg-cyan-50/80 dark:bg-cyan-950/35 border-cyan-200/80 dark:border-cyan-900/60 text-cyan-600 dark:text-cyan-400'
                  : 'bg-slate-100/90 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-200'
              }`}
            >
              {activeProject ? (
                <FolderOpen className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Layers className="w-5 h-5" aria-hidden="true" />
              )}
            </div>
            <div className="space-y-0.5 min-w-0">
              <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                {activeProject ? activeProject.name : isAr ? 'المشاريع' : 'Projets'}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {activeProject
                  ? activeProject.description ||
                    (isAr
                      ? 'نظرة عامة على مستودعات الخادم والواجهة والمكونات'
                      : 'Dépôts backend, frontend et composants du projet')
                  : isAr
                    ? 'مساحة موحّدة لتنظيم مستودعات Backend و Frontend'
                    : 'Espace unifié des dossiers projets, APIs backend et interfaces frontend'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 min-w-0 max-w-full">
            {!activeProject && projects.length > 0 && (
              <div className="inline-flex items-center gap-0.5 p-1 bg-slate-200/70 dark:bg-[#0C121D] border border-slate-200 dark:border-slate-800 rounded-lg">
                {(
                  [
                    ['all', isAr ? 'الكل' : 'Tous'],
                    ['populated', isAr ? 'بها مستودعات' : 'Avec dépôts'],
                    ['empty', isAr ? 'فارغة' : 'Vides'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setProjectFilter(key)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      projectFilter === key
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <div className="relative">
              <Search
                aria-hidden="true"
                className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute start-3 top-1/2 -translate-y-1/2"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  activeProject
                    ? isAr
                      ? 'تصفية المستودعات...'
                      : 'Filtrer les dépôts...'
                    : isAr
                      ? 'تصفية المشاريع...'
                      : 'Filtrer les projets...'
                }
                aria-label={isAr ? 'بحث' : 'Filtrer'}
                className="min-h-[40px] ps-8 pe-3 w-40 sm:w-52 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
              />
            </div>

            {/* Top-right Environment Dropdown (Staging=Green / Production=Red) */}
            <div className="relative shrink-0">
              <span
                aria-hidden="true"
                className={`pointer-events-none w-2 h-2 rounded-full absolute start-3 top-1/2 -translate-y-1/2 ${
                  isProd ? 'bg-red-500' : 'bg-emerald-500'
                }`}
              />
              <select
                value={activeEnv}
                onChange={(e) => handleChangeEnv(e.target.value as AppEnvironment)}
                aria-label={isAr ? 'اختر البيئة' : 'Environnement actif'}
                className={`appearance-none min-h-[40px] ps-7 pe-8 text-xs font-semibold rounded-lg border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 ${
                  isProd
                    ? 'bg-red-50 dark:bg-red-950/35 border-red-300 dark:border-red-700/80 text-red-700 dark:text-red-300 focus-visible:ring-red-500'
                    : 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-700/80 text-emerald-700 dark:text-emerald-300 focus-visible:ring-emerald-500'
                }`}
              >
                <option value="staging">Staging (develop)</option>
                <option value="production">Production (main)</option>
              </select>
              <ChevronDown
                aria-hidden="true"
                className={`pointer-events-none w-3.5 h-3.5 absolute end-2.5 top-1/2 -translate-y-1/2 ${
                  isProd ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                }`}
              />
            </div>

            {activeProject ? (
              <>
                {isSecOpsLead && !activeProject.isSystem && (
                  <button
                    type="button"
                    onClick={() => openRenameDialog(activeProject)}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    {isAr ? 'إعادة تسمية' : 'Renommer'}
                  </button>
                )}
                {isCelluleLead ? (
                  <span className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0">
                    <Eye className="w-3.5 h-3.5" />
                    {isAr ? 'وضع القراءة فقط' : 'Lecture seule'}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenCreateRepo(activeProject.id)}
                    className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {isAr ? 'مستودع جديد' : 'Nouveau dépôt'}
                  </button>
                )}
              </>
            ) : isCelluleLead ? (
              <span className="inline-flex items-center gap-1.5 px-3 min-h-[38px] text-xs font-medium rounded-lg border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0">
                <Eye className="w-3.5 h-3.5" />
                {isAr ? 'وضع القراءة فقط' : 'Lecture seule'}
              </span>
            ) : (
              <button
                type="button"
                onClick={openCreateDialog}
                className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                {isAr ? 'مشروع جديد' : 'Nouveau projet'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Color-coded active environment banner (Green=Staging / Red=Production) */}
      <div
        className={`rounded-xl border px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-2 text-xs ${
          isProd
            ? 'border-red-200/90 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20 text-red-900 dark:text-red-100'
            : 'border-emerald-200/90 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-100'
        }`}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          <span className="inline-flex items-center gap-2 font-semibold">
            <span
              className={`w-2 h-2 rounded-full ${isProd ? 'bg-red-500' : 'bg-emerald-500'}`}
              aria-hidden="true"
            />
            <span>
              {isProd
                ? isAr
                  ? 'بيئة الإنتاج (Production)'
                  : 'Environnement Production'
                : isAr
                  ? 'بيئة التجريب (Staging)'
                  : 'Environnement Staging'}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono font-medium">
            <GitBranch className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{isProd ? 'main' : 'develop'}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono">
            <Globe className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {lanNetwork.serverHost} ({lanNetwork.subnet})
            </span>
          </span>
        </div>
        <span className="text-[11px] font-medium opacity-85">
          {isProd
            ? isAr
              ? 'حاويات وشبكات وبيانات اعتماد معزولة تماماً عن Staging'
              : 'Instances, conteneurs, ports & secrets strictement isolés du Staging'
            : isAr
              ? 'بيئة اختبار معزولة — لن تؤثر تغييراتك على Production'
              : 'Instances de test isolées — aucun impact sur la Production'}
        </span>
      </div>

      {/* View 1: Projects Grid */}
      {!activeProject ? (
        <>
          {projects.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
              <div className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <Folder className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                <span className="font-semibold tabular-nums">{projects.length}</span>
                <span className="text-slate-500 dark:text-slate-400">
                  {isAr ? 'مشاريع' : projects.length > 1 ? 'projets' : 'projet'}
                </span>
              </div>
              <span className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
              <div className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <Server className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
                <span className="font-semibold tabular-nums">{totalBackendCount}</span>
                <span className="text-slate-500 dark:text-slate-400">Backend</span>
              </div>
              <span className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
              <div className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
                <Monitor className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" aria-hidden="true" />
                <span className="font-semibold tabular-nums">{totalFrontendCount}</span>
                <span className="text-slate-500 dark:text-slate-400">Frontend</span>
              </div>
              <div className="ms-auto inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300">
                {isSecOpsLead ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
                ) : isCelluleLead ? (
                  <Eye className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                ) : isFrontendDev ? (
                  <Monitor className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" aria-hidden="true" />
                ) : (
                  <Server className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
                )}
                <span>{roleLabel}</span>
              </div>
            </div>
          )}

          {filteredProjects.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] px-6 py-12 text-center space-y-3">
              <Folder className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                {search.trim()
                  ? isAr
                    ? 'لا توجد مشاريع مطابقة'
                    : 'Aucun projet ne correspond à votre recherche'
                  : isAr
                    ? 'لا توجد مشاريع بعد'
                    : 'Aucun projet pour le moment'}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAr
                  ? 'أنشئ مشروعاً لتجميع مستودعات الخادم والواجهة معاً.'
                  : 'Créez un dossier projet pour regrouper vos dépôts backend et frontend.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  if (search.trim() || projectFilter !== 'all') {
                    setSearch('');
                    setProjectFilter('all');
                  } else {
                    openCreateDialog();
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                {search.trim() || projectFilter !== 'all' ? (
                  <span>{isAr ? 'إعادة ضبط البحث' : 'Réinitialiser les filtres'}</span>
                ) : (
                  <>
                    <FolderPlus className="w-3.5 h-3.5" />
                    <span>{isAr ? 'إنشاء أول مشروع' : 'Créer un projet'}</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredProjects.map((proj) => {
                const logos = projectStackLogos.get(proj.id) || [];
                const visibleLogos = logos.slice(0, 5);
                const extraLogos = Math.max(0, logos.length - visibleLogos.length);
                return (
                  <div
                    key={proj.id}
                    className={`group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] p-5 flex flex-col justify-between gap-4 transition-colors ${
                      isFrontendDev
                        ? 'hover:border-violet-400/70 dark:hover:border-violet-500/50'
                        : 'hover:border-cyan-400/70 dark:hover:border-cyan-500/50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSearch('');
                        onSelectProject(proj.id);
                      }}
                      className="w-full text-start space-y-3 min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded-lg"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                            proj.repoCount > 0
                              ? isFrontendDev
                                ? 'bg-violet-50/80 dark:bg-violet-950/35 border-violet-200/70 dark:border-violet-900/50 text-violet-600 dark:text-violet-400'
                                : 'bg-cyan-50/80 dark:bg-cyan-950/35 border-cyan-200/70 dark:border-cyan-900/50 text-cyan-600 dark:text-cyan-400'
                              : 'bg-slate-50 dark:bg-[#06090F] border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          <Folder className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1 pt-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-sm font-semibold text-slate-900 dark:text-slate-100 truncate ${
                                isFrontendDev
                                  ? 'group-hover:text-violet-700 dark:group-hover:text-violet-300'
                                  : 'group-hover:text-cyan-700 dark:group-hover:text-cyan-400'
                              }`}
                            >
                              {proj.name}
                            </span>
                            <ChevronRight
                              aria-hidden="true"
                              className={`w-4 h-4 text-slate-400 shrink-0 rtl:rotate-180 transition-transform group-hover:translate-x-0.5 rtl:group-hover:-translate-x-0.5 ${
                                isFrontendDev
                                  ? 'group-hover:text-violet-600 dark:group-hover:text-violet-400'
                                  : 'group-hover:text-cyan-600 dark:group-hover:text-cyan-400'
                              }`}
                            />
                          </div>
                          {proj.description ? (
                            <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 mt-1">
                              {proj.description}
                            </p>
                          ) : (
                            <p className="text-xs text-slate-400 dark:text-slate-500 mt-1 font-mono truncate">
                              /{proj.slug}
                            </p>
                          )}
                        </div>
                      </div>

                      {visibleLogos.length > 0 && (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          {visibleLogos.map((logoId) => (
                            <span
                              key={logoId}
                              className="w-7 h-7 rounded-md bg-slate-50 dark:bg-[#06090F] border border-slate-200/80 dark:border-slate-800 inline-flex items-center justify-center shrink-0"
                            >
                              <StackLogoSvg id={logoId} className="w-4 h-4" />
                            </span>
                          ))}
                          {extraLogos > 0 && (
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 ps-1 tabular-nums">
                              +{extraLogos}
                            </span>
                          )}
                        </div>
                      )}
                    </button>

                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {proj.repoCount === 0 ? (
                          <span>{isAr ? 'فارغ' : 'Aucun dépôt'}</span>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1">
                              <Server className="w-3 h-3 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
                              <span>{proj.backendCount}</span>
                              <span className="hidden sm:inline">backend</span>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Monitor className="w-3 h-3 text-violet-600 dark:text-violet-400 shrink-0" aria-hidden="true" />
                              <span>{proj.frontendCount}</span>
                              <span className="hidden sm:inline">frontend</span>
                            </span>
                          </>
                        )}
                      </div>
                      {isSecOpsLead && !proj.isSystem && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openRenameDialog(proj)}
                            aria-label={isAr ? `إعادة تسمية ${proj.name}` : `Renommer ${proj.name}`}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={proj.repoCount > 0}
                            onClick={() => void handleDeleteProject(proj)}
                            aria-label={isAr ? `حذف ${proj.name}` : `Supprimer ${proj.name}`}
                            title={
                              proj.repoCount > 0
                                ? isAr
                                  ? 'انقل المستودعات أولاً لحذف هذا المشروع'
                                  : 'Déplacez d’abord les dépôts pour supprimer ce projet'
                                : isAr
                                  ? 'حذف المشروع'
                                  : 'Supprimer le projet'
                            }
                            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        /* View 2: Project Detail Page with role-ordered Backend & Frontend Sections */
        <div className="space-y-8">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
            <div className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
              <Server className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
              <span className="font-semibold tabular-nums">{activeProject.backendCount}</span>
              <span className="text-slate-500 dark:text-slate-400">Backend</span>
            </div>
            <span className="hidden sm:block h-4 w-px bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
            <div className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
              <Monitor className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" aria-hidden="true" />
              <span className="font-semibold tabular-nums">{activeProject.frontendCount}</span>
              <span className="text-slate-500 dark:text-slate-400">Frontend</span>
            </div>
            <div className="ms-auto inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 font-medium">
              {isSecOpsLead ? (
                <ShieldCheck className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
              ) : isCelluleLead ? (
                <Eye className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              ) : isFrontendDev ? (
                <Monitor className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" aria-hidden="true" />
              ) : (
                <Server className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
              )}
              <span>{roleLabel}</span>
            </div>
          </div>

          {(() => {
            const backendSection = (
              <section key="backend" className="space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <Server
                    className={`w-4 h-4 shrink-0 ${
                      isBackendDev || isSecOpsLead
                        ? 'text-cyan-600 dark:text-cyan-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Backend
                  </h2>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {backendRepos.length}
                  </span>
                </div>

                {backendRepos.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-800 px-4 py-6 flex flex-col items-center gap-2 text-center text-xs text-slate-500 dark:text-slate-400">
                    <Server className="w-5 h-5 text-slate-400/80" aria-hidden="true" />
                    <span>
                      {isAr
                        ? 'لا يوجد مستودع Backend في هذا المشروع. استخدم زر « مستودع جديد » أعلاه لإضافته.'
                        : 'Aucun dépôt backend dans ce projet. Utilisez le bouton « Nouveau dépôt » en haut pour en créer un.'}
                    </span>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {backendRepos.map((detail) => (
                      <ProjectRepoCard
                        key={detail.repo.id}
                        detail={detail}
                        kind="backend"
                        projects={projects}
                        currentProjectId={activeProject.id}
                        userRole={userRole}
                        isAr={isAr}
                        activeEnv={activeEnv}
                        lanServerHost={lanNetwork.serverHost}
                        deployment={
                          deployments.find(
                            (d) => d.repoId === detail.repo.id && d.environment === activeEnv
                          ) || null
                        }
                        onOpenRepo={onOpenRepo}
                        onDeployRepo={onDeployRepo}
                        onMoveRepo={handleMoveRepo}
                        onDeleteRepo={onDeleteRepo}
                        onPortFixed={onRefresh}
                      />
                    ))}
                  </div>
                )}
              </section>
            );

            const frontendSection = (
              <section key="frontend" className="space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <Monitor
                    className={`w-4 h-4 shrink-0 ${
                      isFrontendDev || isSecOpsLead
                        ? 'text-violet-600 dark:text-violet-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Frontend
                  </h2>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {frontendRepos.length}
                  </span>
                </div>

                {frontendRepos.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-800 px-4 py-6 flex flex-col items-center gap-2 text-center text-xs text-slate-500 dark:text-slate-400">
                    <Monitor className="w-5 h-5 text-slate-400/80" aria-hidden="true" />
                    <span>
                      {isAr
                        ? 'لا يوجد مستودع Frontend في هذا المشروع. استخدم زر « مستودع جديد » أعلاه لإضافته.'
                        : 'Aucun dépôt frontend dans ce projet. Utilisez le bouton « Nouveau dépôt » en haut pour en créer un.'}
                    </span>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {frontendRepos.map((detail) => (
                      <ProjectRepoCard
                        key={detail.repo.id}
                        detail={detail}
                        kind="frontend"
                        projects={projects}
                        currentProjectId={activeProject.id}
                        userRole={userRole}
                        isAr={isAr}
                        activeEnv={activeEnv}
                        lanServerHost={lanNetwork.serverHost}
                        deployment={
                          deployments.find(
                            (d) => d.repoId === detail.repo.id && d.environment === activeEnv
                          ) || null
                        }
                        onOpenRepo={onOpenRepo}
                        onDeployRepo={onDeployRepo}
                        onMoveRepo={handleMoveRepo}
                        onDeleteRepo={onDeleteRepo}
                        onPortFixed={onRefresh}
                      />
                    ))}
                  </div>
                )}
              </section>
            );

            return isFrontendDev
              ? [frontendSection, backendSection]
              : [backendSection, frontendSection];
          })()}

          <ProjectComponentsSection
            projectId={activeProject.id}
            projectName={activeProject.name}
            userRole={userRole}
            isAr={isAr}
            activeEnv={activeEnv}
            lanServerHost={lanNetwork.serverHost}
            onNotify={onNotify}
          />
        </div>
      )}

      {/* Create / Rename Project Dialog */}
      {projectDialogMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="project-dialog-title"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs fade-in"
            onClick={() => !savingDialog && setProjectDialogMode(null)}
          />
          <div className="modal-enter relative w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2
                id="project-dialog-title"
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                {projectDialogMode === 'create'
                  ? isAr
                    ? 'مشروع جديد'
                    : 'Nouveau projet'
                  : isAr
                    ? 'إعادة تسمية المشروع'
                    : 'Renommer le projet'}
              </h2>
              <button
                type="button"
                onClick={() => setProjectDialogMode(null)}
                aria-label={isAr ? 'إغلاق' : 'Fermer'}
                className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmitDialog} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="project-name-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {isAr ? 'اسم المشروع' : 'Nom du projet'}
                </label>
                <input
                  id="project-name-input"
                  type="text"
                  required
                  autoFocus
                  value={dialogName}
                  onChange={(e) => setDialogName(e.target.value)}
                  placeholder={isAr ? 'بوابة المواطن' : 'Portail Citoyen'}
                  className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="project-desc-input"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {isAr ? 'وصف (اختياري)' : 'Description (optionnel)'}
                </label>
                <input
                  id="project-desc-input"
                  type="text"
                  value={dialogDesc}
                  onChange={(e) => setDialogDesc(e.target.value)}
                  placeholder={
                    isAr ? 'خدمات رقمية للولاية' : 'Services numériques associés'
                  }
                  className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                />
              </div>

              {dialogError && (
                <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2">
                  {dialogError}
                </div>
              )}

              <div className="pt-1 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setProjectDialogMode(null)}
                  className="px-4 min-h-[40px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
                >
                  {isAr ? 'إلغاء' : 'Annuler'}
                </button>
                <button
                  type="submit"
                  disabled={savingDialog}
                  className="px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {savingDialog
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Enregistrement...'
                    : projectDialogMode === 'create'
                      ? isAr
                        ? 'إنشاء المشروع'
                        : 'Créer'
                      : isAr
                        ? 'حفظ'
                        : 'Enregistrer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
