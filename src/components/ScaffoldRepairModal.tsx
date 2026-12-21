import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  GitPullRequest,
  Loader2,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { ScaffoldDiffReport, ScaffoldRepairResult } from '../types';

interface ScaffoldRepairModalProps {
  open: boolean;
  repoId: string;
  repoName: string;
  initialTemplateId?: string;
  onClose: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

const STACK_OPTIONS = [
  { id: 'laravel-php', label: 'Laravel 13.44 / PHP 8.5' },
  { id: 'nestjs-node', label: 'NestJS 12.7 / Node 26 LTS' },
  { id: 'python-fastapi', label: 'Python 3.15 / FastAPI 0.168' },
  { id: 'java-springboot', label: 'Java 25 LTS / Spring Boot 4.2.1' },
  { id: 'go-microservice', label: 'Go 1.27 Microservice' },
  { id: 'nextjs-node', label: 'Next.js 16.5 / React 19.3' },
  { id: 'react-vite', label: 'React 19.3 / Vite TypeScript' },
  { id: 'vue-vite', label: 'Vue 3.5 / Vite TypeScript' },
  { id: 'angular-spa', label: 'Angular 21 SPA' },
  { id: 'react-native', label: 'React Native 0.89 / Expo SDK 58' },
];

export function ScaffoldRepairModal({
  open,
  repoId,
  repoName,
  initialTemplateId,
  onClose,
  onNotify,
}: ScaffoldRepairModalProps) {
  const [selectedTemplate, setSelectedTemplate] = useState(initialTemplateId || '');
  const [loading, setLoading] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [report, setReport] = useState<ScaffoldDiffReport | null>(null);
  const [result, setResult] = useState<ScaffoldRepairResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDiff = async (tpl?: string) => {
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const data = await api.getScaffoldDiff(repoId, tpl || undefined);
      setReport(data);
      if (!selectedTemplate) {
        setSelectedTemplate(data.templateId);
      }
    } catch (err) {
      setReport(null);
      setError(err instanceof Error ? err.message : 'Analyse impossible.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setSelectedTemplate(initialTemplateId || '');
    void loadDiff(initialTemplateId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, repoId, initialTemplateId]);

  if (!open) return null;

  const handleRepair = async () => {
    if (!report || report.missingFiles.length === 0) return;
    setRepairing(true);
    setError(null);
    try {
      const res = await api.repairScaffold(repoId, {
        templateId: report.templateId,
      });
      setResult(res);
      onNotify(res.message);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Réparation impossible.';
      setError(msg);
      onNotify(msg, true);
    } finally {
      setRepairing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="scaffold-repair-title"
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C121D] shadow-xl"
      >
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between sticky top-0 bg-white dark:bg-[#0C121D] z-10">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            <h2
              id="scaffold-repair-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Réparer le scaffolding — {repoName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Modèle de référence
              </label>
              <select
                value={selectedTemplate}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedTemplate(next);
                  void loadDiff(next);
                }}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#06090F] text-slate-900 dark:text-slate-100"
              >
                <option value="">Détection automatique</option>
                {STACK_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadDiff(selectedTemplate)}
              className="px-3 min-h-[38px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              Réanalyser
            </button>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400">
            Cette opération ajoute uniquement les fichiers absents du dépôt sur une nouvelle branche
            et ouvre une Pull Request vers <code>develop</code> (ou la branche principale si{' '}
            <code>develop</code> n’existe pas encore). <strong>Aucun fichier existant n’est écrasé.</strong>
          </p>

          {loading && (
            <div className="flex items-center gap-2 text-xs text-slate-500 py-6 justify-center">
              <Loader2 className="w-4 h-4 animate-spin" />
              Analyse du dépôt par rapport au manifeste officiel...
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-lg px-3 py-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {!loading && report && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F]">
                  <div className="text-slate-500 dark:text-slate-400">Modèle</div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {report.templateName}
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F]">
                  <div className="text-slate-500 dark:text-slate-400">Présence</div>
                  <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {report.presentCount} / {report.totalFiles} fichiers
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F]">
                  <div className="text-slate-500 dark:text-slate-400">Manquants</div>
                  <div
                    className={`font-mono font-semibold mt-0.5 ${
                      report.missingFiles.length > 0
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {report.missingFiles.length}
                  </div>
                </div>
              </div>

              {report.needsDockerRefresh && (
                <div className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 rounded-lg px-3 py-2">
                  Snapshot hors-ligne embarqué (v{report.manifestVersion}). Exécutez{' '}
                  <code>npm run templates:refresh</code> sur un hôte Docker pour rafraîchir avec
                  le générateur officiel brut et les fichiers lock.
                </div>
              )}

              {report.missingFiles.length === 0 ? (
                <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 rounded-lg px-3 py-3">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Tous les fichiers du modèle {report.templateName} sont déjà présents.</span>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-3 py-2 bg-slate-50 dark:bg-[#06090F] border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Fichiers manquants à ajouter ({report.missingFiles.length})
                  </div>
                  <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60 text-xs font-mono">
                    {report.missingFiles.map((file) => (
                      <li
                        key={file}
                        className="px-3 py-1.5 text-slate-700 dark:text-slate-300 flex items-center gap-2"
                      >
                        <span className="text-emerald-600 dark:text-emerald-400">+</span>
                        <span className="truncate">{file}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {result && (
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 p-3 space-y-2 text-xs text-emerald-800 dark:text-emerald-200">
              <div className="font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                {result.message}
              </div>
              <div className="font-mono text-[11px] opacity-90">
                Branche : {result.branch} · Commit : {result.commitHash || '—'} ·{' '}
                {result.addedFiles.length} ajouté(s)
              </div>
              {result.prUrl && (
                <a
                  href={result.prUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold underline"
                >
                  Ouvrir la Pull Request #{result.prNumber}
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 min-h-[38px] text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Fermer
            </button>
            <button
              type="button"
              disabled={loading || repairing || !report || report.missingFiles.length === 0 || Boolean(result)}
              onClick={() => void handleRepair()}
              className="inline-flex items-center gap-1.5 px-4 min-h-[38px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white disabled:opacity-50 cursor-pointer"
            >
              {repairing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <GitPullRequest className="w-3.5 h-3.5" />
              )}
              {repairing
                ? 'Création de la branche / PR...'
                : report?.githubConfigured
                ? 'Ajouter les fichiers via Pull Request'
                : 'Créer la branche de réparation'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
