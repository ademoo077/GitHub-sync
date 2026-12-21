import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  Eye,
  EyeOff,
  KeyRound,
  LayoutTemplate,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import { api } from '../api';
import { ConfirmDialog } from './ConfirmDialog';
import type { OperatorRole, TeamUserView } from '../types';

interface TeamManagementViewProps {
  currentUsername?: string;
  realtimeTick?: number;
  onNotify: (msg: string, isError?: boolean) => void;
}

const ROLE_LABELS: Record<OperatorRole, string> = {
  'secops-lead': 'Responsable SecOps',
  'backend-dev': 'Développeur Backend',
  'frontend-dev': 'Développeur Frontend',
  'cellule-lead': 'Responsable de la Cellule',
};

const ROLE_SHORT_LABELS: Record<OperatorRole, string> = {
  'secops-lead': 'SecOps',
  'backend-dev': 'Backend Dev',
  'frontend-dev': 'Frontend Dev',
  'cellule-lead': 'Resp. Cellule',
};

const ROLE_SUMMARIES: Record<OperatorRole, string> = {
  'secops-lead': 'Accès complet : sécurité, pare-feu, SSL, déploiements, Git Sync et gestion des comptes.',
  'backend-dev': 'Crée, déploie et publie les projets & APIs. Bloqué sur pare-feu, SSL et gestion d’équipe.',
  'frontend-dev': 'Explore les endpoints, modèles TS, env public, tests API et sync UI. Lecture seule sur Git.',
  'cellule-lead': 'Pilotage exécutif en lecture seule : suivi d’avancement, déploiements, rapports CSV et boîte à idées.',
};

const PERMISSION_MATRIX: ReadonlyArray<{
  domain: string;
  secops: string;
  backendDev: string;
  devAllowed: boolean;
  frontendDev: string;
  frontAllowed: boolean;
  celluleLead: string;
  celluleAllowed: boolean;
}> = [
  {
    domain: 'Pilotage exécutif, rapports CSV & Idées',
    secops: 'Complet',
    backendDev: 'Soumettre idées / feedback',
    devAllowed: true,
    frontendDev: 'Soumettre idées / feedback',
    frontAllowed: true,
    celluleLead: 'Tableau dédié + Idées (lecture seule)',
    celluleAllowed: true,
  },
  {
    domain: 'Frontend Hub : Endpoints, Contrats & Exports',
    secops: 'Complet',
    backendDev: 'Documenter, publier & sync',
    devAllowed: true,
    frontendDev: 'Explorer, tester, suivre UI & demandes',
    frontAllowed: true,
    celluleLead: 'Lecture seule (403 sur mutations)',
    celluleAllowed: false,
  },
  {
    domain: 'Déploiement Multi-Stacks & Blue/Green',
    secops: 'Complet',
    backendDev: 'Autonome (Staging & Prod)',
    devAllowed: true,
    frontendDev: 'Lecture URLs / ports actifs',
    frontAllowed: false,
    celluleLead: 'Lecture seule (statut & ports)',
    celluleAllowed: false,
  },
  {
    domain: 'Studio Docker : Images, Buildx & Conteneurs',
    secops: 'Complet',
    backendDev: 'Créer, modifier, compiler & piloter',
    devAllowed: true,
    frontendDev: 'Bloqué (403 Forbidden)',
    frontAllowed: false,
    celluleLead: 'Bloqué (403 Forbidden)',
    celluleAllowed: false,
  },
  {
    domain: 'Git Sync : Fichiers, Diff & Historique',
    secops: 'Complet',
    backendDev: 'Complet (Pull, Push, Diff, Compose)',
    devAllowed: true,
    frontendDev: 'Lecture seule (suivi contrats)',
    frontAllowed: true,
    celluleLead: 'Lecture projets & journaux',
    celluleAllowed: false,
  },
  {
    domain: 'Coffre .env applicatif & Sauvegardes DB',
    secops: 'Complet',
    backendDev: 'Variables app & snapshots',
    devAllowed: true,
    frontendDev: '.env.example public uniquement (403)',
    frontAllowed: false,
    celluleLead: 'Bloqué (403 Forbidden)',
    celluleAllowed: false,
  },
  {
    domain: 'Audit Sécurité, Pare-feu UFW & Nginx/SSL',
    secops: 'Gouvernance exclusive',
    backendDev: 'Bloqué (403 Forbidden)',
    devAllowed: false,
    frontendDev: 'Bloqué (403 Forbidden)',
    frontAllowed: false,
    celluleLead: 'Bloqué (403 Forbidden)',
    celluleAllowed: false,
  },
  {
    domain: 'Gestion des comptes & attribution des rôles',
    secops: 'Gouvernance exclusive',
    backendDev: 'Bloqué (403 Forbidden)',
    devAllowed: false,
    frontendDev: 'Bloqué (403 Forbidden)',
    frontAllowed: false,
    celluleLead: 'Bloqué (403 Forbidden)',
    celluleAllowed: false,
  },
];

export function TeamManagementView({
  currentUsername,
  realtimeTick = 0,
  onNotify,
}: TeamManagementViewProps) {
  const [users, setUsers] = useState<TeamUserView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | OperatorRole>('all');

  // Create form state
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<OperatorRole>('backend-dev');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [creating, setCreating] = useState(false);

  // Inline password reset & confirmations
  const [resetTarget, setResetTarget] = useState<TeamUserView | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { kind: 'delete'; user: TeamUserView }
    | { kind: 'suspend'; user: TeamUserView }
    | null
  >(null);

  const loadUsers = useCallback(async () => {
    setLoadError(null);
    setLoading(true);
    try {
      const res = await api.listTeamUsers();
      setUsers(res.users);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur chargement équipe';
      setLoadError(msg);
      onNotify(msg, true);
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (realtimeTick > 0) {
      void loadUsers();
    }
  }, [loadUsers, realtimeTick]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role !== roleFilter) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.displayName.toLowerCase().includes(q)
      );
    });
  }, [users, searchQuery, roleFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || password.length < 8) {
      onNotify('Identifiant et mot de passe (8 caractères min.) requis.', true);
      return;
    }
    setCreating(true);
    try {
      const res = await api.createTeamUser({
        username: username.trim(),
        displayName: displayName.trim() || undefined,
        password,
        role,
      });
      setUsers((prev) => [...prev, res.user]);
      setUsername('');
      setDisplayName('');
      setPassword('');
      onNotify(`Compte ${res.user.username} (${ROLE_LABELS[res.user.role]}) créé.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Création impossible', true);
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (user: TeamUserView) => {
    setBusyUserId(user.id);
    try {
      const res = await api.updateTeamUser(user.id, { active: !user.active });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      onNotify(
        res.user.active
          ? `Compte ${res.user.username} réactivé.`
          : `Compte ${res.user.username} suspendu.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Modification impossible', true);
    } finally {
      setBusyUserId(null);
    }
  };

  const handleChangeRole = async (user: TeamUserView, nextRole: OperatorRole) => {
    if (nextRole === user.role) return;
    setBusyUserId(user.id);
    try {
      const res = await api.updateTeamUser(user.id, { role: nextRole });
      setUsers((prev) => prev.map((u) => (u.id === user.id ? res.user : u)));
      onNotify(`Rôle mis à jour pour ${res.user.username} : ${ROLE_LABELS[nextRole]}.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Changement de rôle refusé', true);
    } finally {
      setBusyUserId(null);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || resetPassword.length < 8) {
      onNotify('Le nouveau mot de passe doit contenir au moins 8 caractères.', true);
      return;
    }
    setBusyUserId(resetTarget.id);
    try {
      await api.updateTeamUser(resetTarget.id, { password: resetPassword });
      onNotify(`Mot de passe réinitialisé pour ${resetTarget.username}.`);
      setResetTarget(null);
      setResetPassword('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Réinitialisation impossible', true);
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDelete = async (user: TeamUserView) => {
    setBusyUserId(user.id);
    try {
      await api.deleteTeamUser(user.id);
      setUsers((prev) => prev.filter((u) => u.id !== user.id));
      onNotify(`Compte ${user.username} supprimé.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Suppression refusée', true);
    } finally {
      setBusyUserId(null);
    }
  };

  const secopsCount = users.filter((u) => u.role === 'secops-lead' && u.active).length;
  const devCount = users.filter((u) => u.role === 'backend-dev' && u.active).length;
  const frontCount = users.filter((u) => u.role === 'frontend-dev' && u.active).length;
  const celluleCount = users.filter((u) => u.role === 'cellule-lead' && u.active).length;

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
              Équipe &amp; Contrôle d&apos;Accès par Rôles (RBAC)
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>{users.length} compte{users.length > 1 ? 's' : ''} enregistré{users.length > 1 ? 's' : ''}</span>
              <span aria-hidden="true">·</span>
              <span className="text-cyan-600 dark:text-cyan-400 font-medium">
                {secopsCount} SecOps
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                {devCount} Backend Dev
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-violet-600 dark:text-violet-400 font-medium">
                {frontCount} Frontend Dev
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-amber-600 dark:text-amber-400 font-medium">
                {celluleCount} Resp. Cellule
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadUsers()}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
        </div>

        {loadError && (
          <div className="mt-4 rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50/80 dark:bg-red-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 fade-in">
            <div className="flex items-start gap-2 text-xs text-red-800 dark:text-red-200">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
              <span>{loadError}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadUsers()}
              className="px-3 py-1 text-xs font-semibold rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-[#0C121D] text-red-700 dark:text-red-300 hover:bg-red-50 cursor-pointer"
            >
              Réessayer
            </button>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Create User Form */}
        <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-5">
          <div className="flex items-center gap-2.5">
            <UserPlus className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Créer un accès équipe
            </h3>
          </div>

          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="team-username"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Identifiant de connexion
              </label>
              <input
                id="team-username"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="ex: dev.backend"
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="team-display"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Nom complet / Équipe
              </label>
              <input
                id="team-display"
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="ex: Karim B. · API & Conteneurs"
                className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Rôle attribué
              </span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRole('frontend-dev')}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2.5 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    role === 'frontend-dev'
                      ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/30 text-violet-700 dark:text-violet-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <LayoutTemplate className="w-3.5 h-3.5 shrink-0" />
                  Frontend Dev
                </button>
                <button
                  type="button"
                  onClick={() => setRole('backend-dev')}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2.5 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    role === 'backend-dev'
                      ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5 shrink-0" />
                  Backend Dev
                </button>
                <button
                  type="button"
                  onClick={() => setRole('cellule-lead')}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2.5 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    role === 'cellule-lead'
                      ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <Eye className="w-3.5 h-3.5 shrink-0" />
                  Resp. Cellule
                </button>
                <button
                  type="button"
                  onClick={() => setRole('secops-lead')}
                  className={`flex items-center justify-center gap-1.5 px-2.5 py-2.5 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                    role === 'secops-lead'
                      ? 'border-cyan-500 bg-cyan-50 dark:bg-cyan-950/30 text-cyan-700 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  SecOps Lead
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-0.5">
                {ROLE_SUMMARIES[role]}
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="team-password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Mot de passe initial (8 caractères min.)
              </label>
              <div className="relative">
                <input
                  id="team-password"
                  type={showPass ? 'text' : 'password'}
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full pl-3.5 pr-10 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'Masquer' : 'Afficher'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {password.length > 0 && (() => {
                const score =
                  (password.length >= 8 ? 1 : 0) +
                  (password.length >= 12 ? 1 : 0) +
                  (/[A-Z]/.test(password) && /[0-9]/.test(password) ? 1 : 0) +
                  (/[^A-Za-z0-9]/.test(password) ? 1 : 0);
                const meta =
                  score <= 1
                    ? { label: 'Faible — ajoutez des majuscules/chiffres', color: 'bg-red-500', text: 'text-red-600 dark:text-red-400', pct: 'w-1/4' }
                    : score === 2
                    ? { label: 'Moyen', color: 'bg-amber-500', text: 'text-amber-600 dark:text-amber-400', pct: 'w-2/4' }
                    : score === 3
                    ? { label: 'Bon', color: 'bg-cyan-500', text: 'text-cyan-600 dark:text-cyan-400', pct: 'w-3/4' }
                    : { label: 'Robuste', color: 'bg-emerald-500', text: 'text-emerald-600 dark:text-emerald-400', pct: 'w-full' };
                return (
                  <div className="space-y-1 pt-0.5">
                    <div className="h-1 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div className={`h-full transition-all duration-200 ${meta.color} ${meta.pct}`} />
                    </div>
                    <div className={`text-[11px] font-medium ${meta.text}`}>{meta.label}</div>
                  </div>
                );
              })()}
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {creating ? 'Création en cours...' : 'Créer le compte'}
            </button>
          </form>
        </section>

        {/* Directory Table */}
        <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Comptes opérateurs
              </h3>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtrer..."
                  className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 w-40 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
              </div>

              <div className="inline-flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 dark:bg-[#06090F] border border-slate-200 dark:border-slate-800 rounded-lg">
                {(['all', 'secops-lead', 'backend-dev', 'frontend-dev', 'cellule-lead'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setRoleFilter(f)}
                    className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      roleFilter === f
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {f === 'all' ? 'Tous' : ROLE_SHORT_LABELS[f]}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {loading ? (
            <div className="space-y-2.5">
              <div className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800/40 animate-pulse" />
              <div className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800/40 animate-pulse" />
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Aucun compte ne correspond à votre filtre.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
              {filteredUsers.map((u) => {
                const isSelf = u.username === currentUsername;
                const isBusy = busyUserId === u.id;
                return (
                  <div
                    key={u.id}
                    className="py-3.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {u.role === 'secops-lead' ? (
                          <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
                        ) : u.role === 'cellule-lead' ? (
                          <Eye className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        ) : u.role === 'frontend-dev' ? (
                          <LayoutTemplate className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
                        ) : (
                          <Code2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        )}
                        <span className="truncate">{u.displayName}</span>
                        {isSelf && (
                          <span className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400">
                            (vous)
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span>@{u.username}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ROLE_LABELS[u.role]}</span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            u.active
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {u.active ? 'Actif' : 'Suspendu'}
                        </span>
                        {u.lastLoginAt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>
                              Dernière connexion {new Date(u.lastLoginAt).toLocaleDateString('fr-FR')}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {!u.envManaged && (
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <select
                          aria-label={`Rôle de ${u.username}`}
                          disabled={isBusy || isSelf}
                          value={u.role}
                          onChange={(e) =>
                            void handleChangeRole(u, e.target.value as OperatorRole)
                          }
                          className="px-2 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] disabled:opacity-40 cursor-pointer"
                        >
                          <option value="frontend-dev">Frontend Dev</option>
                          <option value="backend-dev">Backend Dev</option>
                          <option value="cellule-lead">Resp. Cellule (Lecture seule)</option>
                          <option value="secops-lead">SecOps Lead</option>
                        </select>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setResetTarget(u);
                            setResetPassword('');
                          }}
                          title="Réinitialiser le mot de passe"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 disabled:opacity-40 whitespace-nowrap cursor-pointer"
                        >
                          <KeyRound className="w-3 h-3" />
                          Mot de passe
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || isSelf}
                          onClick={() => {
                            if (u.active) {
                              setConfirmAction({ kind: 'suspend', user: u });
                            } else {
                              void handleToggleActive(u);
                            }
                          }}
                          title={u.active ? 'Suspendre le compte' : 'Réactiver le compte'}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/60 disabled:opacity-40 whitespace-nowrap transition-colors cursor-pointer"
                        >
                          {u.active ? (
                            <>
                              <UserX className="w-3 h-3 text-amber-500" />
                              Suspendre
                            </>
                          ) : (
                            <>
                              <UserCheck className="w-3 h-3 text-emerald-500" />
                              Activer
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || isSelf}
                          onClick={() => setConfirmAction({ kind: 'delete', user: u })}
                          aria-label={`Supprimer ${u.username}`}
                          className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-40 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {resetTarget && (
            <form
              onSubmit={handleResetPassword}
              className="mt-4 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-end gap-3"
            >
              <div className="flex-1 min-w-[200px] space-y-1">
                <label
                  htmlFor="reset-pwd-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Nouveau mot de passe pour @{resetTarget.username}
                </label>
                <input
                  id="reset-pwd-input"
                  type="password"
                  required
                  minLength={8}
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  placeholder="8 caractères minimum"
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F]"
                />
              </div>
              <button
                type="submit"
                className="px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
              >
                Enregistrer
              </button>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
              >
                Annuler
              </button>
            </form>
          )}
        </section>
      </div>

      {/* Permission Matrix */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white dark:bg-[#0C121D] p-6 space-y-4">
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Matrice des Permissions RBAC (Appliquée côté serveur)
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Les routes API sensibles rejettent automatiquement toute requête non autorisée (HTTP 403).
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pr-4 font-semibold">Domaine fonctionnel</th>
                <th className="py-2.5 px-3 font-semibold">SecOps Lead</th>
                <th className="py-2.5 px-3 font-semibold">Backend Dev</th>
                <th className="py-2.5 px-3 font-semibold">Frontend Dev</th>
                <th className="py-2.5 pl-3 font-semibold">Resp. Cellule</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {PERMISSION_MATRIX.map((row) => (
                <tr key={row.domain}>
                  <td className="py-3 pr-4 font-medium text-slate-900 dark:text-slate-100">
                    {row.domain}
                  </td>
                  <td className="py-3 px-3 text-cyan-700 dark:text-cyan-400 font-medium">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      {row.secops}
                    </span>
                  </td>
                  <td
                    className={`py-3 px-3 font-medium ${
                      row.devAllowed
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {row.devAllowed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                      )}
                      {row.backendDev}
                    </span>
                  </td>
                  <td
                    className={`py-3 px-3 font-medium ${
                      row.frontAllowed
                        ? 'text-violet-600 dark:text-violet-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {row.frontAllowed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Lock className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                      )}
                      {row.frontendDev}
                    </span>
                  </td>
                  <td
                    className={`py-3 pl-3 font-medium ${
                      row.celluleAllowed
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {row.celluleAllowed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <Eye className="w-3.5 h-3.5 shrink-0 text-amber-500" />
                      )}
                      {row.celluleLead}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <ConfirmDialog
        open={confirmAction !== null}
        tone={confirmAction?.kind === 'suspend' ? 'warning' : 'danger'}
        busy={confirmAction ? busyUserId === confirmAction.user.id : false}
        title={
          confirmAction?.kind === 'suspend'
            ? `Suspendre @${confirmAction.user.username} ?`
            : confirmAction
            ? `Supprimer @${confirmAction.user.username} ?`
            : ''
        }
        description={
          confirmAction?.kind === 'suspend'
            ? `L'utilisateur ne pourra plus se connecter à la console tant que son compte ne sera pas réactivé.`
            : `Cette action retire définitivement l'accès de cet opérateur. Ses journaux d'audit historiques restent conservés.`
        }
        confirmLabel={confirmAction?.kind === 'suspend' ? 'Suspendre' : 'Supprimer'}
        onCancel={() => setConfirmAction(null)}
        onConfirm={async () => {
          if (!confirmAction) return;
          const target = confirmAction;
          try {
            if (target.kind === 'suspend') {
              await handleToggleActive(target.user);
            } else {
              await handleDelete(target.user);
            }
          } finally {
            setConfirmAction(null);
          }
        }}
      />
    </div>
  );
}
