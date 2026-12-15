import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Container,
  Eye,
  EyeOff,
  GitBranch,
  KeyRound,
  Lock,
  Moon,
  Shield,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { api, setAuthToken } from '../api';
import type { AuthSessionState, OperatorRole } from '../types';

interface LoginViewProps {
  sessionState: AuthSessionState;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onAuthenticated: (session: {
    username: string;
    role: OperatorRole;
    displayName: string;
  }) => void;
}

function evaluatePasswordStrength(pwd: string): {
  level: 0 | 1 | 2 | 3 | 4;
  label: string;
  barClass: string;
  textClass: string;
} {
  if (!pwd) {
    return { level: 0, label: '', barClass: 'bg-slate-700', textClass: 'text-slate-400' };
  }
  let score = 0;
  if (pwd.length >= 8) score += 1;
  if (pwd.length >= 12) score += 1;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1;
  if (/[0-9]/.test(pwd) && /[^A-Za-z0-9]/.test(pwd)) score += 1;

  if (score <= 1) {
    return {
      level: 1,
      label: 'Faible (8 caractères min.)',
      barClass: 'bg-red-500',
      textClass: 'text-red-500 dark:text-red-400',
    };
  }
  if (score === 2) {
    return {
      level: 2,
      label: 'Moyen',
      barClass: 'bg-amber-500',
      textClass: 'text-amber-600 dark:text-amber-400',
    };
  }
  if (score === 3) {
    return {
      level: 3,
      label: 'Fort',
      barClass: 'bg-cyan-500',
      textClass: 'text-cyan-600 dark:text-cyan-400',
    };
  }
  return {
    level: 4,
    label: 'Robuste',
    barClass: 'bg-emerald-500',
    textClass: 'text-emerald-600 dark:text-emerald-400',
  };
}

export function LoginView({
  sessionState,
  darkMode,
  onToggleDarkMode,
  onAuthenticated,
}: LoginViewProps) {
  const isSetupMode = !sessionState.initialized;
  const [username, setUsername] = useState(sessionState.usernameHint || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const strength = useMemo(() => evaluatePasswordStrength(password), [password]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!username.trim() || !password) {
      setError('Veuillez renseigner votre identifiant et votre mot de passe.');
      return;
    }

    if (isSetupMode) {
      if (password.length < 8) {
        setError('Le mot de passe doit contenir au moins 8 caractères.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Les mots de passe ne correspondent pas.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = isSetupMode
        ? await api.setupOperator(username.trim(), password)
        : await api.login(username.trim(), password);
      setAuthToken(res.token);
      onAuthenticated({
        username: res.username,
        role: res.role,
        displayName: res.displayName,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentification refusée.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-slate-50 text-slate-900 dark:bg-[#06090F] dark:text-slate-100">
      {/* Left Architectural Security Showcase */}
      <section className="relative lg:col-span-7 overflow-hidden bg-slate-100 dark:bg-[#080D16] px-6 py-10 sm:px-12 lg:px-16 lg:py-14 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800/90">
        {/* Subtle Tactical Grid Backdrop */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-40 dark:opacity-25 bg-[linear-gradient(to_right,rgba(100,116,139,0.14)_1px,transparent_1px),linear-gradient(to_bottom,rgba(100,116,139,0.14)_1px,transparent_1px)] bg-[size:36px_36px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-28 -left-24 w-[420px] h-[420px] rounded-full bg-cyan-500/15 blur-3xl"
        />

        {/* Brand Lockup */}
        <div className="relative z-10 flex items-center gap-3.5">
          <div className="flex items-center justify-center w-12 h-12 rounded-lg bg-white border border-slate-200 dark:border-slate-700/80 p-1 shadow-sm shrink-0">
            <img
              src="/assets/aistudio/image_3c51aca1.png"
              alt="Emblème de la Wilaya d'Alger"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <div>
            <div className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100">
              SecOps &amp; Git Sync
            </div>
            <div className="text-xs font-mono text-slate-600 dark:text-slate-300">
              Cellule Technique de Numérisation · Wilaya d&apos;Alger
            </div>
          </div>
        </div>

        {/* Center Hero + Custom Security Perimeter Schematic */}
        <div className="relative z-10 my-10 lg:my-12 max-w-xl space-y-8">
          <div className="space-y-4">
            <div className="text-xs font-mono uppercase tracking-wider font-semibold text-cyan-600 dark:text-cyan-400">
              Wilaya d&apos;Alger · Cellule Technique de Numérisation
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-tight">
              Contrôle unifié de vos déploiements et de votre sécurité réseau.
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              Outil officiel de la Cellule Technique de Numérisation de la Wilaya d&apos;Alger. Supervisez vos plateformes hébergées, orchestrez la synchronisation bidirectionnelle avec GitHub et inspectez l’architecture Docker depuis un poste de contrôle protégé.
            </p>
          </div>

          {/* Crisp Perimeter Topology Vector Schematic */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-white/80 dark:bg-[#0C121D]/90 p-5">
            <svg
              viewBox="0 0 600 132"
              className="w-full h-auto select-none"
              role="img"
              aria-label="Schéma d'accès sécurisé vers les trois modules serveur"
            >
              {/* Connection Lines */}
              <path
                d="M 110 66 L 235 66"
                fill="none"
                className="stroke-cyan-500/60"
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
              <path
                d="M 325 66 C 365 66, 365 26, 405 26"
                fill="none"
                className="stroke-slate-300 dark:stroke-slate-700"
                strokeWidth="1.5"
              />
              <path
                d="M 325 66 L 405 66"
                fill="none"
                className="stroke-cyan-500/70"
                strokeWidth="1.5"
              />
              <path
                d="M 325 66 C 365 66, 365 106, 405 106"
                fill="none"
                className="stroke-slate-300 dark:stroke-slate-700"
                strokeWidth="1.5"
              />

              {/* Operator Node */}
              <rect
                x="10"
                y="40"
                width="100"
                height="52"
                rx="8"
                className="fill-slate-50 dark:fill-[#06090F] stroke-slate-300 dark:stroke-slate-700"
                strokeWidth="1.2"
              />
              <text
                x="60"
                y="62"
                textAnchor="middle"
                className="fill-slate-900 dark:fill-slate-100 text-[11px] font-semibold"
              >
                Opérateur
              </text>
              <text
                x="60"
                y="78"
                textAnchor="middle"
                className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono"
              >
                Session scrypt
              </text>

              {/* Guard Node */}
              <rect
                x="235"
                y="38"
                width="90"
                height="56"
                rx="8"
                className="fill-cyan-500/10 stroke-cyan-500/60"
                strokeWidth="1.5"
              />
              <text
                x="280"
                y="62"
                textAnchor="middle"
                className="fill-cyan-700 dark:fill-cyan-300 text-[11px] font-semibold"
              >
                Passerelle
              </text>
              <text
                x="280"
                y="78"
                textAnchor="middle"
                className="fill-cyan-600 dark:fill-cyan-400 text-[9px] font-mono"
              >
                HMAC Bearer
              </text>

              {/* 3 Protected Subsystems */}
              <rect
                x="405"
                y="8"
                width="185"
                height="34"
                rx="7"
                className="fill-slate-50 dark:fill-[#06090F] stroke-slate-300 dark:stroke-slate-700"
                strokeWidth="1.2"
              />
              <text
                x="420"
                y="29"
                className="fill-slate-800 dark:fill-slate-200 text-[11px] font-mono"
              >
                HTTP / TLS · En-têtes
              </text>

              <rect
                x="405"
                y="49"
                width="185"
                height="34"
                rx="7"
                className="fill-slate-50 dark:fill-[#06090F] stroke-cyan-500/50"
                strokeWidth="1.2"
              />
              <text
                x="420"
                y="70"
                className="fill-slate-800 dark:fill-slate-200 text-[11px] font-mono"
              >
                Git Sync · Snapshots
              </text>

              <rect
                x="405"
                y="90"
                width="185"
                height="34"
                rx="7"
                className="fill-slate-50 dark:fill-[#06090F] stroke-slate-300 dark:stroke-slate-700"
                strokeWidth="1.2"
              />
              <text
                x="420"
                y="111"
                className="fill-slate-800 dark:fill-slate-200 text-[11px] font-mono"
              >
                Docker · Topologie
              </text>
            </svg>
          </div>
        </div>

        {/* Bottom 3-Column Capability Strip */}
        <div className="relative z-10 grid grid-cols-1 sm:grid-cols-3 gap-5 pt-6 border-t border-slate-200 dark:border-slate-800/80">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <ShieldCheck className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span>Posture Plateformes</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Sondes TLS, latence et durcissement en un clic.
            </p>
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <GitBranch className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span>Sync Bidirectionnel</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Rebase auto-stash, conflits et rollback serveur.
            </p>
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Container className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <span>Réseaux Docker</span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Détection automatique et redémarrage sécurisé.
            </p>
          </div>
        </div>
      </section>

      {/* Right Authentication Column */}
      <section className="lg:col-span-5 bg-white dark:bg-[#0C121D] px-6 py-8 sm:px-12 flex flex-col justify-between">
        <div className="flex items-center justify-end">
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700/80 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5" />}
            {darkMode ? 'Thème clair' : 'Thème sombre'}
          </button>
        </div>

        <div className="w-full max-w-md mx-auto my-8 space-y-6">
          <div className="space-y-2">
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {isSetupMode ? 'Initialisation Responsable SecOps' : 'Connexion à la console'}
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              {isSetupMode
                ? 'Premier démarrage détecté. Créez le compte principal Responsable Sécurité & Déploiement (vous pourrez ensuite créer des comptes Développeur Backend).'
                : 'Authentifiez-vous en tant que Responsable SecOps ou Développeur Backend pour accéder à votre espace de travail.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-username"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Identifiant opérateur
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-username"
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="ex: admin"
                  className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Mot de passe
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete={isSetupMode ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full min-h-[44px] pl-10 pr-11 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>

              {isSetupMode && password.length > 0 && (
                <div className="pt-1 space-y-1">
                  <div className="grid grid-cols-4 gap-1.5">
                    {[1, 2, 3, 4].map((idx) => (
                      <div
                        key={idx}
                        className={`h-1 rounded-sm transition-colors ${
                          strength.level >= idx
                            ? strength.barClass
                            : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                      />
                    ))}
                  </div>
                  <div className={`text-[11px] font-medium ${strength.textClass}`}>
                    Robustesse : {strength.label}
                  </div>
                </div>
              )}
            </div>

            {isSetupMode && (
              <div className="space-y-1.5">
                <label
                  htmlFor="login-password-confirm"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  Confirmer le mot de passe
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="login-password-confirm"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                  />
                </div>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300 flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm shadow-cyan-950/30 disabled:opacity-50 transition-colors cursor-pointer"
            >
              <span>
                {submitting
                  ? 'Vérification...'
                  : isSetupMode
                  ? 'Activer l’accès et se connecter'
                  : 'Se connecter'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
            <span>Hachage scrypt</span>
            <span aria-hidden="true">·</span>
            <span>Jeton en mémoire</span>
            <span aria-hidden="true">·</span>
            <span>Limitation anti-force brute</span>
          </div>
        </div>

        <div className="text-xs text-slate-400 dark:text-slate-500 flex flex-wrap items-center justify-between gap-2">
          <span>Cellule Technique de Numérisation · Wilaya d&apos;Alger</span>
          <span className="font-mono">
            {sessionState.envManaged ? 'Mode variables serveur' : 'Stockage local chiffré'}
          </span>
        </div>
      </section>
    </div>
  );
}
