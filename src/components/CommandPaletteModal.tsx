import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Search, X } from 'lucide-react';
import { TechText, useLanguage } from '../i18n/language';

export interface CommandPaletteItem {
  id: string;
  group: 'actions' | 'navigation' | 'projects';
  label: string;
  description?: string;
  keywords?: string;
  shortcut?: string;
  icon: typeof Search;
  onSelect: () => void;
}

interface CommandPaletteModalProps {
  open: boolean;
  items: CommandPaletteItem[];
  onClose: () => void;
}

const GROUP_LABELS: Record<CommandPaletteItem['group'], { fr: string; ar: string }> = {
  actions: { fr: 'Actions rapides', ar: 'إجراءات سريعة' },
  navigation: { fr: 'Navigation', ar: 'التنقل' },
  projects: { fr: 'Projets', ar: 'المشاريع' },
};

export function CommandPaletteModal({
  open,
  items,
  onClose,
}: CommandPaletteModalProps) {
  const { lang } = useLanguage();
  const isAr = lang === 'ar';
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
      return;
    }
    window.setTimeout(() => inputRef.current?.focus(), 20);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = `${item.label} ${item.description || ''} ${item.keywords || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        const target = filtered[activeIndex];
        onClose();
        target.onSelect();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, filtered, onClose, open]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-idx="${activeIndex}"]`);
    if (el && typeof (el as HTMLElement).scrollIntoView === 'function') {
      (el as HTMLElement).scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  if (!open) return null;

  const groupedOrder: CommandPaletteItem['group'][] = ['actions', 'navigation', 'projects'];
  let runningIdx = -1;

  return (
    <div
      className="fixed inset-0 z-[85] flex items-start justify-center pt-[12vh] px-4"
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'لوحة الأوامر السريعة' : 'Palette de commandes rapides'}
    >
      <div
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs fade-in"
        onClick={onClose}
      />

      <div className="modal-enter relative w-full max-w-xl rounded-2xl border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-[#0C121D] shadow-2xl overflow-hidden flex flex-col max-h-[72vh]">
        {/* Search bar */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-controls="command-palette-listbox"
            aria-activedescendant={
              filtered[activeIndex] ? `cmd-opt-${filtered[activeIndex].id}` : undefined
            }
            placeholder={
              isAr
                ? 'ابحث عن قسم، مشروع أو إجراء...'
                : 'Rechercher un espace, un projet ou une action...'
            }
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label={isAr ? 'مسح البحث' : 'Effacer la recherche'}
              className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div
          ref={listRef}
          id="command-palette-listbox"
          role="listbox"
          aria-label={isAr ? 'نتائج الأوامر' : 'Résultats de commande'}
          className="overflow-y-auto p-2 space-y-2"
        >
          {filtered.length === 0 ? (
            <div className="py-10 text-center space-y-2.5">
              <div className="space-y-1">
                <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {isAr ? 'لا توجد نتائج مطابقة' : 'Aucun résultat trouvé'}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isAr
                    ? 'جرّب كلمة مفتاحية أخرى مثل API أو Docker أو مشروع.'
                    : 'Essayez un autre mot-clé (ex. API, Docker, Sync, projet).'}
                </p>
              </div>
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="px-3 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  {isAr ? 'مسح البحث' : 'Réinitialiser la recherche'}
                </button>
              )}
            </div>
          ) : (
            groupedOrder.map((group) => {
              const groupItems = filtered.filter((item) => item.group === group);
              if (groupItems.length === 0) return null;
              return (
                <div key={group} className="space-y-0.5">
                  <div className="px-2.5 pt-1.5 pb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                    <span>{isAr ? GROUP_LABELS[group].ar : GROUP_LABELS[group].fr}</span>
                    <span className="font-mono tabular-nums">{groupItems.length}</span>
                  </div>
                  {groupItems.map((item) => {
                    runningIdx += 1;
                    const itemIdx = runningIdx;
                    const isActive = itemIdx === activeIndex;
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        id={`cmd-opt-${item.id}`}
                        role="option"
                        aria-selected={isActive}
                        type="button"
                        data-idx={itemIdx}
                        onMouseEnter={() => setActiveIndex(itemIdx)}
                        onClick={() => {
                          onClose();
                          item.onSelect();
                        }}
                        className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-start transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-cyan-50 dark:bg-cyan-500/15 text-slate-900 dark:text-slate-100'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive
                                ? 'text-cyan-600 dark:text-cyan-400'
                                : 'text-slate-400 dark:text-slate-500'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">
                              <TechText text={item.label} />
                            </div>
                            {item.description && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                <TechText text={item.description} />
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {item.shortcut && (
                            <kbd className="px-1.5 py-0.5 text-[10px] font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400">
                              {item.shortcut}
                            </kbd>
                          )}
                          {isActive && (
                            <CornerDownLeft className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        {/* Footer hints */}
        <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#090E17] flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3">
            <span>↑↓ {isAr ? 'تنقل' : 'Naviguer'}</span>
            <span>↵ {isAr ? 'فتح' : 'Ouvrir'}</span>
            <span>ESC {isAr ? 'إغلاق' : 'Fermer'}</span>
          </div>
          <span className="tabular-nums">
            {filtered.length} {isAr ? 'خيار' : filtered.length > 1 ? 'résultats' : 'résultat'}
          </span>
        </div>
      </div>
    </div>
  );
}
