import { useEffect, useRef, useState } from 'react';
import { Check, Info, X } from 'lucide-react';
import { StackLogoSvg } from './StackLogoSvg';

export interface StackTileItem {
  id: string;
  shortName: string;
  ariaLabel?: string;
  info?: {
    title: string;
    stackLabel?: string;
    defaultPort?: number;
    runtimeImage?: string;
    cpu?: string;
    memoryMb?: number;
    architectures?: string[];
    volumeMountPath?: string;
    healthcheck?: string;
    description?: string;
  };
}

interface StackTileSelectorProps {
  items: StackTileItem[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  showInfoButton?: boolean;
  columnsClassName?: string;
}

export function StackTileSelector({
  items,
  value,
  onChange,
  label,
  showInfoButton = false,
  columnsClassName,
}: StackTileSelectorProps) {
  const [infoOpenId, setInfoOpenId] = useState<string | null>(null);
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeInfo = infoOpenId ? items.find((i) => i.id === infoOpenId) || null : null;

  useEffect(() => {
    if (!infoOpenId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setInfoOpenId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [infoOpenId]);

  const handleKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (items.length === 0) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      nextIdx = (idx + 1) % items.length;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      nextIdx = (idx - 1 + items.length) % items.length;
    } else if (e.key === 'Home') {
      nextIdx = 0;
    } else if (e.key === 'End') {
      nextIdx = items.length - 1;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      const target = items[nextIdx];
      onChange(target.id);
      radioRefs.current[nextIdx]?.focus();
    }
  };

  const gridCols =
    columnsClassName ||
    (items.length === 3
      ? 'grid-cols-3'
      : items.length === 4
        ? 'grid-cols-2 sm:grid-cols-4'
        : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5');

  return (
    <div className="space-y-2">
      <div
        role="radiogroup"
        aria-label={label}
        className={`grid ${gridCols} gap-2.5`}
      >
        {items.map((item, idx) => {
          const selected = value === item.id;
          return (
            <div key={item.id} className="relative group">
              <button
                ref={(el) => {
                  radioRefs.current[idx] = el;
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={item.ariaLabel || item.shortName}
                tabIndex={selected || (!value && idx === 0) ? 0 : -1}
                onClick={() => onChange(item.id)}
                onKeyDown={(e) => handleKeyDown(e, idx)}
                className={`w-full min-h-[84px] px-2.5 py-3 rounded-xl border flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                  selected
                    ? 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/35 text-slate-900 dark:text-slate-100'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#06090F] text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-white dark:hover:bg-slate-900/70'
                }`}
              >
                <StackLogoSvg id={item.id} className="w-8 h-8 shrink-0" />
                <span className="text-xs font-semibold leading-tight whitespace-nowrap truncate max-w-full">
                  {item.shortName}
                </span>

                {selected && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 start-1.5 inline-flex items-center justify-center w-4 h-4 rounded-full bg-cyan-600 text-white"
                  >
                    <Check className="w-2.5 h-2.5" strokeWidth={3} />
                  </span>
                )}
              </button>

              {showInfoButton && item.info && (
                <button
                  type="button"
                  aria-label={`Détails techniques ${item.shortName}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setInfoOpenId((prev) => (prev === item.id ? null : item.id));
                  }}
                  className="absolute top-1 end-1 inline-flex items-center justify-center w-6 h-6 rounded-md text-slate-400 hover:text-cyan-600 dark:hover:text-cyan-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                >
                  <Info className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {showInfoButton && activeInfo?.info && (
        <div
          role="region"
          aria-label={`Détails ${activeInfo.shortName}`}
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] p-3 text-xs space-y-1.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {activeInfo.info.title}
            </div>
            <button
              type="button"
              onClick={() => setInfoOpenId(null)}
              aria-label="Fermer les détails"
              className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {activeInfo.info.stackLabel && (
            <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
              {activeInfo.info.stackLabel}
            </div>
          )}
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {activeInfo.info.runtimeImage && <span>Image : {activeInfo.info.runtimeImage}</span>}
            {activeInfo.info.defaultPort ? <span>Port : {activeInfo.info.defaultPort}</span> : null}
            {activeInfo.info.cpu && activeInfo.info.memoryMb ? (
              <span>
                {activeInfo.info.cpu} vCPU · {activeInfo.info.memoryMb} Mo
              </span>
            ) : null}
            {activeInfo.info.volumeMountPath && (
              <span>Volume : {activeInfo.info.volumeMountPath}</span>
            )}
            {activeInfo.info.architectures && activeInfo.info.architectures.length > 0 && (
              <span>
                Arch : {activeInfo.info.architectures.map((a) => a.replace('linux/', '')).join(', ')}
              </span>
            )}
          </div>
          {activeInfo.info.description && (
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              {activeInfo.info.description}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
