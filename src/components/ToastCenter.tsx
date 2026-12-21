import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Info,
  X,
  XCircle,
} from 'lucide-react';
import { TechText, useLanguage } from '../i18n/language';

export type ToastTone = 'success' | 'error' | 'warning' | 'info';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title: string;
  message: string;
  detail?: string;
  durationMs: number;
  createdAt: number;
  action?: ToastAction;
}

export interface ToastInput {
  tone?: ToastTone;
  title?: string;
  message: string;
  detail?: string;
  durationMs?: number;
  action?: ToastAction;
}

/**
 * Classifies and humanizes raw technical errors or status messages into clear FR/AR copy
 * while keeping the original technical trace available in an expandable detail panel.
 */
export function buildSmartToast(
  rawMessage: string,
  isError: boolean,
  isAr: boolean,
  overrides?: Partial<ToastInput>
): ToastInput {
  const msg = (rawMessage || '').trim() || (isError ? (isAr ? 'حدث خطأ غير متوقع.' : 'Une erreur inattendue est survenue.') : (isAr ? 'تمت العملية بنجاح.' : 'Opération effectuée.'));

  if (overrides?.tone) {
    return {
      tone: overrides.tone,
      title: overrides.title,
      message: msg,
      detail: overrides.detail,
      durationMs: overrides.durationMs,
      action: overrides.action,
    };
  }

  const lower = msg.toLowerCase();

  // Detect warning tone even when not marked strictly as error
  if (
    !isError &&
    (lower.includes('réservé au responsable') ||
      lower.includes('مخصّص لمسؤول') ||
      lower.includes('attention') ||
      lower.includes('conflit') ||
      lower.includes('divergence'))
  ) {
    return {
      tone: 'warning',
      title: overrides?.title || (isAr ? 'تنبيه' : 'Attention'),
      message: msg,
      detail: overrides?.detail,
      durationMs: 6000,
      action: overrides?.action,
    };
  }

  if (!isError) {
    return {
      tone: 'success',
      title: overrides?.title || (isAr ? 'تم بنجاح' : 'Succès'),
      message: msg,
      detail: overrides?.detail,
      durationMs: overrides?.durationMs ?? 4500,
      action: overrides?.action,
    };
  }

  // Friendly error mapping for common HTTP & network errors
  let friendlyTitle = isAr ? 'تعذّرت العملية' : 'Action impossible';
  let friendlyMessage = msg;
  let detail: string | undefined = overrides?.detail;

  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('load failed')) {
    friendlyTitle = isAr ? 'تعذّر الاتصال بالخادم' : 'Serveur injoignable';
    friendlyMessage = isAr
      ? 'تحقّق من تشغيل الخادم المحلي ومن اتصالك بالشبكة ثم أعد المحاولة.'
      : 'Vérifiez que le serveur local est actif et que votre réseau est connecté, puis réessayez.';
    detail = detail || msg;
  } else if (lower.includes('401') || lower.includes('non authentifi') || lower.includes('session expir')) {
    friendlyTitle = isAr ? 'انتهت الجلسة' : 'Session expirée';
    friendlyMessage = isAr
      ? 'يرجى إعادة تسجيل الدخول لمتابعة العمل بأمان.'
      : 'Veuillez vous reconnecter pour poursuivre vos opérations en toute sécurité.';
    detail = detail || msg;
  } else if (
    lower.includes('403') ||
    lower.includes('forbidden') ||
    lower.includes('réservé au responsable') ||
    lower.includes('droits insuffisants') ||
    lower.includes('non autoris')
  ) {
    friendlyTitle = isAr ? 'صلاحيات غير كافية' : 'Accès restreint (Rôle)';
    friendlyMessage =
      msg.length > 10 && !lower.startsWith('http 403')
        ? msg
        : isAr
        ? 'دور حسابك الحالي لا يسمح بتنفيذ هذا الإجراء. تواصل مع مسؤول SecOps عند الحاجة.'
        : 'Votre rôle actuel ne permet pas cette action. Contactez le Responsable SecOps si besoin.';
    detail = detail || (friendlyMessage !== msg ? msg : undefined);
  } else if (lower.includes('404') || lower.includes('introuvable') || lower.includes('not found')) {
    friendlyTitle = isAr ? 'العنصر غير موجود' : 'Ressource introuvable';
    friendlyMessage = msg;
  } else if (lower.includes('409') || lower.includes('conflit') || lower.includes('conflict') || lower.includes('existe déjà')) {
    friendlyTitle = isAr ? 'تعارض في البيانات' : 'Conflit détecté';
    friendlyMessage = msg;
    return {
      tone: 'warning',
      title: overrides?.title || friendlyTitle,
      message: friendlyMessage,
      detail,
      durationMs: 7500,
      action: overrides?.action,
    };
  } else if (lower.includes('429') || lower.includes('rate limit') || lower.includes('trop de requ')) {
    friendlyTitle = isAr ? 'طلبات كثيرة' : 'Trop de requêtes';
    friendlyMessage = isAr
      ? 'تم بلوغ الحد المؤقت للطلبات. انتظر لحظات ثم أعد المحاولة.'
      : 'La limite temporaire de requêtes est atteinte. Patientez quelques secondes avant de réessayer.';
    detail = detail || msg;
  } else if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('aborted')) {
    friendlyTitle = isAr ? 'انتهت المهلة الزمنية' : 'Délai dépassé';
    friendlyMessage = isAr
      ? 'استغرقت العملية وقتاً أطول من المعتاد. أعد المحاولة أو تحقّق من الخدمة.'
      : 'La requête a pris trop de temps à répondre. Réessayez ou vérifiez l’état du service.';
    detail = detail || msg;
  } else if (lower.includes('500') || lower.includes('502') || lower.includes('503') || lower.includes('internal server')) {
    friendlyTitle = isAr ? 'خطأ في الخادم' : 'Erreur serveur';
    friendlyMessage = isAr
      ? 'واجه الخادم خطأً داخلياً. يمكنك نسخ التفاصيل الفنية لإرسالها إلى فريق SecOps.'
      : 'Le serveur a rencontré une erreur interne. Copiez les détails techniques si le problème persiste.';
    detail = detail || msg;
  }

  return {
    tone: 'error',
    title: overrides?.title || friendlyTitle,
    message: friendlyMessage,
    detail,
    durationMs: overrides?.durationMs ?? 8000,
    action: overrides?.action,
  };
}

const TONE_STYLES: Record<
  ToastTone,
  {
    container: string;
    iconColor: string;
    progress: string;
    titleColor: string;
  }
> = {
  success: {
    container:
      'border-emerald-300/90 dark:border-emerald-800/70 bg-white dark:bg-[#0D161A] shadow-lg shadow-emerald-950/10 dark:shadow-black/40',
    iconColor: 'text-emerald-600 dark:text-emerald-400',
    progress: 'bg-emerald-500',
    titleColor: 'text-emerald-800 dark:text-emerald-200',
  },
  error: {
    container:
      'border-red-300/90 dark:border-red-800/70 bg-white dark:bg-[#191014] shadow-lg shadow-red-950/10 dark:shadow-black/40',
    iconColor: 'text-red-600 dark:text-red-400',
    progress: 'bg-red-500',
    titleColor: 'text-red-800 dark:text-red-200',
  },
  warning: {
    container:
      'border-amber-300/90 dark:border-amber-800/70 bg-white dark:bg-[#19160E] shadow-lg shadow-amber-950/10 dark:shadow-black/40',
    iconColor: 'text-amber-600 dark:text-amber-400',
    progress: 'bg-amber-500',
    titleColor: 'text-amber-800 dark:text-amber-200',
  },
  info: {
    container:
      'border-cyan-300/90 dark:border-cyan-800/70 bg-white dark:bg-[#0D1520] shadow-lg shadow-cyan-950/10 dark:shadow-black/40',
    iconColor: 'text-cyan-600 dark:text-cyan-400',
    progress: 'bg-cyan-500',
    titleColor: 'text-cyan-800 dark:text-cyan-200',
  },
};

function ToastIcon({ tone, className }: { tone: ToastTone; className: string }) {
  switch (tone) {
    case 'success':
      return <CheckCircle2 className={className} />;
    case 'error':
      return <XCircle className={className} />;
    case 'warning':
      return <AlertTriangle className={className} />;
    default:
      return <Info className={className} />;
  }
}

function ToastCard({
  toast,
  onDismiss,
}: {
  toast: ToastItem;
  onDismiss: (id: string) => void;
}) {
  const { lang } = useLanguage();
  const isAr = lang === 'ar';
  const [paused, setPaused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const style = TONE_STYLES[toast.tone];

  useEffect(() => {
    if (paused || expanded || toast.durationMs <= 0) return;
    const timer = window.setTimeout(() => {
      onDismiss(toast.id);
    }, toast.durationMs);
    return () => window.clearTimeout(timer);
  }, [expanded, onDismiss, paused, toast.durationMs, toast.id]);

  const handleCopyError = async () => {
    const payload = toast.detail ? `${toast.title}\n${toast.message}\n---\n${toast.detail}` : `${toast.title}\n${toast.message}`;
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div
      role={toast.tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={`toast-enter pointer-events-auto relative overflow-hidden rounded-xl border ${style.container}`}
    >
      <div className="p-3.5 flex items-start gap-3">
        <ToastIcon tone={toast.tone} className={`w-4 h-4 mt-0.5 shrink-0 ${style.iconColor}`} />

        <div className="flex-1 min-w-0 space-y-1">
          <div className={`text-xs font-bold leading-snug ${style.titleColor}`}>
            <TechText text={toast.title} />
          </div>
          <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed break-words">
            <TechText text={toast.message} />
          </p>

          {(toast.detail || toast.action || toast.tone === 'error') && (
            <div className="pt-1.5 flex flex-wrap items-center gap-2">
              {toast.action && (
                <button
                  type="button"
                  onClick={() => {
                    toast.action?.onClick();
                    onDismiss(toast.id);
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 transition-opacity cursor-pointer"
                >
                  {toast.action.label}
                </button>
              )}

              {toast.tone === 'error' && (
                <button
                  type="button"
                  onClick={() => void handleCopyError()}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-500" />
                      {isAr ? 'تم النسخ' : 'Copié'}
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      {isAr ? 'نسخ الخطأ' : "Copier l'erreur"}
                    </>
                  )}
                </button>
              )}

              {toast.detail && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 transition-colors cursor-pointer"
                >
                  {expanded ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                  {isAr ? 'التفاصيل' : 'Détails'}
                </button>
              )}
            </div>
          )}

          {expanded && toast.detail && (
            <pre className="mt-2 p-2 rounded-lg bg-slate-100 dark:bg-black/40 border border-slate-200 dark:border-slate-800 text-[10px] font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-all max-h-28 overflow-y-auto">
              {toast.detail}
            </pre>
          )}
        </div>

        <button
          type="button"
          onClick={() => onDismiss(toast.id)}
          aria-label={isAr ? 'إغلاق الإشعار' : 'Fermer la notification'}
          className="inline-flex items-center justify-center w-6 h-6 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors shrink-0 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {toast.durationMs > 0 && !expanded && (
        <div className="h-0.5 w-full bg-slate-200/70 dark:bg-slate-800/80 overflow-hidden">
          <div
            className={`h-full origin-left rtl:origin-right ${style.progress} toast-progress-bar`}
            style={{
              animationDuration: `${toast.durationMs}ms`,
              animationPlayState: paused ? 'paused' : 'running',
            }}
          />
        </div>
      )}
    </div>
  );
}

interface ToastCenterProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  onClearAll?: () => void;
}

export function ToastCenter({ toasts, onDismiss, onClearAll }: ToastCenterProps) {
  const { lang } = useLanguage();
  const isAr = lang === 'ar';

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="fixed bottom-4 end-4 z-[80] w-[min(92vw,390px)] flex flex-col gap-2.5 pointer-events-none"
    >
      {toasts.length >= 3 && onClearAll && (
        <div className="flex justify-end pointer-events-auto">
          <button
            type="button"
            onClick={onClearAll}
            className="px-2.5 py-1 text-[11px] font-semibold tabular-nums rounded-md border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-[#0C121D]/95 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shadow-sm transition-colors cursor-pointer"
          >
            {isAr ? `مسح الكل (${toasts.length})` : `Tout effacer (${toasts.length})`}
          </button>
        </div>
      )}
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} onDismiss={onDismiss} />
      ))}
    </div>
  );
}
