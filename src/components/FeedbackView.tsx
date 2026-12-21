import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Eye,
  FileText,
  Flame,
  HelpCircle,
  Layers,
  ListFilter,
  MessageSquarePlus,
  Monitor,
  Palette,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  User,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { ConfirmDialog } from './ConfirmDialog';
import type {
  FeedbackCategory,
  FeedbackItem,
  FeedbackPriority,
  FeedbackStatus,
  OperatorRole,
} from '../types';

interface FeedbackViewProps {
  userRole: OperatorRole;
  currentUsername?: string;
  initialContextTab?: string;
  realtimeTick?: number;
  onNotify: (message: string, isError?: boolean) => void;
}

type StatusFilter = 'all' | 'in-progress' | FeedbackStatus;
type SortMode = 'newest' | 'oldest' | 'priority' | 'rating';

const CATEGORY_OPTIONS: ReadonlyArray<{
  value: FeedbackCategory;
  label: string;
  shortLabel: string;
  icon: typeof Sparkles;
  activeClass: string;
  toneClass: string;
  template: string;
}> = [
  {
    value: 'feature',
    label: 'Nouvelle fonctionnalité',
    shortLabel: 'Fonctionnalité',
    icon: Sparkles,
    activeClass:
      'border-cyan-500/60 bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
    toneClass: 'text-cyan-700 dark:text-cyan-300',
    template:
      'Besoin :\n- \n\nValeur ajoutée :\n- \n\nCas d’usage concret :\n- ',
  },
  {
    value: 'bug',
    label: 'Bug / Anomalie',
    shortLabel: 'Bug',
    icon: Bug,
    activeClass:
      'border-red-500/60 bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300',
    toneClass: 'text-red-600 dark:text-red-400',
    template:
      'Étapes pour reproduire :\n1. \n2. \n\nComportement observé :\n- \n\nComportement attendu :\n- ',
  },
  {
    value: 'ux',
    label: 'Ergonomie / UI',
    shortLabel: 'Ergonomie / UI',
    icon: Palette,
    activeClass:
      'border-violet-500/60 bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300',
    toneClass: 'text-violet-700 dark:text-violet-300',
    template:
      'Écran ou fenêtre concernée :\n- \n\nPoint de friction actuel :\n- \n\nAmélioration proposée :\n- ',
  },
  {
    value: 'security',
    label: 'Sécurité / SecOps',
    shortLabel: 'Sécurité',
    icon: ShieldAlert,
    activeClass:
      'border-amber-500/60 bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300',
    toneClass: 'text-amber-700 dark:text-amber-400',
    template:
      'Périmètre concerné :\n- \n\nRisque ou anomalie identifiée :\n- \n\nRecommandation :\n- ',
  },
  {
    value: 'performance',
    label: 'Performance',
    shortLabel: 'Performance',
    icon: Zap,
    activeClass:
      'border-emerald-500/60 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
    toneClass: 'text-emerald-700 dark:text-emerald-300',
    template:
      'Action ou page lente :\n- \n\nTemps constaté / volume :\n- \n\nEnvironnement :\n- ',
  },
  {
    value: 'other',
    label: 'Autre',
    shortLabel: 'Autre',
    icon: HelpCircle,
    activeClass:
      'border-slate-500/60 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200',
    toneClass: 'text-slate-600 dark:text-slate-300',
    template: 'Contexte :\n- \n\nDétail de la demande :\n- ',
  },
];

const PRIORITY_OPTIONS: ReadonlyArray<{
  value: FeedbackPriority;
  label: string;
  weight: number;
  dotClass: string;
  activeClass: string;
  toneClass: string;
}> = [
  {
    value: 'low',
    label: 'Basse',
    weight: 1,
    dotClass: 'bg-slate-400',
    activeClass:
      'border-slate-400 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200',
    toneClass: 'text-slate-500 dark:text-slate-400',
  },
  {
    value: 'medium',
    label: 'Moyenne',
    weight: 2,
    dotClass: 'bg-sky-500',
    activeClass:
      'border-sky-500/60 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300',
    toneClass: 'text-sky-600 dark:text-sky-400',
  },
  {
    value: 'high',
    label: 'Haute',
    weight: 3,
    dotClass: 'bg-orange-500',
    activeClass:
      'border-orange-500/60 bg-orange-50 dark:bg-orange-500/15 text-orange-700 dark:text-orange-300',
    toneClass: 'text-orange-600 dark:text-orange-400 font-medium',
  },
  {
    value: 'critical',
    label: 'Critique',
    weight: 4,
    dotClass: 'bg-red-500',
    activeClass:
      'border-red-500/60 bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300',
    toneClass: 'text-red-600 dark:text-red-400 font-semibold',
  },
];

const STATUS_OPTIONS: ReadonlyArray<{
  value: FeedbackStatus;
  label: string;
  icon: typeof Clock;
  toneClass: string;
  barClass: string;
  stepIndex: number;
}> = [
  {
    value: 'open',
    label: 'Ouvert',
    icon: Clock,
    toneClass: 'text-blue-700 dark:text-blue-300 font-semibold',
    barClass: 'bg-blue-500',
    stepIndex: 0,
  },
  {
    value: 'in-review',
    label: 'En analyse',
    icon: Eye,
    toneClass: 'text-amber-700 dark:text-amber-300 font-semibold',
    barClass: 'bg-amber-500',
    stepIndex: 1,
  },
  {
    value: 'planned',
    label: 'Planifié',
    icon: Layers,
    toneClass: 'text-cyan-700 dark:text-cyan-300 font-semibold',
    barClass: 'bg-cyan-500',
    stepIndex: 2,
  },
  {
    value: 'resolved',
    label: 'Résolu',
    icon: CheckCircle2,
    toneClass: 'text-emerald-700 dark:text-emerald-300 font-semibold',
    barClass: 'bg-emerald-500',
    stepIndex: 3,
  },
  {
    value: 'closed',
    label: 'Fermé',
    icon: Archive,
    toneClass: 'text-slate-500 dark:text-slate-400 font-medium',
    barClass: 'bg-slate-400 dark:bg-slate-600',
    stepIndex: -1,
  },
];

const CONTEXT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'general', label: 'Plateforme générale' },
  { value: 'projects', label: 'Projets & Dépôts' },
  { value: 'platforms', label: 'Plateformes & Sécurité' },
  { value: 'deploy', label: 'Studio de Déploiement' },
  { value: 'frontend-hub', label: 'Frontend Hub / API Sync' },
  { value: 'sync', label: 'Git Sync' },
  { value: 'docker', label: 'Docker & Conteneurs' },
  { value: 'team', label: 'Gestion Équipe' },
  { value: 'logs', label: 'Journal' },
];

const RATING_LABELS: Record<number, string> = {
  1: 'Critique',
  2: 'À revoir',
  3: 'Correct',
  4: 'Bon',
  5: 'Excellent',
};

const TRIAGE_STEPS: ReadonlyArray<{ label: string; key: FeedbackStatus }> = [
  { key: 'open', label: 'Ouvert' },
  { key: 'in-review', label: 'Analyse' },
  { key: 'planned', label: 'Planifié' },
  { key: 'resolved', label: 'Résolu' },
];

function formatRelativeFr(iso: string): string {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.round((Date.now() - ts) / 1000);
  if (diffSec < 60) return "à l'instant";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `il y a ${diffMin} min`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `il y a ${diffHours} h`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `il y a ${diffDays} j`;
  return new Date(iso).toLocaleDateString('fr-FR', { dateStyle: 'short' });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'OP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function RoleIcon({ role, className }: { role: OperatorRole; className: string }) {
  if (role === 'secops-lead') return <ShieldCheck className={className} />;
  if (role === 'cellule-lead') return <Eye className={className} />;
  if (role === 'frontend-dev') return <Monitor className={className} />;
  return <Server className={className} />;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function FeedbackView({
  userRole,
  currentUsername,
  initialContextTab,
  realtimeTick = 0,
  onNotify,
}: FeedbackViewProps) {
  const isSecOpsLead = userRole === 'secops-lead';

  const [feedbacks, setFeedbacks] = useState<FeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<FeedbackItem | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  // Form state
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState<FeedbackCategory>('feature');
  const [priority, setPriority] = useState<FeedbackPriority>('medium');
  const [contextTab, setContextTab] = useState<string>(
    initialContextTab && initialContextTab !== 'feedback' ? initialContextTab : 'general'
  );
  const [rating, setRating] = useState<number | null>(5);
  const [hoverRating, setHoverRating] = useState<number | null>(null);

  // Filters, sorting & inline lead response drafts
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FeedbackCategory>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | FeedbackPriority>('all');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [onlyMine, setOnlyMine] = useState(false);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

  // Keep module context in sync when navigating from another tab
  useEffect(() => {
    if (
      initialContextTab &&
      initialContextTab !== 'feedback' &&
      CONTEXT_OPTIONS.some((c) => c.value === initialContextTab)
    ) {
      setContextTab(initialContextTab);
    }
  }, [initialContextTab]);

  const loadFeedbacks = useCallback(async () => {
    setLoadError(null);
    setLoading(true);
    try {
      const res = await api.listFeedbacks();
      setFeedbacks(res.feedbacks);
      setNoteDrafts((prev) => {
        const next = { ...prev };
        for (const fb of res.feedbacks) {
          if (next[fb.id] === undefined) {
            next[fb.id] = fb.adminNote || '';
          }
        }
        return next;
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur chargement des feedbacks';
      setLoadError(msg);
      onNotify(msg, true);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadFeedbacks();
  }, [loadFeedbacks]);

  useEffect(() => {
    if (realtimeTick > 0) {
      void loadFeedbacks();
    }
  }, [loadFeedbacks, realtimeTick]);

  const submitFeedback = async () => {
    if (submitting) return;
    if (title.trim().length < 3) {
      onNotify('Le titre doit contenir au moins 3 caractères.', true);
      return;
    }
    if (message.trim().length < 5) {
      onNotify('Le détail du feedback doit contenir au moins 5 caractères.', true);
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.createFeedback({
        title: title.trim(),
        message: message.trim(),
        category,
        priority,
        rating,
        contextTab,
      });
      setFeedbacks((prev) => [res.feedback, ...prev]);
      setTitle('');
      setMessage('');
      onNotify('Feedback envoyé et enregistré avec succès.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Envoi du feedback impossible.', true);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitFeedback();
  };

  const handleApplyTemplate = () => {
    const meta = CATEGORY_OPTIONS.find((c) => c.value === category);
    if (!meta) return;
    setMessage((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return meta.template;
      return `${trimmed}\n\n${meta.template}`;
    });
  };

  const handleUpdate = async (
    id: string,
    patch: { status?: FeedbackStatus; adminNote?: string | null }
  ) => {
    setUpdatingId(id);
    try {
      const res = await api.updateFeedback(id, patch);
      setFeedbacks((prev) => prev.map((f) => (f.id === id ? res.feedback : f)));
      if (patch.adminNote !== undefined) {
        setNoteDrafts((prev) => ({ ...prev, [id]: res.feedback.adminNote || '' }));
      }
      onNotify('Feedback mis à jour.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Mise à jour impossible.', true);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setUpdatingId(id);
    try {
      await api.deleteFeedback(id);
      setFeedbacks((prev) => prev.filter((f) => f.id !== id));
      onNotify('Feedback supprimé.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression impossible.', true);
    } finally {
      setUpdatingId(null);
    }
  };

  const handleCopyFeedback = async (fb: FeedbackItem) => {
    const catLabel = CATEGORY_OPTIONS.find((c) => c.value === fb.category)?.label || fb.category;
    const priLabel = PRIORITY_OPTIONS.find((p) => p.value === fb.priority)?.label || fb.priority;
    const statusLabel = STATUS_OPTIONS.find((s) => s.value === fb.status)?.label || fb.status;
    const lines = [
      `[${statusLabel}] ${fb.title}`,
      `Catégorie : ${catLabel} | Priorité : ${priLabel} | Module : ${fb.contextTab || 'general'}`,
      `Auteur : ${fb.authorDisplayName} (${fb.authorUsername})`,
      '',
      fb.message,
    ];
    if (fb.adminNote) {
      lines.push('', `Réponse SecOps : ${fb.adminNote}`);
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedId(fb.id);
      onNotify('Résumé du feedback copié.');
      window.setTimeout(() => setCopiedId((curr) => (curr === fb.id ? null : curr)), 1800);
    } catch {
      onNotify('Impossible d’accéder au presse-papiers.', true);
    }
  };

  const hasActiveFilters =
    search.trim().length > 0 ||
    statusFilter !== 'all' ||
    categoryFilter !== 'all' ||
    priorityFilter !== 'all' ||
    onlyMine;

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setCategoryFilter('all');
    setPriorityFilter('all');
    setOnlyMine(false);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = feedbacks.filter((fb) => {
      if (statusFilter === 'in-progress') {
        if (fb.status !== 'in-review' && fb.status !== 'planned') return false;
      } else if (statusFilter !== 'all' && fb.status !== statusFilter) {
        return false;
      }
      if (categoryFilter !== 'all' && fb.category !== categoryFilter) return false;
      if (priorityFilter !== 'all' && fb.priority !== priorityFilter) return false;
      if (
        onlyMine &&
        currentUsername &&
        fb.authorUsername.toLowerCase() !== currentUsername.toLowerCase()
      ) {
        return false;
      }
      if (!q) return true;
      return (
        fb.title.toLowerCase().includes(q) ||
        fb.message.toLowerCase().includes(q) ||
        fb.authorUsername.toLowerCase().includes(q) ||
        fb.authorDisplayName.toLowerCase().includes(q) ||
        (fb.adminNote || '').toLowerCase().includes(q) ||
        (fb.contextTab || '').toLowerCase().includes(q)
      );
    });

    const priorityWeight = (p: FeedbackPriority) =>
      PRIORITY_OPTIONS.find((opt) => opt.value === p)?.weight ?? 0;

    return [...list].sort((a, b) => {
      if (sortMode === 'oldest') {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (sortMode === 'priority') {
        const diff = priorityWeight(b.priority) - priorityWeight(a.priority);
        if (diff !== 0) return diff;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (sortMode === 'rating') {
        const diff = (b.rating ?? 0) - (a.rating ?? 0);
        if (diff !== 0) return diff;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [feedbacks, search, statusFilter, categoryFilter, priorityFilter, onlyMine, currentUsername, sortMode]);

  const stats = useMemo(() => {
    const open = feedbacks.filter((f) => f.status === 'open').length;
    const inReview = feedbacks.filter((f) => f.status === 'in-review').length;
    const planned = feedbacks.filter((f) => f.status === 'planned').length;
    const resolved = feedbacks.filter((f) => f.status === 'resolved').length;
    const closed = feedbacks.filter((f) => f.status === 'closed').length;
    const criticalOpen = feedbacks.filter(
      (f) => f.priority === 'critical' && f.status !== 'resolved' && f.status !== 'closed'
    ).length;
    const rated = feedbacks.filter((f) => f.rating !== null);
    const avgRating =
      rated.length > 0
        ? rated.reduce((sum, f) => sum + (f.rating ?? 0), 0) / rated.length
        : null;

    return {
      total: feedbacks.length,
      open,
      inReview,
      planned,
      inProgress: inReview + planned,
      resolved,
      closed,
      criticalOpen,
      avgRating,
      ratedCount: rated.length,
    };
  }, [feedbacks]);

  const handleExportCsv = () => {
    if (filtered.length === 0) {
      onNotify('Aucun feedback à exporter.', true);
      return;
    }
    const headers = [
      'ID',
      'Date',
      'Statut',
      'Catégorie',
      'Priorité',
      'Module',
      'Note',
      'Titre',
      'Description',
      'Auteur',
      'Rôle',
      'Réponse SecOps',
      'Revu par',
    ];
    const rows = filtered.map((fb) => [
      escapeCsvCell(fb.id),
      escapeCsvCell(new Date(fb.createdAt).toISOString()),
      escapeCsvCell(STATUS_OPTIONS.find((s) => s.value === fb.status)?.label || fb.status),
      escapeCsvCell(CATEGORY_OPTIONS.find((c) => c.value === fb.category)?.label || fb.category),
      escapeCsvCell(PRIORITY_OPTIONS.find((p) => p.value === fb.priority)?.label || fb.priority),
      escapeCsvCell(fb.contextTab || 'general'),
      escapeCsvCell(fb.rating ?? ''),
      escapeCsvCell(fb.title),
      escapeCsvCell(fb.message),
      escapeCsvCell(`${fb.authorDisplayName} (${fb.authorUsername})`),
      escapeCsvCell(fb.authorRole),
      escapeCsvCell(fb.adminNote || ''),
      escapeCsvCell(fb.reviewedBy || ''),
    ]);
    const csv = '\uFEFF' + [headers.map(escapeCsvCell).join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `feedbacks-plateforme-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    onNotify(`${filtered.length} feedback(s) exporté(s) en CSV.`);
  };

  const displayedRating = hoverRating ?? rating;
  const activeCategoryMeta = CATEGORY_OPTIONS.find((c) => c.value === category)!;

  return (
    <div className="space-y-6">
      {/* Header + Interactive KPI Strip */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-cyan-50 dark:bg-cyan-500/10 border border-cyan-200/80 dark:border-cyan-500/25 flex items-center justify-center shrink-0">
              <MessageSquarePlus className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  Retours &amp; Feedbacks Plateforme
                </h1>
                {stats.criticalOpen > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPriorityFilter('critical');
                      setStatusFilter('open');
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer tabular-nums"
                  >
                    <Flame className="w-3.5 h-3.5" />
                    {stats.criticalOpen} critique{stats.criticalOpen > 1 ? 's' : ''}
                  </button>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Signalez un bug, proposez une évolution ou remontez une remarque ergonomie ou sécurité directement à l&apos;équipe SecOps.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              className="h-9 inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => void loadFeedbacks()}
              disabled={loading}
              aria-label="Actualiser les feedbacks"
              className="h-9 inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Actualiser</span>
            </button>
          </div>
        </div>

        {/* Clickable KPI Filter Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            aria-pressed={statusFilter === 'all'}
            className={`px-3.5 py-2.5 rounded-lg border text-start transition-colors cursor-pointer ${
              statusFilter === 'all'
                ? 'border-slate-400 dark:border-slate-500 bg-slate-100 dark:bg-slate-800/80'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total
              </span>
              <ListFilter className="w-3.5 h-3.5 text-slate-400" />
            </div>
            <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {stats.total}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter((prev) => (prev === 'open' ? 'all' : 'open'))}
            aria-pressed={statusFilter === 'open'}
            className={`px-3.5 py-2.5 rounded-lg border text-start transition-colors cursor-pointer ${
              statusFilter === 'open'
                ? 'border-blue-500/70 bg-blue-50 dark:bg-blue-500/15'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] hover:border-blue-400/50'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Ouverts
              </span>
              <Clock className="w-3.5 h-3.5 text-blue-500" />
            </div>
            <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
              {stats.open}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setStatusFilter((prev) => (prev === 'in-progress' ? 'all' : 'in-progress'))
            }
            aria-pressed={statusFilter === 'in-progress'}
            className={`px-3.5 py-2.5 rounded-lg border text-start transition-colors cursor-pointer ${
              statusFilter === 'in-progress'
                ? 'border-amber-500/70 bg-amber-50 dark:bg-amber-500/15'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] hover:border-amber-400/50'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                En cours
              </span>
              <Eye className="w-3.5 h-3.5 text-amber-500" />
            </div>
            <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {stats.inProgress}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setStatusFilter((prev) => (prev === 'resolved' ? 'all' : 'resolved'))}
            aria-pressed={statusFilter === 'resolved'}
            className={`px-3.5 py-2.5 rounded-lg border text-start transition-colors cursor-pointer ${
              statusFilter === 'resolved'
                ? 'border-emerald-500/70 bg-emerald-50 dark:bg-emerald-500/15'
                : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] hover:border-emerald-400/50'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Résolus
              </span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            </div>
            <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {stats.resolved}
            </div>
          </button>

          <div className="col-span-2 sm:col-span-1 px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Satisfaction
              </span>
              <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
            </div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {stats.avgRating !== null ? stats.avgRating.toFixed(1) : '—'}
              </span>
              {stats.avgRating !== null && (
                <span className="text-[11px] font-mono tabular-nums text-slate-400">
                  /5 ({stats.ratedCount})
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Distribution bar */}
        {stats.total > 0 && (
          <div className="space-y-1.5">
            <div
              className="h-1.5 w-full rounded-full overflow-hidden flex bg-slate-100 dark:bg-slate-800"
              role="img"
              aria-label={`Répartition: ${stats.open} ouverts, ${stats.inReview} en analyse, ${stats.planned} planifiés, ${stats.resolved} résolus, ${stats.closed} fermés`}
            >
              {[
                { key: 'open', count: stats.open, cls: 'bg-blue-500', label: 'Ouverts' },
                { key: 'in-review', count: stats.inReview, cls: 'bg-amber-500', label: 'En analyse' },
                { key: 'planned', count: stats.planned, cls: 'bg-cyan-500', label: 'Planifiés' },
                { key: 'resolved', count: stats.resolved, cls: 'bg-emerald-500', label: 'Résolus' },
                { key: 'closed', count: stats.closed, cls: 'bg-slate-400 dark:bg-slate-600', label: 'Fermés' },
              ]
                .filter((seg) => seg.count > 0)
                .map((seg) => (
                  <div
                    key={seg.key}
                    className={`${seg.cls} h-full transition-all duration-300`}
                    style={{ width: `${(seg.count / stats.total) * 100}%` }}
                    title={`${seg.label} : ${seg.count}`}
                  />
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-blue-500" />
                Ouverts {stats.open}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                En analyse {stats.inReview}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-cyan-500" />
                Planifiés {stats.planned}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                Résolus {stats.resolved}
              </span>
              {stats.closed > 0 && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-600" />
                  Fermés {stats.closed}
                </span>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Layout: Form + Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Submit Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 lg:sticky lg:top-20 lg:self-start rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800/80">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Nouveau retour
            </h2>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
              <RoleIcon role={userRole} className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
              {currentUsername || 'Opérateur'}
            </span>
          </div>

          {/* Interactive Category Grid */}
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Catégorie
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {CATEGORY_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = category === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategory(opt.value)}
                    className={`flex items-center gap-1.5 px-2.5 py-2 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? opt.activeClass
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{opt.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Priority Segmented Control */}
          <div className="space-y-1.5">
            <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Priorité
            </span>
            <div className="grid grid-cols-4 gap-1.5">
              {PRIORITY_OPTIONS.map((opt) => {
                const active = priority === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPriority(opt.value)}
                    className={`flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? opt.activeClass
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${opt.dotClass}`} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Module & Rating */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div className="space-y-1">
              <label
                htmlFor="fb-context"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Module concerné
              </label>
              <select
                id="fb-context"
                value={contextTab}
                onChange={(e) => setContextTab(e.target.value)}
                className="w-full h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
              >
                {CONTEXT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Note (optionnel)
                </span>
                {displayedRating !== null && (
                  <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                    {RATING_LABELS[displayedRating]}
                  </span>
                )}
              </div>
              <div
                className="h-9 flex items-center gap-1 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                onMouseLeave={() => setHoverRating(null)}
              >
                {[1, 2, 3, 4, 5].map((star) => {
                  const active = displayedRating !== null && star <= displayedRating;
                  return (
                    <button
                      key={star}
                      type="button"
                      onMouseEnter={() => setHoverRating(star)}
                      onClick={() => setRating((prev) => (prev === star ? null : star))}
                      aria-label={`Note ${star} sur 5 — ${RATING_LABELS[star]}`}
                      className={`p-1 rounded transition-transform cursor-pointer hover:scale-110 ${
                        active
                          ? 'text-amber-400'
                          : 'text-slate-300 dark:text-slate-700 hover:text-amber-400/70'
                      }`}
                    >
                      <Star className={`w-4 h-4 ${active ? 'fill-current' : ''}`} />
                    </button>
                  );
                })}
                {rating !== null && (
                  <span className="ms-auto text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {rating}/5
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Title */}
          <div className="space-y-1">
            <label
              htmlFor="fb-title"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Objet / Titre
            </label>
            <input
              id="fb-title"
              type="text"
              required
              minLength={3}
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex : Simplifier l’écran des dépôts dans les projets..."
              className="w-full h-9 px-3 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            />
          </div>

          {/* Description + Quick Template */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="fb-message"
                className="text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Description détaillée
              </label>
              <button
                type="button"
                onClick={handleApplyTemplate}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer whitespace-nowrap"
              >
                <FileText className="w-3 h-3" />
                <span>Insérer modèle {activeCategoryMeta.shortLabel}</span>
              </button>
            </div>
            <textarea
              id="fb-message"
              required
              minLength={5}
              maxLength={2000}
              rows={5}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void submitFeedback();
                }
              }}
              placeholder="Décrivez le comportement observé, les étapes pour reproduire ou l’amélioration souhaitée..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-y leading-relaxed focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
            />
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Astuce : Ctrl + Entrée pour envoyer</span>
              <span className="font-mono tabular-nums text-end">{message.length}/2000</span>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm shadow-cyan-950/30 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{submitting ? 'Envoi en cours...' : 'Envoyer le feedback'}</span>
          </button>
        </form>

        {/* Feedback Feed & Triage */}
        <div className="lg:col-span-7 space-y-4">
          {/* Unified Filter & Sort Toolbar */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Rechercher titre, auteur, module, note..."
                  className="w-full h-9 ps-8 pe-8 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    aria-label="Effacer la recherche"
                    className="absolute end-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {currentUsername && (
                <button
                  type="button"
                  aria-pressed={onlyMine}
                  onClick={() => setOnlyMine((v) => !v)}
                  className={`h-9 inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    onlyMine
                      ? 'border-cyan-500/60 bg-cyan-50 dark:bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                  <span>Mes retours</span>
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filtrer par statut"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                className="h-9 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
              >
                <option value="all">Tous statuts</option>
                <option value="in-progress">En cours (analyse / planifié)</option>
                {STATUS_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrer par catégorie"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'all' | FeedbackCategory)}
                className="h-9 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
              >
                <option value="all">Toutes catégories</option>
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filtrer par priorité"
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value as 'all' | FeedbackPriority)}
                className="h-9 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
              >
                <option value="all">Toutes priorités</option>
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p.value} value={p.value}>
                    Priorité {p.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Trier les feedbacks"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="h-9 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
              >
                <option value="newest">Plus récents</option>
                <option value="priority">Priorité haute</option>
                <option value="rating">Meilleure note</option>
                <option value="oldest">Plus anciens</option>
              </select>

              <div className="ms-auto flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex items-center gap-1 font-medium text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Réinitialiser</span>
                  </button>
                )}
                <span className="whitespace-nowrap">
                  {filtered.length} / {feedbacks.length}
                </span>
              </div>
            </div>
          </div>

          {loadError && (
            <div className="rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 fade-in">
              <div className="flex items-start gap-2 text-xs text-red-800 dark:text-red-200">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                <span>{loadError}</span>
              </div>
              <button
                type="button"
                onClick={() => void loadFeedbacks()}
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-[#0C121D] text-red-700 dark:text-red-300 hover:bg-red-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Réessayer
              </button>
            </div>
          )}

          {loading ? (
            <div className="space-y-3">
              {[0, 1].map((n) => (
                <div
                  key={n}
                  className="h-40 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse"
                />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-10 text-center space-y-3">
              <MessageSquarePlus className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  {hasActiveFilters
                    ? 'Aucun feedback ne correspond aux filtres'
                    : 'Aucun feedback enregistré'}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {hasActiveFilters
                    ? 'Modifiez vos critères de recherche ou réinitialisez les filtres actifs.'
                    : 'Utilisez le formulaire ci-contre pour soumettre votre premier retour sur la plateforme.'}
                </p>
              </div>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Réinitialiser les filtres</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((fb) => {
                const canDelete =
                  isSecOpsLead ||
                  (currentUsername &&
                    fb.authorUsername.toLowerCase() === currentUsername.toLowerCase());
                const catMeta =
                  CATEGORY_OPTIONS.find((c) => c.value === fb.category) || CATEGORY_OPTIONS[5];
                const priMeta =
                  PRIORITY_OPTIONS.find((p) => p.value === fb.priority) || PRIORITY_OPTIONS[1];
                const statusMeta =
                  STATUS_OPTIONS.find((s) => s.value === fb.status) || STATUS_OPTIONS[0];
                const ctxLabel =
                  CONTEXT_OPTIONS.find((c) => c.value === fb.contextTab)?.label || fb.contextTab;
                const CatIcon = catMeta.icon;
                const StatusIcon = statusMeta.icon;
                const isLong = fb.message.length > 340 || fb.message.split('\n').length > 6;
                const isExpanded = Boolean(expandedIds[fb.id]);
                const draftNote = noteDrafts[fb.id] ?? fb.adminNote ?? '';
                const isNoteDirty = draftNote.trim() !== (fb.adminNote || '').trim();
                const wasUpdated =
                  fb.updatedAt &&
                  Math.abs(new Date(fb.updatedAt).getTime() - new Date(fb.createdAt).getTime()) >
                    5000;

                return (
                  <article
                    key={fb.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 sm:p-5 space-y-3.5 transition-colors hover:border-slate-300 dark:hover:border-slate-700"
                  >
                    {/* Card Header */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                          <span className={`inline-flex items-center gap-1 ${statusMeta.toneClass}`}>
                            <StatusIcon className="w-3.5 h-3.5 shrink-0" />
                            <span>{statusMeta.label}</span>
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                            ·
                          </span>
                          <span className={`inline-flex items-center gap-1 ${catMeta.toneClass}`}>
                            <CatIcon className="w-3.5 h-3.5 shrink-0" />
                            <span>{catMeta.shortLabel}</span>
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                            ·
                          </span>
                          <span className={`inline-flex items-center gap-1.5 ${priMeta.toneClass}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${priMeta.dotClass}`} />
                            <span>{priMeta.label}</span>
                          </span>
                          {ctxLabel && (
                            <>
                              <span
                                aria-hidden="true"
                                className="text-slate-300 dark:text-slate-600"
                              >
                                ·
                              </span>
                              <span className="text-slate-500 dark:text-slate-400">{ctxLabel}</span>
                            </>
                          )}
                        </div>

                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug">
                          {fb.title}
                        </h3>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {fb.rating !== null && (
                          <div
                            className="inline-flex items-center gap-1 pe-1.5 text-amber-500 dark:text-amber-400 text-xs font-mono font-semibold tabular-nums"
                            title={`Satisfaction ${fb.rating}/5`}
                          >
                            <Star className="w-3.5 h-3.5 fill-current" />
                            <span>{fb.rating}</span>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleCopyFeedback(fb)}
                          aria-label={`Copier le feedback ${fb.title}`}
                          title="Copier le résumé"
                          className="p-1.5 rounded-md text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
                        >
                          {copiedId === fb.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {canDelete && (
                          <button
                            type="button"
                            disabled={updatingId === fb.id}
                            onClick={() => setDeleteTarget(fb)}
                            aria-label={`Supprimer le feedback ${fb.title}`}
                            title="Supprimer ce feedback"
                            className="p-1.5 rounded-md text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-50 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Message with optional expand/collapse */}
                    <div className="space-y-1">
                      <p
                        className={`text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed ${
                          isLong && !isExpanded ? 'line-clamp-5' : ''
                        }`}
                      >
                        {fb.message}
                      </p>
                      {isLong && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedIds((prev) => ({ ...prev, [fb.id]: !prev[fb.id] }))
                          }
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-700 dark:text-cyan-400 hover:underline cursor-pointer"
                        >
                          {isExpanded ? (
                            <>
                              <ChevronUp className="w-3.5 h-3.5" />
                              <span>Réduire</span>
                            </>
                          ) : (
                            <>
                              <ChevronDown className="w-3.5 h-3.5" />
                              <span>Afficher tout le message</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {/* Mini Triage Progress Track */}
                    {statusMeta.stepIndex >= 0 && (
                      <div
                        className="flex items-center gap-2 pt-0.5"
                        aria-label={`Progression : ${statusMeta.label}`}
                      >
                        {TRIAGE_STEPS.map((step, idx) => {
                          const reached = idx <= statusMeta.stepIndex;
                          const isCurrent = idx === statusMeta.stepIndex;
                          return (
                            <div key={step.key} className="flex-1 min-w-0 space-y-1">
                              <div
                                className={`h-1 rounded-full transition-colors ${
                                  reached
                                    ? statusMeta.barClass
                                    : 'bg-slate-200 dark:bg-slate-800'
                                }`}
                              />
                              <div
                                className={`text-[10px] truncate ${
                                  isCurrent
                                    ? 'font-semibold text-slate-800 dark:text-slate-200'
                                    : reached
                                    ? 'text-slate-500 dark:text-slate-400'
                                    : 'text-slate-400 dark:text-slate-600'
                                }`}
                              >
                                {step.label}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Author & Timestamp Footer */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <div className="inline-flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold text-[10px] inline-flex items-center justify-center shrink-0">
                          {getInitials(fb.authorDisplayName || fb.authorUsername)}
                        </span>
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <strong className="text-slate-700 dark:text-slate-200 font-semibold">
                            {fb.authorDisplayName}
                          </strong>
                          <span className="font-mono text-slate-400">@{fb.authorUsername}</span>
                          <RoleIcon role={fb.authorRole} className="w-3 h-3 text-slate-400 shrink-0" />
                        </span>
                      </div>

                      <div
                        className="font-mono tabular-nums flex items-center gap-2 shrink-0"
                        title={new Date(fb.createdAt).toLocaleString('fr-FR', {
                          dateStyle: 'full',
                          timeStyle: 'short',
                        })}
                      >
                        <span>{formatRelativeFr(fb.createdAt)}</span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span>
                          {new Date(fb.createdAt).toLocaleString('fr-FR', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                        </span>
                        {wasUpdated && (
                          <span className="text-slate-400" title={`Mis à jour le ${new Date(fb.updatedAt).toLocaleString('fr-FR')}`}>
                            (modifié)
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Non-lead SecOps Response Display */}
                    {fb.adminNote && !isSecOpsLead && (
                      <div className="rounded-lg bg-cyan-50/70 dark:bg-cyan-950/25 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200 space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>Réponse SecOps {fb.reviewedBy ? `· ${fb.reviewedBy}` : ''}</span>
                        </div>
                        <p className="whitespace-pre-wrap leading-relaxed">{fb.adminNote}</p>
                      </div>
                    )}

                    {/* SecOps Lead Triage Controls */}
                    {isSecOpsLead && (
                      <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <label
                              htmlFor={`status-${fb.id}`}
                              className="text-[11px] font-semibold text-slate-500 dark:text-slate-400"
                            >
                              Statut :
                            </label>
                            <select
                              id={`status-${fb.id}`}
                              value={fb.status}
                              disabled={updatingId === fb.id}
                              onChange={(e) =>
                                void handleUpdate(fb.id, {
                                  status: e.target.value as FeedbackStatus,
                                })
                              }
                              className="h-8 px-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                            >
                              {STATUS_OPTIONS.map((s) => (
                                <option key={s.value} value={s.value}>
                                  {s.label}
                                </option>
                              ))}
                            </select>

                            {fb.status !== 'resolved' && fb.status !== 'closed' && (
                              <button
                                type="button"
                                disabled={updatingId === fb.id}
                                onClick={() => void handleUpdate(fb.id, { status: 'resolved' })}
                                className="h-8 inline-flex items-center gap-1 px-2.5 text-[11px] font-semibold rounded-lg border border-emerald-500/40 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Marquer résolu</span>
                              </button>
                            )}
                          </div>

                          {isNoteDirty && (
                            <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                              Modifications non enregistrées
                            </span>
                          )}
                        </div>

                        <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
                          <textarea
                            rows={draftNote.includes('\n') ? 3 : 1}
                            value={draftNote}
                            onChange={(e) =>
                              setNoteDrafts((prev) => ({ ...prev, [fb.id]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                e.preventDefault();
                                void handleUpdate(fb.id, { adminNote: draftNote });
                              }
                            }}
                            placeholder="Ajouter une réponse ou note de suivi SecOps... (Ctrl+Entrée pour enregistrer)"
                            className="flex-1 min-h-9 px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-200 placeholder:text-slate-400 resize-y focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                          />
                          <button
                            type="button"
                            disabled={updatingId === fb.id || (!isNoteDirty && Boolean(fb.adminNote))}
                            onClick={() => void handleUpdate(fb.id, { adminNote: draftNote })}
                            className={`h-9 inline-flex items-center justify-center gap-1.5 px-3.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
                              isNoteDirty
                                ? 'border-cyan-500 bg-cyan-600 text-white hover:bg-cyan-500'
                                : 'border-cyan-500/40 bg-cyan-50/70 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-100 dark:hover:bg-cyan-950/50'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Enregistrer</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={deleteTarget !== null}
        tone="danger"
        busy={deleteTarget ? updatingId === deleteTarget.id : false}
        title="Supprimer ce feedback ?"
        description={
          deleteTarget
            ? `Le retour « ${deleteTarget.title} » sera retiré définitivement.`
            : ''
        }
        confirmLabel="Supprimer"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          const id = deleteTarget.id;
          try {
            await handleDelete(id);
          } finally {
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
}
