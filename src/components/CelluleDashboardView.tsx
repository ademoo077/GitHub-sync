import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileJson,
  Folder,
  GitBranch,
  Globe,
  Lightbulb,
  MessageSquarePlus,
  Printer,
  RefreshCw,
  Rocket,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Star,
  Target,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  FeedbackCategory,
  FeedbackItem,
  FeedbackPriority,
  FeedbackStatus,
  PlatformDeploymentRecord,
  ProjectWithCounts,
  RepoStatusDetail,
  SyncLogEntry,
} from '../types';
import { StackLogoSvg } from './StackLogoSvg';

interface CelluleDashboardViewProps {
  projects: ProjectWithCounts[];
  repos: RepoStatusDetail[];
  deployments: PlatformDeploymentRecord[];
  logs: SyncLogEntry[];
  currentUsername?: string;
  currentDisplayName?: string;
  isAr: boolean;
  realtimeTick: number;
  onOpenProject: (projectId: string) => void;
  onOpenTab: (tab: 'projects' | 'logs' | 'feedback' | 'docs') => void;
  onRefresh: () => Promise<void> | void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type EnvFilter = 'all' | 'production' | 'staging';
type DashboardFocus = 'all' | 'progress' | 'ideas';
type ProjectFilter = 'all' | 'complete' | 'in-progress' | 'not-deployed' | 'alert';
type ProjectSort = 'progress-desc' | 'progress-asc' | 'name-asc' | 'recent';

interface AttentionItem {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  projectId?: string;
  contextSlug?: string;
  suggestedCategory: FeedbackCategory;
  suggestedPriority: FeedbackPriority;
  suggestedIdeaTitle: string;
  suggestedIdeaMessage: string;
}

interface IdeaTemplate {
  id: string;
  labelFr: string;
  labelAr: string;
  category: FeedbackCategory;
  priority: FeedbackPriority;
  titleFr: string;
  titleAr: string;
  bodyFr: string;
  bodyAr: string;
}

const TARGET_STORAGE_KEY = 'cellule_target_progress_pct';

const IDEA_TEMPLATES: ReadonlyArray<IdeaTemplate> = [
  {
    id: 'security-review',
    labelFr: 'Revue sécurité',
    labelAr: 'مراجعة أمنية',
    category: 'security',
    priority: 'high',
    titleFr: 'Revue de sécurité et durcissement avant mise en production',
    titleAr: 'مراجعة أمنية وتحصين قبل النشر للإنتاج',
    bodyFr:
      'Merci de planifier une vérification des accès, des variables sensibles et du durcissement conteneur sur les services concernés avant la prochaine échéance.',
    bodyAr:
      'يرجى جدولة مراجعة الصلاحيات والمتغيرات الحساسة وتحصين الحاويات للخدمات المعنية قبل الموعد القادم.',
  },
  {
    id: 'priority-deploy',
    labelFr: 'Prioriser déploiement',
    labelAr: 'أولوية النشر',
    category: 'feature',
    priority: 'high',
    titleFr: 'Prioriser le déploiement des dépôts en attente',
    titleAr: 'منح الأولوية لنشر المستودعات المعلقة',
    bodyFr:
      'Objectif : finaliser la mise en ligne en environnement de staging/production pour les dépôts prêts et débloquer le suivi métier.',
    bodyAr:
      'الهدف: استكمال النشر في بيئة التجربة/الإنتاج للمستودعات الجاهزة لتسريع المتابعة.',
  },
  {
    id: 'mobile-ux',
    labelFr: 'Amélioration UX / Mobile',
    labelAr: 'تحسين تجربة المستخدم',
    category: 'ux',
    priority: 'medium',
    titleFr: 'Améliorer la fluidité et la lisibilité sur mobile',
    titleAr: 'تحسين السلاسة والوضوح على الهواتف',
    bodyFr:
      'Proposition : harmoniser les parcours clés (écrans React Native / Web) et réduire le nombre d’étapes pour les utilisateurs terrain.',
    bodyAr:
      'مقترح: توحيد المسارات الأساسية وتقليل الخطوات لمستخدمي الهواتف.',
  },
  {
    id: 'api-doc',
    labelFr: 'Documentation API',
    labelAr: 'توثيق API',
    category: 'other',
    priority: 'medium',
    titleFr: 'Compléter la documentation et le suivi des contrats API',
    titleAr: 'استكمال توثيق عقود API',
    bodyFr:
      'Afin de faciliter la coordination Backend / Frontend, merci d’actualiser les endpoints prêts et les exemples de réponses dans le hub.',
    bodyAr:
      'لتسهيل التنسيق بين Backend و Frontend، يرجى تحديث نقاط النهاية الجاهزة وأمثلة الاستجابة.',
  },
  {
    id: 'perf-sla',
    labelFr: 'Performance & SLA',
    labelAr: 'الأداء و SLA',
    category: 'performance',
    priority: 'medium',
    titleFr: 'Optimiser les temps de réponse et la surveillance SLA',
    titleAr: 'تحسين زمن الاستجابة ومراقبة SLA',
    bodyFr:
      'Proposition : identifier les services les plus sollicités, vérifier les limites CPU/RAM et renforcer les alertes de disponibilité.',
    bodyAr:
      'مقترح: تحديد الخدمات الأكثر استخداماً ومراجعة الموارد وتعزيز تنبيهات التوفر.',
  },
  {
    id: 'continuity',
    labelFr: 'Continuité & Sauvegardes',
    labelAr: 'الاستمرارية والنسخ الاحتياطي',
    category: 'security',
    priority: 'high',
    titleFr: 'Vérifier la politique de sauvegarde et reprise d’activité',
    titleAr: 'التحقق من سياسة النسخ الاحتياطي والاسترجاع',
    bodyFr:
      'S’assurer que chaque projet critique dispose d’une sauvegarde automatique régulière et d’un test de restauration documenté.',
    bodyAr:
      'التأكد من وجود نسخ احتياطي آلي منتظم واختبار استرجاع موثق لكل مشروع حرج.',
  },
];

const CATEGORY_OPTIONS: Array<{ value: FeedbackCategory; labelFr: string; labelAr: string }> = [
  { value: 'feature', labelFr: 'Idée / Fonctionnalité', labelAr: 'فكرة / ميزة' },
  { value: 'ux', labelFr: 'Ergonomie / UI', labelAr: 'تجربة المستخدم' },
  { value: 'security', labelFr: 'Sécurité / Conformité', labelAr: 'الأمن والامتثال' },
  { value: 'performance', labelFr: 'Performance', labelAr: 'الأداء' },
  { value: 'bug', labelFr: 'Anomalie / Bug', labelAr: 'خلل / عطل' },
  { value: 'other', labelFr: 'Observation générale', labelAr: 'ملاحظة عامة' },
];

const PRIORITY_OPTIONS: Array<{ value: FeedbackPriority; labelFr: string; labelAr: string }> = [
  { value: 'low', labelFr: 'Basse', labelAr: 'منخفضة' },
  { value: 'medium', labelFr: 'Normale', labelAr: 'عادية' },
  { value: 'high', labelFr: 'Haute', labelAr: 'عالية' },
  { value: 'critical', labelFr: 'Critique', labelAr: 'حرجة' },
];

const STATUS_META: Record<FeedbackStatus, { labelFr: string; labelAr: string; cls: string }> = {
  open: {
    labelFr: 'Ouvert',
    labelAr: 'مفتوح',
    cls: 'text-sky-700 bg-sky-50 border-sky-200 dark:text-sky-300 dark:bg-sky-950/50 dark:border-sky-800/70',
  },
  'in-review': {
    labelFr: 'En étude',
    labelAr: 'قيد الدراسة',
    cls: 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-300 dark:bg-amber-950/50 dark:border-amber-800/70',
  },
  planned: {
    labelFr: 'Planifié',
    labelAr: 'مخطط له',
    cls: 'text-indigo-700 bg-indigo-50 border-indigo-200 dark:text-indigo-300 dark:bg-indigo-950/50 dark:border-indigo-800/70',
  },
  resolved: {
    labelFr: 'Réalisé',
    labelAr: 'منجز',
    cls: 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/50 dark:border-emerald-800/70',
  },
  closed: {
    labelFr: 'Clos',
    labelAr: 'مغلق',
    cls: 'text-slate-600 bg-slate-100 border-slate-200 dark:text-slate-300 dark:bg-slate-800 dark:border-slate-700',
  },
};

function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${safe.replace(/"/g, '""')}"`;
}

function formatShortDate(iso: string | null | undefined, isAr: boolean): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(isAr ? 'ar-DZ' : 'fr-FR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatRelativeLabel(templateId: string | null | undefined): string {
  const map: Record<string, string> = {
    'laravel-php': 'Laravel',
    'nestjs-node': 'NestJS',
    'python-fastapi': 'FastAPI',
    'java-springboot': 'Spring Boot',
    'go-microservice': 'Go',
    'nextjs-node': 'Next.js',
    'react-vite': 'React Vite',
    'vue-vite': 'Vue Vite',
    'angular-spa': 'Angular',
    'react-native': 'React Native',
  };
  if (!templateId) return 'Autre';
  return map[templateId] || templateId;
}

function loadSavedTarget(): number {
  try {
    const raw = Number(window.localStorage.getItem(TARGET_STORAGE_KEY));
    if (raw === 70 || raw === 80 || raw === 90 || raw === 100) return raw;
  } catch {
    // Ignore storage access errors
  }
  return 80;
}

export function CelluleDashboardView({
  projects,
  repos,
  deployments,
  logs,
  currentUsername,
  currentDisplayName,
  isAr,
  realtimeTick,
  onOpenProject,
  onOpenTab,
  onRefresh,
  onNotify,
}: CelluleDashboardViewProps) {
  const [envFilter, setEnvFilter] = useState<EnvFilter>('all');
  const [dashboardFocus, setDashboardFocus] = useState<DashboardFocus>('all');
  const [targetPct, setTargetPct] = useState<number>(loadSavedTarget);
  const [projectSearch, setProjectSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState<ProjectFilter>('all');
  const [stackFilter, setStackFilter] = useState<string | null>(null);
  const [projectSort, setProjectSort] = useState<ProjectSort>('progress-desc');
  const [refreshing, setRefreshing] = useState(false);
  const [copiedDigest, setCopiedDigest] = useState(false);

  const [feedbacks, setFeedbacks] = useState<FeedbackItem[]>([]);
  const [feedbackLoading, setFeedbackLoading] = useState(true);
  const [ideaStatusFilter, setIdeaStatusFilter] = useState<'all' | FeedbackStatus>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingIdeaId, setDeletingIdeaId] = useState<string | null>(null);

  // Express idea composer state
  const ideaFormRef = useRef<HTMLFormElement | null>(null);
  const ideaTitleRef = useRef<HTMLInputElement | null>(null);
  const [ideaTitle, setIdeaTitle] = useState('');
  const [ideaCategory, setIdeaCategory] = useState<FeedbackCategory>('feature');
  const [ideaPriority, setIdeaPriority] = useState<FeedbackPriority>('medium');
  const [ideaProjectCtx, setIdeaProjectCtx] = useState('cellule');
  const [ideaRating, setIdeaRating] = useState<number>(0);
  const [ideaMessage, setIdeaMessage] = useState('');
  const [submittingIdea, setSubmittingIdea] = useState(false);

  const handleChangeTarget = (next: number) => {
    setTargetPct(next);
    try {
      window.localStorage.setItem(TARGET_STORAGE_KEY, String(next));
    } catch {
      // Ignore storage access errors
    }
  };

  const loadFeedbacks = useCallback(async () => {
    try {
      const res = await api.listFeedbacks();
      setFeedbacks(res.feedbacks || []);
    } catch {
      // Silent fallback; user still sees executive KPIs
    } finally {
      setFeedbackLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFeedbacks();
  }, [loadFeedbacks, realtimeTick]);

  const filteredDeployments = useMemo(() => {
    if (envFilter === 'all') return deployments;
    return deployments.filter((d) => d.environment === envFilter);
  }, [deployments, envFilter]);

  const deploymentByRepo = useMemo(() => {
    const map = new Map<string, PlatformDeploymentRecord[]>();
    for (const d of filteredDeployments) {
      const list = map.get(d.repoId) || [];
      list.push(d);
      map.set(d.repoId, list);
    }
    return map;
  }, [filteredDeployments]);

  const stats = useMemo(() => {
    const totalRepos = repos.length;
    const backendRepos = repos.filter((r) => r.repo.kind !== 'frontend').length;
    const mobileRepos = repos.filter((r) => r.repo.templateId === 'react-native').length;
    const frontendWebRepos = repos.filter(
      (r) => r.repo.kind === 'frontend' && r.repo.templateId !== 'react-native'
    ).length;

    const deployedRepoIds = new Set(filteredDeployments.map((d) => d.repoId));
    const healthyRepoIds = new Set(
      filteredDeployments.filter((d) => d.healthStatus === 'healthy').map((d) => d.repoId)
    );
    const degradedDeployments = filteredDeployments.filter((d) => d.healthStatus !== 'healthy');
    const syncedRepos = repos.filter((r) => r.stateLabel === 'Synchronisé').length;
    const conflictRepos = repos.filter(
      (r) => r.stateLabel === 'Conflit' || r.conflicts.length > 0
    ).length;

    const prodDeployments = deployments.filter((d) => d.environment === 'production').length;
    const stagingDeployments = deployments.filter((d) => d.environment === 'staging').length;
    const blueSlots = filteredDeployments.filter((d) => d.activeSlot === 'blue').length;
    const greenSlots = filteredDeployments.filter((d) => d.activeSlot === 'green').length;

    const deployedCount = repos.filter((r) => deployedRepoIds.has(r.repo.id)).length;
    const healthyCount = repos.filter((r) => healthyRepoIds.has(r.repo.id)).length;
    const progressPct = totalRepos > 0 ? Math.round((deployedCount / totalRepos) * 100) : 0;
    const healthyPct = totalRepos > 0 ? Math.round((healthyCount / totalRepos) * 100) : 0;
    const hardenedCount = filteredDeployments.filter((d) => d.hardened).length;
    const hardenedPct =
      filteredDeployments.length > 0
        ? Math.round((hardenedCount / filteredDeployments.length) * 100)
        : 0;

    const openIdeas = feedbacks.filter((f) => f.status === 'open').length;
    const inReviewIdeas = feedbacks.filter((f) => f.status === 'in-review').length;
    const plannedIdeas = feedbacks.filter((f) => f.status === 'planned').length;
    const resolvedIdeas = feedbacks.filter((f) => f.status === 'resolved').length;
    const rated = feedbacks.filter((f) => typeof f.rating === 'number' && f.rating > 0);
    const avgRating =
      rated.length > 0
        ? (rated.reduce((sum, f) => sum + (f.rating || 0), 0) / rated.length).toFixed(1)
        : null;

    return {
      totalProjects: projects.length,
      totalRepos,
      backendRepos,
      frontendWebRepos,
      mobileRepos,
      deployedCount,
      healthyCount,
      degradedCount: degradedDeployments.length,
      totalDeployments: filteredDeployments.length,
      prodDeployments,
      stagingDeployments,
      blueSlots,
      greenSlots,
      hardenedCount,
      hardenedPct,
      syncedRepos,
      conflictRepos,
      progressPct,
      healthyPct,
      gapToTarget: targetPct - progressPct,
      openIdeas,
      inReviewIdeas,
      plannedIdeas,
      resolvedIdeas,
      totalIdeas: feedbacks.length,
      avgRating,
    };
  }, [deployments, feedbacks, filteredDeployments, projects.length, repos, targetPct]);

  const stackDistribution = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of repos) {
      const key = r.repo.templateId || 'other';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([id, count]) => ({ id, count, label: formatRelativeLabel(id) }))
      .sort((a, b) => b.count - a.count);
  }, [repos]);

  const projectRows = useMemo(() => {
    return projects.map((project) => {
      const projRepos = repos.filter((r) => (r.repo.projectId || 'proj-default') === project.id);
      const total = projRepos.length;
      const backend = projRepos.filter((r) => r.repo.kind !== 'frontend').length;
      const mobile = projRepos.filter((r) => r.repo.templateId === 'react-native').length;
      const frontend = projRepos.filter(
        (r) => r.repo.kind === 'frontend' && r.repo.templateId !== 'react-native'
      ).length;

      let deployed = 0;
      let healthy = 0;
      let hasAlert = false;
      const stackIds: string[] = [];

      for (const r of projRepos) {
        if (r.repo.templateId && !stackIds.includes(r.repo.templateId)) {
          stackIds.push(r.repo.templateId);
        }
        if (r.stateLabel === 'Conflit' || r.conflicts.length > 0) {
          hasAlert = true;
        }
        const deps = deploymentByRepo.get(r.repo.id) || [];
        if (deps.length > 0) {
          deployed += 1;
          if (deps.some((d) => d.healthStatus === 'healthy')) {
            healthy += 1;
          } else {
            hasAlert = true;
          }
        }
      }

      const progressPct = total > 0 ? Math.round((deployed / total) * 100) : 0;
      const status: 'complete' | 'in-progress' | 'not-deployed' | 'alert' = hasAlert
        ? 'alert'
        : total > 0 && deployed === total
          ? 'complete'
          : deployed > 0
            ? 'in-progress'
            : 'not-deployed';

      return {
        project,
        total,
        backend,
        frontend,
        mobile,
        deployed,
        healthy,
        hasAlert,
        progressPct,
        status,
        stackIds,
        repoNames: projRepos.map((r) => r.repo.name.toLowerCase()),
      };
    });
  }, [deploymentByRepo, projects, repos]);

  // Real-data attention list for executive oversight
  const attentionItems = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = [];

    for (const dep of filteredDeployments) {
      if (dep.healthStatus !== 'healthy') {
        items.push({
          id: `dep-alert-${dep.id}`,
          severity: 'critical',
          title: isAr ? `تنبيه خدمة: ${dep.name}` : `Service en alerte : ${dep.name}`,
          detail: isAr
            ? `${dep.domain} · الحالة: ${dep.healthStatus}`
            : `${dep.domain} (:${dep.appPort}) — état « ${dep.healthStatus} » en ${dep.environment}.`,
          contextSlug: 'deploy',
          suggestedCategory: 'bug',
          suggestedPriority: 'critical',
          suggestedIdeaTitle: `Vérification prioritaire du service ${dep.name}`,
          suggestedIdeaMessage: `Le déploiement ${dep.name} (${dep.domain}) affiche l’état « ${dep.healthStatus} » en environnement ${dep.environment}. Merci de planifier un diagnostic.`,
        });
      } else if (!dep.hardened) {
        items.push({
          id: `dep-harden-${dep.id}`,
          severity: 'warning',
          title: isAr ? `تحصين أمني موصى به: ${dep.name}` : `Durcissement recommandé : ${dep.name}`,
          detail: isAr
            ? `بيئة ${dep.environment} غير محصّنة بعد.`
            : `Service actif en ${dep.environment} sans profil de durcissement complet.`,
          contextSlug: 'deploy',
          suggestedCategory: 'security',
          suggestedPriority: 'high',
          suggestedIdeaTitle: `Durcir le service ${dep.name} (${dep.environment})`,
          suggestedIdeaMessage: `Merci d’activer le durcissement conteneur et de vérifier les en-têtes de sécurité pour ${dep.name}.`,
        });
      }
    }

    for (const r of repos) {
      if (r.stateLabel === 'Conflit' || r.conflicts.length > 0) {
        const proj = projects.find((p) => p.id === (r.repo.projectId || 'proj-default'));
        items.push({
          id: `repo-conflict-${r.repo.id}`,
          severity: 'critical',
          title: isAr ? `تعارض Git: ${r.repo.name}` : `Conflit Git détecté : ${r.repo.name}`,
          detail: isAr
            ? `${r.conflicts.length} ملف(ات) متعارضة في ${proj?.name || 'المشروع'}.`
            : `${r.conflicts.length} fichier(s) en conflit dans « ${proj?.name || 'Projet'} ».`,
          projectId: proj?.id,
          contextSlug: proj?.slug,
          suggestedCategory: 'bug',
          suggestedPriority: 'high',
          suggestedIdeaTitle: `Résoudre le conflit Git sur ${r.repo.name}`,
          suggestedIdeaMessage: `Le dépôt ${r.repo.name} présente ${r.conflicts.length} conflit(s) à arbitrer afin de reprendre le déploiement.`,
        });
      }
    }

    for (const row of projectRows) {
      if (row.total > 0 && row.deployed === 0) {
        items.push({
          id: `proj-pending-${row.project.id}`,
          severity: 'info',
          title: isAr
            ? `مشروع جاهز للنشر: ${row.project.name}`
            : `Projet non déployé : ${row.project.name}`,
          detail: isAr
            ? `${row.total} مستودع(ات) بانتظار أول نشر.`
            : `${row.total} dépôt(s) créé(s) mais encore aucun déploiement actif.`,
          projectId: row.project.id,
          contextSlug: row.project.slug,
          suggestedCategory: 'feature',
          suggestedPriority: 'medium',
          suggestedIdeaTitle: `Planifier le déploiement de ${row.project.name}`,
          suggestedIdeaMessage: `Le projet « ${row.project.name} » contient ${row.total} dépôt(s) prêts à être intégrés au cycle de déploiement.`,
        });
      }
    }

    for (const fb of feedbacks) {
      if (fb.priority === 'critical' && fb.status === 'open') {
        items.push({
          id: `fb-crit-${fb.id}`,
          severity: 'warning',
          title: isAr ? `ملاحظة حرجة مفتوحة: ${fb.title}` : `Idée/anomalie critique ouverte : ${fb.title}`,
          detail: isAr
            ? `بواسطة ${fb.authorDisplayName}`
            : `Soumise par ${fb.authorDisplayName} — en attente de prise en charge.`,
          contextSlug: fb.contextTab || 'cellule',
          suggestedCategory: fb.category,
          suggestedPriority: 'critical',
          suggestedIdeaTitle: `Suivi prioritaire : ${fb.title}`,
          suggestedIdeaMessage: `Relance concernant le retour critique « ${fb.title} » afin de définir un responsable et une échéance.`,
        });
      }
    }

    return items.slice(0, 6);
  }, [feedbacks, filteredDeployments, isAr, projectRows, projects, repos]);

  // 7-day activity cadence bar chart computed from real logs
  const weeklyActivity = useMemo(() => {
    const days: Array<{ key: string; label: string; ok: number; err: number }> = [];
    const now = new Date();
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString(isAr ? 'ar-DZ' : 'fr-FR', { weekday: 'short' });
      days.push({ key, label: label.replace('.', ''), ok: 0, err: 0 });
    }
    const dayMap = new Map(days.map((d) => [d.key, d]));
    for (const log of logs) {
      const key = log.timestamp?.slice(0, 10);
      const bucket = key ? dayMap.get(key) : undefined;
      if (!bucket) continue;
      if (log.status === 'error' || log.status === 'conflict') {
        bucket.err += 1;
      } else {
        bucket.ok += 1;
      }
    }
    const maxCount = Math.max(1, ...days.map((d) => d.ok + d.err));
    return { days, maxCount, totalWeek: days.reduce((s, d) => s + d.ok + d.err, 0) };
  }, [isAr, logs]);

  const completeProjectsCount = useMemo(
    () => projectRows.filter((row) => row.status === 'complete').length,
    [projectRows]
  );

  const visibleProjectRows = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    const list = projectRows.filter((row) => {
      if (projectFilter !== 'all' && row.status !== projectFilter) return false;
      if (stackFilter && !row.stackIds.includes(stackFilter)) return false;
      if (!q) return true;
      return (
        row.project.name.toLowerCase().includes(q) ||
        row.project.slug.toLowerCase().includes(q) ||
        (row.project.description || '').toLowerCase().includes(q) ||
        row.repoNames.some((n) => n.includes(q))
      );
    });

    return list.sort((a, b) => {
      if (projectSort === 'progress-desc') return b.progressPct - a.progressPct || b.total - a.total;
      if (projectSort === 'progress-asc') return a.progressPct - b.progressPct || a.total - b.total;
      if (projectSort === 'name-asc') return a.project.name.localeCompare(b.project.name);
      return new Date(b.project.updatedAt).getTime() - new Date(a.project.updatedAt).getTime();
    });
  }, [projectFilter, projectRows, projectSearch, projectSort, stackFilter]);

  const filteredIdeas = useMemo(() => {
    if (ideaStatusFilter === 'all') return feedbacks.slice(0, 6);
    return feedbacks.filter((f) => f.status === ideaStatusFilter).slice(0, 6);
  }, [feedbacks, ideaStatusFilter]);

  const recentLogs = useMemo(() => logs.slice(0, 8), [logs]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    try {
      await Promise.all([Promise.resolve(onRefresh()), loadFeedbacks()]);
      onNotify(isAr ? 'تم تحديث لوحة القيادة' : 'Tableau de pilotage actualisé.');
    } finally {
      setRefreshing(false);
    }
  };

  const prefillIdeaAndScroll = (payload: {
    title: string;
    message: string;
    category: FeedbackCategory;
    priority: FeedbackPriority;
    contextSlug?: string;
  }) => {
    setDashboardFocus((prev) => (prev === 'progress' ? 'all' : prev));
    setIdeaTitle(payload.title);
    setIdeaMessage(payload.message);
    setIdeaCategory(payload.category);
    setIdeaPriority(payload.priority);
    if (payload.contextSlug) setIdeaProjectCtx(payload.contextSlug);
    requestAnimationFrame(() => {
      ideaFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      ideaTitleRef.current?.focus();
    });
  };

  const handleExportCsv = () => {
    const headers = [
      'Projet',
      'Slug',
      'Dépôts Total',
      'Backend',
      'Frontend Web',
      'Mobile (RN)',
      'Dépôts Déployés',
      'Dépôts Sains',
      'Avancement (%)',
      'Objectif (%)',
      'Statut',
      'Stacks',
      'Dernière MAJ',
    ];
    const rows = projectRows.map((row) => [
      row.project.name,
      row.project.slug,
      row.total,
      row.backend,
      row.frontend,
      row.mobile,
      row.deployed,
      row.healthy,
      row.progressPct,
      targetPct,
      row.status,
      row.stackIds.map(formatRelativeLabel).join(' / '),
      row.project.updatedAt,
    ]);
    const csvLines = [
      headers.map(sanitizeCsvCell).join(','),
      ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
    ];
    const blob = new Blob(['\uFEFF' + csvLines.join('\r\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rapport-cellule-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(isAr ? 'تم تصدير التقرير بصيغة CSV' : 'Rapport exécutif CSV exporté.');
  };

  const handleExportJson = () => {
    const snapshot = {
      generatedAt: new Date().toISOString(),
      environmentFilter: envFilter,
      targetProgressPct: targetPct,
      kpis: stats,
      attentionItems: attentionItems.map(({ severity, title, detail }) => ({
        severity,
        title,
        detail,
      })),
      stacks: stackDistribution,
      projects: projectRows.map((r) => ({
        id: r.project.id,
        name: r.project.name,
        slug: r.project.slug,
        totalRepos: r.total,
        backend: r.backend,
        frontendWeb: r.frontend,
        mobile: r.mobile,
        deployed: r.deployed,
        healthy: r.healthy,
        progressPct: r.progressPct,
        status: r.status,
        stacks: r.stackIds,
      })),
      deployments: filteredDeployments.map((d) => ({
        name: d.name,
        domain: d.domain,
        environment: d.environment,
        port: d.appPort,
        slot: d.activeSlot,
        healthStatus: d.healthStatus,
        hardened: d.hardened,
      })),
    };
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: 'application/json;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `snapshot-cellule-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(isAr ? 'تم تصدير لقطة JSON بنجاح' : 'Instantané exécutif JSON exporté.');
  };

  const handleCopyDigest = async () => {
    const envLabel =
      envFilter === 'all' ? 'Tous environnements' : envFilter === 'production' ? 'Production' : 'Staging';
    const gapText =
      stats.gapToTarget <= 0
        ? `Objectif ${targetPct}% atteint !`
        : `${stats.gapToTarget} pts restants avant l’objectif ${targetPct}%`;
    const lines = [
      `📊 Résumé Exécutif — Cellule (${envLabel})`,
      `Date : ${new Date().toLocaleDateString('fr-FR')} ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`,
      `• Avancement global : ${stats.progressPct}% (${stats.deployedCount}/${stats.totalRepos} dépôts déployés, ${stats.healthyCount} sains) — ${gapText}`,
      `• Projets actifs : ${stats.totalProjects} (${completeProjectsCount} à 100%)`,
      `• Répartition dépôts : ${stats.backendRepos} Backend · ${stats.frontendWebRepos} Web · ${stats.mobileRepos} Mobile`,
      `• Déploiements : ${stats.totalDeployments} (${stats.prodDeployments} Prod / ${stats.stagingDeployments} Staging · ${stats.hardenedPct}% durcis · ${stats.degradedCount} alerte(s))`,
      `• Idées & retours : ${stats.totalIdeas} (${stats.openIdeas} ouverts, ${stats.inReviewIdeas} en étude, ${stats.plannedIdeas} planifiés, ${stats.resolvedIdeas} réalisés)`,
      '',
      ...(attentionItems.length > 0
        ? [
            'Points de vigilance :',
            ...attentionItems.map((it) => `! ${it.title} — ${it.detail}`),
            '',
          ]
        : []),
      'Avancement par projet :',
      ...projectRows.slice(0, 15).map(
        (row) => `- ${row.project.name} : ${row.progressPct}% (${row.deployed}/${row.total} déployés)`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedDigest(true);
      onNotify(isAr ? 'تم نسخ الملخص التنفيذي' : 'Résumé exécutif copié dans le presse-papiers.');
      setTimeout(() => setCopiedDigest(false), 2000);
    } catch {
      onNotify(isAr ? 'تعذر النسخ التلقائي' : 'Impossible de copier automatiquement.', true);
    }
  };

  const handleSubmitIdea = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const title = ideaTitle.trim();
    const message = ideaMessage.trim();
    if (!title || !message) {
      onNotify(
        isAr
          ? 'يرجى إدخال عنوان الفكرة ووصفها.'
          : 'Veuillez renseigner un titre et un descriptif pour votre idée.',
        true
      );
      return;
    }
    setSubmittingIdea(true);
    try {
      await api.createFeedback({
        title,
        message,
        category: ideaCategory,
        priority: ideaPriority,
        rating: ideaRating > 0 ? ideaRating : null,
        contextTab: ideaProjectCtx,
      });
      setIdeaTitle('');
      setIdeaMessage('');
      setIdeaRating(0);
      await loadFeedbacks();
      onNotify(
        isAr
          ? 'تم إرسال الفكرة بنجاح إلى الفريق!'
          : 'Idée enregistrée et transmise à l’équipe.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Échec de l’envoi de l’idée.', true);
    } finally {
      setSubmittingIdea(false);
    }
  };

  const handleDeleteOwnIdea = async (id: string) => {
    setDeletingIdeaId(id);
    try {
      await api.deleteFeedback(id);
      setConfirmDeleteId(null);
      await loadFeedbacks();
      onNotify(isAr ? 'تم حذف الفكرة بنجاح.' : 'Idée supprimée.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible.', true);
    } finally {
      setDeletingIdeaId(null);
    }
  };

  const showProgressSections = dashboardFocus === 'all' || dashboardFocus === 'progress';
  const showIdeasSections = dashboardFocus === 'all' || dashboardFocus === 'ideas';
  const ForwardIcon = isAr ? ArrowLeft : ArrowRight;

  return (
    <div className="space-y-6 pb-8 print:space-y-4">
      {/* Executive Header Strip */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                <TrendingUp className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white tracking-tight truncate">
                {isAr ? 'لوحة قيادة الخلية' : 'Pilotage exécutif — Cellule'}
              </h2>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70 whitespace-nowrap shrink-0">
                <Eye className="w-3.5 h-3.5" />
                {isAr ? 'قراءة فقط' : 'Lecture seule'}
              </span>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              {isAr
                ? `${currentDisplayName ? `مرحباً ${currentDisplayName} — ` : ''}متابعة التقدم، نقاط الانتباه، الأهداف، واقتراح الأفكار والتحسينات.`
                : `${currentDisplayName ? `Bienvenue, ${currentDisplayName} — ` : ''}Suivi de l’avancement, points de vigilance, objectif cible et boîte à idées.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <button
              type="button"
              onClick={handleRefreshAll}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition whitespace-nowrap shrink-0 disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {isAr ? 'تحديث' : 'Actualiser'}
            </button>

            <button
              type="button"
              onClick={handleCopyDigest}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedDigest ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              {copiedDigest
                ? isAr
                  ? 'تم النسخ'
                  : 'Copié'
                : isAr
                  ? 'نسخ الملخص'
                  : 'Copier résumé'}
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>

            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5" />
              JSON
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 text-white text-xs font-medium hover:bg-slate-800 dark:hover:bg-emerald-500 transition whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              {isAr ? 'طباعة' : 'Imprimer'}
            </button>
          </div>
        </div>

        {/* Executive Controls Row: View Focus, Environment Slice, Target Goal */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5"
              role="group"
              aria-label={isAr ? 'نطاق العرض' : 'Mode de vue'}
            >
              {(
                [
                  { id: 'all', labelFr: 'Vue complète', labelAr: 'عرض شامل' },
                  { id: 'progress', labelFr: 'Risques & Projets', labelAr: 'المخاطر والمشاريع' },
                  { id: 'ideas', labelFr: 'Idées & Feuille de route', labelAr: 'الأفكار والخارطة' },
                ] as const
              ).map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setDashboardFocus(v.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition whitespace-nowrap shrink-0 cursor-pointer ${
                    dashboardFocus === v.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {isAr ? v.labelAr : v.labelFr}
                </button>
              ))}
            </div>

            <div
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5"
              role="group"
              aria-label={isAr ? 'تصفية البيئة' : 'Filtrer par environnement'}
            >
              {(
                [
                  { id: 'all', labelFr: 'Tous env.', labelAr: 'الكل' },
                  { id: 'production', labelFr: 'Prod', labelAr: 'إنتاج' },
                  { id: 'staging', labelFr: 'Staging', labelAr: 'تجريبي' },
                ] as const
              ).map((env) => (
                <button
                  key={env.id}
                  type="button"
                  onClick={() => setEnvFilter(env.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition whitespace-nowrap shrink-0 cursor-pointer ${
                    envFilter === env.id
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {isAr ? env.labelAr : env.labelFr}
                </button>
              ))}
            </div>
          </div>

          <div className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <Target className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span className="whitespace-nowrap">{isAr ? 'الهدف:' : 'Objectif cible :'}</span>
            <div className="inline-flex items-center gap-1">
              {[70, 80, 90, 100].map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => handleChangeTarget(val)}
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold tabular-nums transition border cursor-pointer ${
                    targetPct === val
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {val}%
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Executive KPI Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {isAr ? 'التقدم الإجمالي' : 'Avancement global'}
            </span>
            <TrendingUp className="w-4 h-4 text-emerald-500 shrink-0" />
          </div>
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                {stats.progressPct}%
              </span>
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                / {targetPct}%
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden relative">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                style={{ width: `${stats.progressPct}%` }}
              />
            </div>
          </div>
          <span
            className={`text-[11px] tabular-nums ${
              stats.gapToTarget <= 0
                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {stats.gapToTarget <= 0
              ? isAr
                ? 'تم بلوغ الهدف!'
                : `Objectif ${targetPct}% atteint !`
              : isAr
                ? `متبقٍ ${stats.gapToTarget}% لبلوغ الهدف`
                : `Reste ${stats.gapToTarget} pts avant ${targetPct}%`}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {isAr ? 'المشاريع النشطة' : 'Projets actifs'}
            </span>
            <Folder className="w-4 h-4 text-sky-500 shrink-0" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {stats.totalProjects}
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {isAr
              ? `${completeProjectsCount} مكتمل 100%`
              : `${completeProjectsCount} à 100% déployés`}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {isAr ? 'المستودعات' : 'Dépôts suivis'}
            </span>
            <GitBranch className="w-4 h-4 text-indigo-500 shrink-0" />
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
            {stats.totalRepos}
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {stats.backendRepos} Back · {stats.frontendWebRepos} Web · {stats.mobileRepos} Mob
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {isAr ? 'الخدمات المنشورة' : 'Déploiements'}
            </span>
            <Rocket className="w-4 h-4 text-cyan-500 shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {stats.totalDeployments}
            </span>
            <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 tabular-nums">
              {stats.hardenedPct}% {isAr ? 'محصّن' : 'durcis'}
            </span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {stats.prodDeployments} Prod · {stats.stagingDeployments} Staging
            {stats.degradedCount > 0 ? ` · ${stats.degradedCount} alerte(s)` : ''}
          </span>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-2 col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {isAr ? 'الأفكار والملاحظات' : 'Idées & Retours'}
            </span>
            <Lightbulb className="w-4 h-4 text-amber-500 shrink-0" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {stats.totalIdeas}
            </span>
            {stats.avgRating && (
              <span className="inline-flex items-center gap-0.5 text-xs font-medium text-amber-600 dark:text-amber-400 tabular-nums">
                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                {stats.avgRating}
              </span>
            )}
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {stats.openIdeas} {isAr ? 'مفتوحة' : 'ouverts'} · {stats.plannedIdeas}{' '}
            {isAr ? 'مخططة' : 'planifiés'} · {stats.resolvedIdeas}{' '}
            {isAr ? 'منجزة' : 'réalisés'}
          </span>
        </div>
      </section>

      {showProgressSections && (
        <>
          {/* Smart Executive Attention Strip */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {isAr ? 'نقاط تتطلب انتباهك' : 'À votre attention — Points de vigilance'}
                </h3>
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {attentionItems.length}
              </span>
            </div>

            {attentionItems.length === 0 ? (
              <div className="flex items-center gap-2.5 px-3.5 py-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/70 dark:border-emerald-800/60 text-xs text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {isAr
                    ? 'الوضع سليم حالياً: لا توجد تعارضات أو تنبيهات حرجة مفتوحة.'
                    : 'Tout est au vert : aucun conflit Git, service dégradé ou alerte critique en attente.'}
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {attentionItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 flex flex-col justify-between gap-2.5"
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className={`mt-1 w-2 h-2 rounded-full shrink-0 ${
                          item.severity === 'critical'
                            ? 'bg-rose-500'
                            : item.severity === 'warning'
                              ? 'bg-amber-500'
                              : 'bg-sky-500'
                        }`}
                      />
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {item.title}
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                          {item.detail}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1 print:hidden">
                      {item.projectId && (
                        <button
                          type="button"
                          onClick={() => onOpenProject(item.projectId!)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          {isAr ? 'معاينة المشروع' : 'Consulter'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          prefillIdeaAndScroll({
                            title: item.suggestedIdeaTitle,
                            message: item.suggestedIdeaMessage,
                            category: item.suggestedCategory,
                            priority: item.suggestedPriority,
                            contextSlug: item.contextSlug,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300/70 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/70 transition whitespace-nowrap cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        {isAr ? 'اقتراح إجراء' : 'Proposer une action'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Distribution, 7-day Cadence & Interactive Stack Filters */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {isAr ? 'توزيع التقدم' : 'État global & rôles'}
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {stats.syncedRepos}/{stats.totalRepos} {isAr ? 'متزامن' : 'sync'}
                </span>
              </div>

              {(() => {
                const total = Math.max(stats.totalRepos, 1);
                const healthyW = (stats.healthyCount / total) * 100;
                const degradedW = (Math.max(0, stats.deployedCount - stats.healthyCount) / total) * 100;
                const pendingW = Math.max(0, 100 - healthyW - degradedW);
                return (
                  <div className="space-y-2">
                    <div className="h-3 w-full rounded-full overflow-hidden flex bg-slate-100 dark:bg-slate-800">
                      <div
                        className="h-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${healthyW}%` }}
                      />
                      <div
                        className="h-full bg-amber-400 transition-all duration-300"
                        style={{ width: `${degradedW}%` }}
                      />
                      <div
                        className="h-full bg-slate-200 dark:bg-slate-700 transition-all duration-300"
                        style={{ width: `${pendingW}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" />
                        {isAr ? 'سليم' : 'Sains'} ({stats.healthyCount})
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-amber-400" />
                        {isAr ? 'تنبيه' : 'Alerte'} ({Math.max(0, stats.deployedCount - stats.healthyCount)})
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                        {isAr ? 'معلق' : 'Attente'} ({Math.max(0, stats.totalRepos - stats.deployedCount)})
                      </span>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="space-y-0.5">
                  <div className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 text-[11px]">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Back
                  </div>
                  <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
                    {stats.backendRepos}
                  </div>
                </div>
                <div className="space-y-0.5">
                  <div className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 text-[11px]">
                    <Globe className="w-3.5 h-3.5" />
                    Web
                  </div>
                  <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
                    {stats.frontendWebRepos}
                  </div>
                </div>
                <div className="space-y-0.5">
                  <div className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 text-[11px]">
                    <Smartphone className="w-3.5 h-3.5" />
                    Mobile
                  </div>
                  <div className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
                    {stats.mobileRepos}
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                <span>
                  Slots : <strong className="text-slate-700 dark:text-slate-200">{stats.blueSlots}</strong> blue ·{' '}
                  <strong className="text-slate-700 dark:text-slate-200">{stats.greenSlots}</strong> green
                </span>
                <span>
                  {isAr ? 'التحصين:' : 'Sécurité :'}{' '}
                  <strong className="text-emerald-600 dark:text-emerald-400">{stats.hardenedPct}%</strong>
                </span>
              </div>
            </div>

            {/* 7-Day Activity Cadence Chart */}
            <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <BarChart3 className="w-4 h-4 text-sky-500" />
                  {isAr ? 'نشاط آخر 7 أيام' : 'Cadence (7 derniers jours)'}
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {weeklyActivity.totalWeek} {isAr ? 'حدث' : 'evt.'}
                </span>
              </div>

              <div className="flex items-end justify-between gap-2 h-28 pt-2">
                {weeklyActivity.days.map((day) => {
                  const total = day.ok + day.err;
                  const heightPct = total === 0 ? 6 : Math.max(12, Math.round((total / weeklyActivity.maxCount) * 100));
                  const errPct = total === 0 ? 0 : Math.round((day.err / total) * 100);
                  return (
                    <div
                      key={day.key}
                      className="flex-1 flex flex-col items-center gap-1.5 h-full justify-end"
                      title={`${day.key} — ${day.ok} OK, ${day.err} alerte(s)`}
                    >
                      <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                        {total > 0 ? total : ''}
                      </span>
                      <div className="w-full max-w-[28px] h-20 rounded-md bg-slate-100 dark:bg-slate-800/70 flex flex-col justify-end overflow-hidden">
                        <div
                          className="w-full flex flex-col justify-end transition-all duration-300"
                          style={{ height: `${heightPct}%` }}
                        >
                          {errPct > 0 && (
                            <div
                              className="w-full bg-rose-500"
                              style={{ height: `${errPct}%` }}
                            />
                          )}
                          <div
                            className={`w-full flex-1 ${
                              total === 0 ? 'bg-slate-200 dark:bg-slate-700' : 'bg-sky-500'
                            }`}
                          />
                        </div>
                      </div>
                      <span className="text-[10px] text-slate-500 dark:text-slate-400 capitalize">
                        {day.label}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-sm bg-sky-500" />
                  {isAr ? 'مزامنة ناجحة' : 'Sync réussies'}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-sm bg-rose-500" />
                  {isAr ? 'أخطاء / تعارضات' : 'Erreurs / conflits'}
                </span>
              </div>
            </div>

            {/* Interactive Stack Filter */}
            <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {isAr ? 'التقنيات (انقر للتصفية)' : 'Stacks (cliquer pour filtrer)'}
                </h3>
                {stackFilter ? (
                  <button
                    type="button"
                    onClick={() => setStackFilter(null)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    {isAr ? 'إلغاء' : 'Réinitialiser'}
                  </button>
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {stackDistribution.length}
                  </span>
                )}
              </div>

              {stackDistribution.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                  {isAr ? 'لا توجد مستودعات مسجلة بعد.' : 'Aucun dépôt enregistré pour le moment.'}
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  {stackDistribution.slice(0, 8).map((item) => {
                    const active = stackFilter === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setStackFilter(active ? null : item.id)}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-start transition cursor-pointer ${
                          active
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-400 dark:border-emerald-700'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-100 dark:border-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <StackLogoSvg id={item.id} className="w-4 h-4 shrink-0" />
                          <span className="text-xs font-medium text-slate-700 dark:text-slate-200 truncate">
                            {item.label}
                          </span>
                        </div>
                        <span className="text-xs font-semibold text-slate-900 dark:text-white tabular-nums shrink-0">
                          {item.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Project-by-Project Progress Table */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="p-5 border-b border-slate-100 dark:border-slate-800 space-y-3">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    {isAr ? 'تقدم المشاريع' : 'Avancement par projet'}
                    {stackFilter && (
                      <span className="ms-2 text-xs font-normal text-emerald-600 dark:text-emerald-400">
                        · {formatRelativeLabel(stackFilter)}
                      </span>
                    )}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isAr
                      ? 'انقر على أي مشروع لعرض مستودعاته بوضع القراءة فقط.'
                      : 'Cliquez sur un projet pour consulter ses dépôts en lecture seule.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 print:hidden">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute start-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={projectSearch}
                      onChange={(e) => setProjectSearch(e.target.value)}
                      placeholder={isAr ? 'بحث...' : 'Rechercher un projet...'}
                      className="ps-8 pe-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 w-48 sm:w-56"
                    />
                  </div>
                  <select
                    value={projectSort}
                    onChange={(e) => setProjectSort(e.target.value as ProjectSort)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                  >
                    <option value="progress-desc">
                      {isAr ? 'التقدم ↓' : 'Avancement ↓'}
                    </option>
                    <option value="progress-asc">
                      {isAr ? 'التقدم ↑' : 'Avancement ↑'}
                    </option>
                    <option value="name-asc">{isAr ? 'الاسم أ-ي' : 'Nom A–Z'}</option>
                    <option value="recent">{isAr ? 'الأحدث' : 'Plus récents'}</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 print:hidden">
                {(
                  [
                    { id: 'all', labelFr: 'Tous', labelAr: 'الكل' },
                    { id: 'complete', labelFr: '100% déployés', labelAr: 'مكتمل' },
                    { id: 'in-progress', labelFr: 'En cours', labelAr: 'قيد الإنجاز' },
                    { id: 'not-deployed', labelFr: 'Non déployés', labelAr: 'غير منشور' },
                    { id: 'alert', labelFr: 'Alertes / Conflits', labelAr: 'تنبيهات' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setProjectFilter(f.id)}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium transition border whitespace-nowrap shrink-0 cursor-pointer ${
                      projectFilter === f.id
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-emerald-600 dark:border-emerald-600'
                        : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {isAr ? f.labelAr : f.labelFr}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              {visibleProjectRows.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  {isAr
                    ? 'لا توجد مشاريع مطابقة لمرشحات البحث.'
                    : 'Aucun projet ne correspond à ces critères.'}
                </div>
              ) : (
                <table className="w-full text-start border-collapse">
                  <thead>
                    <tr className="bg-slate-50/70 dark:bg-slate-950/60 border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-4 text-start">{isAr ? 'المشروع' : 'Projet'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'التقنيات' : 'Stacks'}</th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'المستودعات' : 'Dépôts'}</th>
                      <th className="py-2.5 px-3 text-start min-w-[160px]">
                        {isAr ? 'التقدم' : 'Avancement'}
                      </th>
                      <th className="py-2.5 px-3 text-start">{isAr ? 'الحالة' : 'Statut'}</th>
                      <th className="py-2.5 px-4 text-end print:hidden">{isAr ? 'عرض' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                    {visibleProjectRows.map((row) => (
                      <tr
                        key={row.project.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition"
                      >
                        <td className="py-3 px-4 max-w-[260px]">
                          <div className="font-medium text-slate-900 dark:text-white truncate">
                            {row.project.name}
                          </div>
                          {row.project.description && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {row.project.description}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5">
                            {row.stackIds.slice(0, 4).map((sid) => (
                              <span
                                key={sid}
                                title={formatRelativeLabel(sid)}
                                className="w-6 h-6 rounded-md bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0"
                              >
                                <StackLogoSvg id={sid} className="w-4 h-4" />
                              </span>
                            ))}
                            {row.stackIds.length > 4 && (
                              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                +{row.stackIds.length - 4}
                              </span>
                            )}
                            {row.stackIds.length === 0 && (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-xs text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap">
                          {row.total} ({row.backend}B · {row.frontend}W
                          {row.mobile > 0 ? ` · ${row.mobile}M` : ''})
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-2.5">
                            <div className="h-2 flex-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  row.status === 'alert'
                                    ? 'bg-amber-500'
                                    : row.status === 'complete'
                                      ? 'bg-emerald-500'
                                      : row.status === 'in-progress'
                                        ? 'bg-sky-500'
                                        : 'bg-slate-300 dark:bg-slate-600'
                                }`}
                                style={{ width: `${row.progressPct}%` }}
                              />
                            </div>
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 tabular-nums w-9 text-end shrink-0">
                              {row.progressPct}%
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                            {row.deployed}/{row.total} {isAr ? 'منشور' : 'déployés'}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          {row.status === 'complete' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70">
                              <CheckCircle2 className="w-3 h-3" />
                              {isAr ? 'مكتمل' : 'Complet'}
                            </span>
                          )}
                          {row.status === 'in-progress' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70">
                              <Activity className="w-3 h-3" />
                              {isAr ? 'قيد الإنجاز' : 'En cours'}
                            </span>
                          )}
                          {row.status === 'alert' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70">
                              <AlertTriangle className="w-3 h-3" />
                              {isAr ? 'تنبيه' : 'Alerte'}
                            </span>
                          )}
                          {row.status === 'not-deployed' && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700">
                              <Clock className="w-3 h-3" />
                              {isAr ? 'في الانتظار' : 'En attente'}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-end print:hidden">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                prefillIdeaAndScroll({
                                  title: `Recommandation sur le projet ${row.project.name}`,
                                  message: `Suivi du projet « ${row.project.name} » (${row.progressPct}% déployé, ${row.deployed}/${row.total} dépôts) : `,
                                  category: 'feature',
                                  priority: row.status === 'alert' ? 'high' : 'medium',
                                  contextSlug: row.project.slug,
                                })
                              }
                              title={isAr ? 'اقتراح فكرة لهذا المشروع' : 'Proposer une idée sur ce projet'}
                              className="inline-flex items-center justify-center w-7 h-7 rounded-lg border border-slate-200 dark:border-slate-700 text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition cursor-pointer"
                            >
                              <Lightbulb className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenProject(row.project.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              {isAr ? 'معاينة' : 'Consulter'}
                              <ForwardIcon className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          {/* Deployments & Recent Activity */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Rocket className="w-4 h-4 text-cyan-500" />
                  {isAr ? 'حالة الخدمات المنشورة' : 'Services déployés'}
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {filteredDeployments.length}
                </span>
              </div>
              {filteredDeployments.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  {isAr
                    ? 'لا توجد خدمات منشورة ضمن هذا المرشح.'
                    : 'Aucun service déployé sur ce périmètre.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-72 overflow-y-auto pe-1">
                  {filteredDeployments.map((dep) => (
                    <div key={dep.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            dep.healthStatus === 'healthy' ? 'bg-emerald-500' : 'bg-amber-500'
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {dep.name}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                            {dep.domain} · :{dep.appPort}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
                        {dep.hardened && (
                          <span title={isAr ? 'محصّن أمنياً' : 'Service durci'}>
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                          </span>
                        )}
                        <span className="uppercase font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {dep.environment === 'production' ? 'Prod' : 'Staging'}
                        </span>
                        <span className="font-mono text-slate-600 dark:text-slate-300">
                          {dep.activeSlot}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <Activity className="w-4 h-4 text-sky-500" />
                  {isAr ? 'آخر الأنشطة' : 'Activité récente'}
                </h3>
                <button
                  type="button"
                  onClick={() => onOpenTab('logs')}
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0 print:hidden cursor-pointer"
                >
                  {isAr ? 'عرض الكل' : 'Tout voir'}
                  <ForwardIcon className="w-3 h-3" />
                </button>
              </div>
              {recentLogs.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  {isAr ? 'لا توجد سجلات نشاط حديثة.' : 'Aucune activité récente enregistrée.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-72 overflow-y-auto pe-1">
                  {recentLogs.map((log) => (
                    <div key={log.id} className="py-2.5 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div
                          className={`mt-0.5 w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${
                            log.status === 'error'
                              ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                              : log.status === 'conflict'
                                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {log.direction === 'github-to-server' ? (
                            <ArrowDownLeft className="w-3.5 h-3.5" />
                          ) : (
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 dark:text-white truncate">
                            {log.repoName}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                            {log.summary}
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] text-slate-400 tabular-nums whitespace-nowrap shrink-0">
                        {formatShortDate(log.timestamp, isAr)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {showIdeasSections && (
        /* Express Ideas Box + Idea Templates + Interactive Roadmap */
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 print:hidden">
          <form
            ref={ideaFormRef}
            onSubmit={handleSubmitIdea}
            className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <MessageSquarePlus className="w-4 h-4 text-amber-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {isAr ? 'صندوق الأفكار والتحسينات السريع' : 'Boîte à idées & améliorations express'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onOpenTab('feedback')}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isAr ? 'إدارة كل الأفكار' : 'Voir toutes les idées'}
                <ForwardIcon className="w-3 h-3" />
              </button>
            </div>

            {/* 1-Click Strategic Idea Templates */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                {isAr ? 'قوالب أفكار جاهزة بنقرة واحدة:' : 'Modèles d’idées rapides (pré-remplissage) :'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {IDEA_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() =>
                      prefillIdeaAndScroll({
                        title: isAr ? tpl.titleAr : tpl.titleFr,
                        message: isAr ? tpl.bodyAr : tpl.bodyFr,
                        category: tpl.category,
                        priority: tpl.priority,
                      })
                    }
                    className="px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:border-amber-400 dark:hover:border-amber-700 hover:bg-amber-50/70 dark:hover:bg-amber-950/30 transition whitespace-nowrap cursor-pointer"
                  >
                    {isAr ? tpl.labelAr : tpl.labelFr}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                ref={ideaTitleRef}
                type="text"
                value={ideaTitle}
                onChange={(e) => setIdeaTitle(e.target.value)}
                maxLength={140}
                placeholder={
                  isAr ? 'عنوان الفكرة أو الاقتراح...' : 'Titre de l’idée ou de l’amélioration...'
                }
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              />

              <select
                value={ideaCategory}
                onChange={(e) => setIdeaCategory(e.target.value as FeedbackCategory)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isAr ? opt.labelAr : opt.labelFr}
                  </option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={ideaPriority}
                  onChange={(e) => setIdeaPriority(e.target.value as FeedbackPriority)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                >
                  {PRIORITY_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {isAr ? opt.labelAr : opt.labelFr}
                    </option>
                  ))}
                </select>

                <select
                  value={ideaProjectCtx}
                  onChange={(e) => setIdeaProjectCtx(e.target.value)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                >
                  <option value="cellule">{isAr ? 'الخلية (عام)' : 'Cellule (Général)'}</option>
                  <option value="deploy">{isAr ? 'النشر' : 'Déploiements'}</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.slug}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <textarea
                value={ideaMessage}
                onChange={(e) => setIdeaMessage(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                    void handleSubmitIdea();
                  }
                }}
                rows={4}
                maxLength={2000}
                placeholder={
                  isAr
                    ? 'اشرح فكرتك أو الهدف المرجو منها... (Ctrl+Enter للإرسال)'
                    : 'Décrivez votre idée, le besoin métier ou l’amélioration souhaitée... (Ctrl+Entrée pour envoyer)'
                }
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 resize-y"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-500 dark:text-slate-400 me-1">
                  {isAr ? 'التقييم:' : 'Satisfaction :'}
                </span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setIdeaRating(ideaRating === n ? 0 : n)}
                    aria-label={`${n}/5`}
                    className="p-0.5 rounded hover:scale-110 transition cursor-pointer"
                  >
                    <Star
                      className={`w-4 h-4 ${
                        n <= ideaRating
                          ? 'fill-amber-400 text-amber-400'
                          : 'text-slate-300 dark:text-slate-600'
                      }`}
                    />
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                {(ideaTitle || ideaMessage) && (
                  <button
                    type="button"
                    onClick={() => {
                      setIdeaTitle('');
                      setIdeaMessage('');
                      setIdeaRating(0);
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
                  >
                    {isAr ? 'مسح' : 'Effacer'}
                  </button>
                )}
                <button
                  type="submit"
                  disabled={submittingIdea || !ideaTitle.trim() || !ideaMessage.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {submittingIdea
                    ? isAr
                      ? 'جاري الإرسال...'
                      : 'Envoi...'
                    : isAr
                      ? 'إرسال الفكرة'
                      : 'Envoyer l’idée'}
                </button>
              </div>
            </div>
          </form>

          {/* Mini Idea Roadmap with Status Filters & Author Delete */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Lightbulb className="w-4 h-4 text-amber-500" />
                {isAr ? 'متابعة الأفكار المقترحة' : 'Feuille de route des idées'}
              </h3>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {feedbacks.length}
              </span>
            </div>

            {/* Interactive Status Filter Counters */}
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', labelFr: 'Toutes', labelAr: 'الكل', count: stats.totalIdeas },
                  { id: 'open', labelFr: 'Ouvertes', labelAr: 'مفتوحة', count: stats.openIdeas },
                  { id: 'in-review', labelFr: 'Étude', labelAr: 'دراسة', count: stats.inReviewIdeas },
                  { id: 'planned', labelFr: 'Planifiées', labelAr: 'مخططة', count: stats.plannedIdeas },
                  { id: 'resolved', labelFr: 'Réalisées', labelAr: 'منجزة', count: stats.resolvedIdeas },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setIdeaStatusFilter(st.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium border transition tabular-nums cursor-pointer ${
                    ideaStatusFilter === st.id
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-emerald-600 dark:border-emerald-600'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {isAr ? st.labelAr : st.labelFr} ({st.count})
                </button>
              ))}
            </div>

            {feedbackLoading ? (
              <div className="py-8 text-center text-xs text-slate-400">
                {isAr ? 'جاري التحميل...' : 'Chargement...'}
              </div>
            ) : filteredIdeas.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {isAr
                  ? 'لا توجد أفكار ضمن هذا المرشح.'
                  : 'Aucune idée dans cette catégorie pour le moment.'}
              </div>
            ) : (
              <div className="space-y-2.5 flex-1 max-h-[380px] overflow-y-auto pe-1">
                {filteredIdeas.map((item) => {
                  const st = STATUS_META[item.status] || STATUS_META.open;
                  const isOwn =
                    Boolean(currentUsername) &&
                    item.authorUsername.toLowerCase() === currentUsername!.toLowerCase();
                  return (
                    <div
                      key={item.id}
                      className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white line-clamp-1">
                          {item.title}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-medium border whitespace-nowrap shrink-0 ${st.cls}`}
                        >
                          {isAr ? st.labelAr : st.labelFr}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 line-clamp-2">
                        {item.message}
                      </p>
                      {item.adminNote && (
                        <div className="px-2.5 py-1.5 rounded-md bg-cyan-50/70 dark:bg-cyan-950/40 border border-cyan-200/60 dark:border-cyan-800/60 text-[11px] text-cyan-800 dark:text-cyan-200">
                          <span className="font-semibold">
                            {isAr ? 'رد SecOps: ' : 'Réponse SecOps : '}
                          </span>
                          {item.adminNote}
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 pt-0.5">
                        <span className="truncate">
                          {item.authorDisplayName} · {formatShortDate(item.createdAt, isAr)}
                        </span>
                        {isOwn && (
                          confirmDeleteId === item.id ? (
                            <span className="inline-flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={deletingIdeaId === item.id}
                                onClick={() => void handleDeleteOwnIdea(item.id)}
                                className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-medium cursor-pointer"
                              >
                                {isAr ? 'تأكيد' : 'Oui'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[10px] text-slate-600 dark:text-slate-300 cursor-pointer"
                              >
                                {isAr ? 'إلغاء' : 'Non'}
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(item.id)}
                              title={isAr ? 'حذف فكرتي' : 'Supprimer mon idée'}
                              className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-500 transition cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
