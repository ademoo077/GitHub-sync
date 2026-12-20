import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Star,
  Trash2,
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

const CATEGORY_OPTIONS: ReadonlyArray<{ value: FeedbackCategory; label: string }> = [
  { value: 'feature', label: 'Nouvelle fonctionnalité' },
  { value: 'bug', label: 'Bug / Anomalie' },
  { value: 'ux', label: 'Ergonomie / UI' },
  { value: 'security', label: 'Sécurité / SecOps' },
  { value: 'performance', label: 'Performance' },
  { value: 'other', label: 'Autre' },
];

const PRIORITY_OPTIONS: ReadonlyArray<{ value: FeedbackPriority; label: string }> = [
  { value: 'low', label: 'Basse' },
  { value: 'medium', label: 'Moyenne' },
  { value: 'high', label: 'Haute' },
  { value: 'critical', label: 'Critique' },
];

const STATUS_OPTIONS: ReadonlyArray<{ value: FeedbackStatus; label: string }> = [
  { value: 'open', label: 'Ouvert' },
  { value: 'in-review', label: 'En analyse' },
  { value: 'planned', label: 'Planifié' },
  { value: 'resolved', label: 'Résolu' },
  { value: 'closed', label: 'Fermé' },
];

const CONTEXT_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'general', label: 'Plateforme générale' },
  { value: 'platforms', label: 'Plateformes & Sécurité' },
  { value: 'deploy', label: 'Studio de Déploiement' },
  { value: 'frontend-hub', label: 'Frontend Hub / API Sync' },
  { value: 'sync', label: 'Git Sync' },
  { value: 'docker', label: 'Docker & Conteneurs' },
  { value: 'team', label: 'Gestion Équipe' },
  { value: 'logs', label: 'Journal' },
];

function categoryBadgeClass(cat: FeedbackCategory): string {
  switch (cat) {
    case 'bug':
      return 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30';
    case 'security':
      return 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/30';
    case 'feature':
      return 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/30';
    case 'ux':
      return 'bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/30';
    case 'performance':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    default:
      return 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/30';
  }
}

function priorityBadgeClass(p: FeedbackPriority): string {
  switch (p) {
    case 'critical':
      return 'bg-red-600/15 text-red-700 dark:text-red-300 border-red-500/40';
    case 'high':
      return 'bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/30';
    case 'medium':
      return 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/30';
    default:
      return 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/30';
  }
}

function statusBadgeClass(s: FeedbackStatus): string {
  switch (s) {
    case 'resolved':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30';
    case 'planned':
      return 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/30';
    case 'in-review':
      return 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30';
    case 'closed':
      return 'bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-500/30';
    default:
      return 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30';
  }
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

  // Form state
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [category, setCategory] = useState<FeedbackCategory>('feature');
  const [priority, setPriority] = useState<FeedbackPriority>('medium');
  const [contextTab, setContextTab] = useState<string>(
    initialContextTab && initialContextTab !== 'feedback' ? initialContextTab : 'general'
  );
  const [rating, setRating] = useState<number | null>(5);

  // Filters & inline lead response drafts
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | FeedbackStatus>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | FeedbackCategory>('all');
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});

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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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

  const handleUpdate = async (
    id: string,
    patch: { status?: FeedbackStatus; adminNote?: string | null }
  ) => {
    setUpdatingId(id);
    try {
      const res = await api.updateFeedback(id, patch);
      setFeedbacks((prev) => prev.map((f) => (f.id === id ? res.feedback : f)));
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return feedbacks.filter((fb) => {
      if (statusFilter !== 'all' && fb.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && fb.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        fb.title.toLowerCase().includes(q) ||
        fb.message.toLowerCase().includes(q) ||
        fb.authorUsername.toLowerCase().includes(q) ||
        (fb.adminNote || '').toLowerCase().includes(q)
      );
    });
  }, [feedbacks, search, statusFilter, categoryFilter]);

  const counts = useMemo(() => {
    const open = feedbacks.filter((f) => f.status === 'open').length;
    const inProgress = feedbacks.filter(
      (f) => f.status === 'in-review' || f.status === 'planned'
    ).length;
    const resolved = feedbacks.filter((f) => f.status === 'resolved').length;
    return { total: feedbacks.length, open, inProgress, resolved };
  }, [feedbacks]);

  return (
    <div className="space-y-6">
      {/* Header + Stats */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <MessageSquarePlus className="w-5 h-5 text-cyan-600 dark:text-cyan-400" />
              <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Retours &amp; Feedbacks Plateforme
              </h1>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Signalez un bug, proposez une amélioration ou remontez une remarque sécurité ou UX directement à l&apos;équipe SecOps.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F]">
              <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {counts.total}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Total</div>
            </div>
            <div className="px-3 py-2 rounded-lg border border-blue-500/20 bg-blue-500/5">
              <div className="text-base font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
                {counts.open}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Ouverts</div>
            </div>
            <div className="px-3 py-2 rounded-lg border border-amber-500/20 bg-amber-500/5">
              <div className="text-base font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                {counts.inProgress}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">En cours</div>
            </div>
            <div className="px-3 py-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5">
              <div className="text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {counts.resolved}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Résolus</div>
            </div>
          </div>
        </div>
      </div>

      {/* Layout: Form + Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Submit Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Soumettre un feedback
            </h2>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {currentUsername || 'Opérateur'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label
                htmlFor="fb-category"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Catégorie
              </label>
              <select
                id="fb-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
              >
                {CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="fb-priority"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Priorité
              </label>
              <select
                id="fb-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as FeedbackPriority)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
              >
                {PRIORITY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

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
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
              >
                {CONTEXT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Satisfaction (optionnel)
              </span>
              <div className="flex items-center gap-1 py-1.5">
                {[1, 2, 3, 4, 5].map((star) => {
                  const active = rating !== null && star <= rating;
                  return (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRating((prev) => (prev === star ? null : star))}
                      aria-label={`Note ${star} sur 5`}
                      className={`p-1 rounded transition-colors cursor-pointer ${
                        active
                          ? 'text-amber-400 hover:text-amber-300'
                          : 'text-slate-300 dark:text-slate-700 hover:text-amber-400/70'
                      }`}
                    >
                      <Star className={`w-4 h-4 ${active ? 'fill-current' : ''}`} />
                    </button>
                  );
                })}
                {rating !== null && (
                  <span className="ml-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {rating}/5
                  </span>
                )}
              </div>
            </div>
          </div>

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
              placeholder="Ex: Ajouter un export des logs Docker..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="fb-message"
              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Description détaillée
            </label>
            <textarea
              id="fb-message"
              required
              minLength={5}
              maxLength={2000}
              rows={5}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Décrivez le comportement observé, les étapes pour reproduire ou l'amélioration souhaitée..."
              className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 resize-y"
            />
            <div className="text-[11px] font-mono text-slate-400 text-right">
              {message.length}/2000
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm shadow-cyan-950/30 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{submitting ? 'Envoi en cours...' : 'Envoyer le feedback'}</span>
          </button>
        </form>

        {/* Feedback List */}
        <div className="lg:col-span-7 space-y-4">
          {/* Filter bar */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-3.5 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher un feedback..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-200"
              />
            </div>

            <select
              aria-label="Filtrer par statut"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | FeedbackStatus)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200"
            >
              <option value="all">Tous les statuts</option>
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
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-slate-700 dark:text-slate-200"
            >
              <option value="all">Toutes catégories</option>
              {CATEGORY_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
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
                className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-[#0C121D] text-red-700 dark:text-red-300 hover:bg-red-50 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Réessayer
              </button>
            </div>
          )}

          {loading ? (
            <div className="h-44 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] animate-pulse" />
          ) : filtered.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-10 text-center space-y-2">
              <MessageSquarePlus className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Aucun feedback trouvé
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Utilisez le formulaire ci-contre pour soumettre votre premier retour sur la plateforme.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((fb) => {
                const canDelete =
                  isSecOpsLead ||
                  (currentUsername &&
                    fb.authorUsername.toLowerCase() === currentUsername.toLowerCase());
                const catLabel =
                  CATEGORY_OPTIONS.find((c) => c.value === fb.category)?.label || fb.category;
                const priLabel =
                  PRIORITY_OPTIONS.find((p) => p.value === fb.priority)?.label || fb.priority;
                const statusLabel =
                  STATUS_OPTIONS.find((s) => s.value === fb.status)?.label || fb.status;
                const ctxLabel =
                  CONTEXT_OPTIONS.find((c) => c.value === fb.contextTab)?.label || fb.contextTab;

                return (
                  <article
                    key={fb.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${statusBadgeClass(
                              fb.status
                            )}`}
                          >
                            {statusLabel}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-medium rounded border ${categoryBadgeClass(
                              fb.category
                            )}`}
                          >
                            {catLabel}
                          </span>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-mono rounded border ${priorityBadgeClass(
                              fb.priority
                            )}`}
                          >
                            Priorité : {priLabel}
                          </span>
                          {ctxLabel && (
                            <span className="px-2 py-0.5 text-[11px] font-mono rounded border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                              {ctxLabel}
                            </span>
                          )}
                        </div>

                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {fb.title}
                        </h3>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {fb.rating !== null && (
                          <div
                            className="inline-flex items-center gap-0.5 text-amber-400 text-xs font-mono"
                            title={`Note ${fb.rating}/5`}
                          >
                            <Star className="w-3.5 h-3.5 fill-current" />
                            <span>{fb.rating}</span>
                          </div>
                        )}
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

                    <p className="text-xs text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                      {fb.message}
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                      <span>
                        Par <strong className="text-slate-700 dark:text-slate-200">{fb.authorDisplayName}</strong> ({fb.authorUsername})
                      </span>
                      <span>
                        {new Date(fb.createdAt).toLocaleString('fr-FR', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </span>
                    </div>

                    {/* Admin Note Display */}
                    {fb.adminNote && !isSecOpsLead && (
                      <div className="rounded-lg border border-cyan-500/30 bg-cyan-50/50 dark:bg-cyan-950/20 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          <span>Réponse SecOps {fb.reviewedBy ? `(${fb.reviewedBy})` : ''}</span>
                        </div>
                        <p className="whitespace-pre-wrap">{fb.adminNote}</p>
                      </div>
                    )}

                    {/* SecOps Lead Triage Controls */}
                    {isSecOpsLead && (
                      <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800/80 space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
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
                              handleUpdate(fb.id, {
                                status: e.target.value as FeedbackStatus,
                              })
                            }
                            className="px-2.5 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-200"
                          >
                            {STATUS_OPTIONS.map((s) => (
                              <option key={s.value} value={s.value}>
                                {s.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={noteDrafts[fb.id] ?? fb.adminNote ?? ''}
                            onChange={(e) =>
                              setNoteDrafts((prev) => ({ ...prev, [fb.id]: e.target.value }))
                            }
                            placeholder="Ajouter une réponse ou note de suivi SecOps..."
                            className="flex-1 px-2.5 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-800 dark:text-slate-200"
                          />
                          <button
                            type="button"
                            disabled={updatingId === fb.id}
                            onClick={() =>
                              handleUpdate(fb.id, {
                                adminNote: noteDrafts[fb.id] ?? fb.adminNote ?? '',
                              })
                            }
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border border-cyan-500/40 bg-cyan-50/70 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300 hover:bg-cyan-100 dark:hover:bg-cyan-950/50 disabled:opacity-50 cursor-pointer shrink-0"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Enregistrer note</span>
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
