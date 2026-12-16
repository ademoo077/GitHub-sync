import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Globe } from 'lucide-react';

export type AppLanguage = 'fr' | 'ar';

const LANG_STORAGE_KEY = 'secops_ui_lang';

interface LanguageContextValue {
  lang: AppLanguage;
  isRtl: boolean;
  setLang: (next: AppLanguage) => void;
  toggleLang: () => void;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'fr',
  isRtl: false,
  setLang: () => {},
  toggleLang: () => {},
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(() => {
    if (typeof window === 'undefined') return 'fr';
    try {
      const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
      return saved === 'ar' ? 'ar' : 'fr';
    } catch {
      return 'fr';
    }
  });

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // ignore storage errors in restricted contexts
    }
  }, []);

  const toggleLang = useCallback(() => {
    setLang(lang === 'fr' ? 'ar' : 'fr');
  }, [lang, setLang]);

  useEffect(() => {
    const html = document.documentElement;
    html.lang = lang === 'ar' ? 'ar' : 'fr';
    html.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  const value = useMemo(
    () => ({
      lang,
      isRtl: lang === 'ar',
      setLang,
      toggleLang,
    }),
    [lang, setLang, toggleLang]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  return useContext(LanguageContext);
}

/**
 * Splits Arabic/French text so Latin technical identifiers (e.g. `.env`, `Blue / Green`,
 * `HTTP / TLS`, `Git Sync`, `Docker`, `CI/CD`, `alger.dz`, `99.98 %`, `92 ms`)
 * are isolated cleanly in LTR inside RTL Arabic prose without flipping punctuation.
 */
const TECH_SEGMENT_REGEX =
  /((?:\.[A-Za-z][A-Za-z0-9_-]*)|(?:\d+(?:[.,]\d+)?(?:-[A-Za-z]+|\s*\/\s*\d+|\s*(?:ms|%|DA|vCPU|Mo|Go)))|(?:[A-Za-z0-9][A-Za-z0-9._+-]*(?:(?:\s*\/\s*|\s*&\s*|\s*,\s*|\s+)[A-Za-z0-9][A-Za-z0-9._+-]*)*))/g;

export interface TextSegment {
  value: string;
  isTech: boolean;
}

export function splitMixedTechSegments(input: string): TextSegment[] {
  if (!input) return [];
  const hasArabic = /[\u0600-\u06FF]/.test(input);
  if (!hasArabic) {
    return [{ value: input, isTech: false }];
  }

  const parts: TextSegment[] = [];
  let lastIndex = 0;
  for (const match of input.matchAll(TECH_SEGMENT_REGEX)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      parts.push({ value: input.slice(lastIndex, idx), isTech: false });
    }
    parts.push({ value: match[0], isTech: true });
    lastIndex = idx + match[0].length;
  }
  if (lastIndex < input.length) {
    parts.push({ value: input.slice(lastIndex), isTech: false });
  }
  return parts;
}

export function TechText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const segments = splitMixedTechSegments(text);
  return (
    <span className={className}>
      {segments.map((seg, idx) =>
        seg.isTech ? (
          <bdi key={idx} dir="ltr" className="bidi-tech font-semibold tracking-normal">
            {seg.value}
          </bdi>
        ) : (
          <span key={idx}>{seg.value}</span>
        )
      )}
    </span>
  );
}

export function TechTerm({
  children,
  mono = false,
}: {
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <bdi
      dir="ltr"
      className={`bidi-tech ${mono ? 'font-mono' : 'font-semibold tracking-normal'}`}
    >
      {children}
    </bdi>
  );
}

export function LanguageToggle({
  variant = 'dark',
}: {
  variant?: 'dark' | 'adaptive';
}) {
  const { lang, setLang } = useLanguage();

  const shellClass =
    variant === 'adaptive'
      ? 'border-slate-200 dark:border-slate-700/80 bg-slate-100/80 dark:bg-[#06090F]'
      : 'border-slate-700/90 bg-[#0C121D]';

  const inactiveClass =
    variant === 'adaptive'
      ? 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
      : 'text-slate-400 hover:text-slate-100';

  return (
    <div
      role="group"
      aria-label={lang === 'ar' ? 'اختيار اللغة' : 'Choix de la langue'}
      className={`inline-flex items-center gap-0.5 p-0.5 rounded-lg border shrink-0 ${shellClass}`}
    >
      <Globe className="w-3.5 h-3.5 text-cyan-500 mx-1.5 shrink-0" />
      <button
        type="button"
        onClick={() => setLang('fr')}
        className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          lang === 'fr'
            ? 'bg-cyan-600 text-white shadow-xs'
            : inactiveClass
        }`}
      >
        FR
      </button>
      <button
        type="button"
        onClick={() => setLang('ar')}
        className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          lang === 'ar'
            ? 'bg-cyan-600 text-white shadow-xs'
            : inactiveClass
        }`}
      >
        العربية
      </button>
    </div>
  );
}
