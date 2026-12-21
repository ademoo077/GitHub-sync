import {
  BookOpen,
  Check,
  FileDown,
  FolderPlus,
  GitBranch,
  Keyboard,
  Minus,
  Monitor,
  Presentation,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api';
import type { OperatorRole } from '../types';
import { StackLogoSvg } from './StackLogoSvg';

interface DeveloperDocsViewProps {
  userRole: OperatorRole;
  isAr: boolean;
  onOpenPresentation: () => void;
  onNotify: (message: string, isError?: boolean) => void;
}

const BACKEND_STACKS = [
  { id: 'laravel-php', label: 'Laravel' },
  { id: 'nestjs-node', label: 'NestJS' },
  { id: 'python-fastapi', label: 'FastAPI' },
  { id: 'java-springboot', label: 'Spring Boot' },
  { id: 'go-microservice', label: 'Go' },
];

const FRONTEND_STACKS = [
  { id: 'nextjs-node', label: 'Next.js' },
  { id: 'react-vite', label: 'React / Vite' },
  { id: 'vue-vite', label: 'Vue / Vite' },
  { id: 'angular-spa', label: 'Angular' },
  { id: 'react-native', label: 'React Native' },
];

function PermissionCell({ allowed, isAr }: { allowed: boolean; isAr: boolean }) {
  return (
    <td className="py-2.5 px-4">
      <span
        className={`inline-flex items-center gap-1.5 text-xs font-medium ${
          allowed
            ? 'text-emerald-700 dark:text-emerald-400'
            : 'text-slate-400 dark:text-slate-500'
        }`}
      >
        {allowed ? (
          <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <Minus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>{allowed ? (isAr ? 'نعم' : 'Oui') : isAr ? 'لا' : 'Non'}</span>
      </span>
    </td>
  );
}

export function DeveloperDocsView({
  userRole,
  isAr,
  onOpenPresentation,
  onNotify,
}: DeveloperDocsViewProps) {
  const handleDownloadPdf = async () => {
    try {
      await api.downloadPlatformDocsPdf();
      onNotify(
        isAr ? 'تم تحميل الدليل الكامل بصيغة PDF.' : 'Documentation complète téléchargée (PDF).'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Téléchargement impossible', true);
    }
  };

  const isBackendDev = userRole === 'backend-dev';
  const isFrontendDev = userRole === 'frontend-dev';
  const isCelluleLead = userRole === 'cellule-lead';
  const roleLabel = isBackendDev
    ? isAr
      ? 'مطوّر Backend'
      : 'Développeur Backend'
    : isCelluleLead
      ? isAr
        ? 'مسؤول الخلية (قراءة فقط)'
        : 'Responsable de la Cellule (Lecture seule)'
      : isFrontendDev
        ? isAr
          ? 'مطوّر Frontend'
          : 'Développeur Frontend'
        : isAr
          ? 'مسؤول SecOps'
          : 'Responsable SecOps';

  return (
    <div className="space-y-8 max-w-4xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-100/90 dark:bg-slate-800/70 flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5 text-slate-700 dark:text-slate-200" aria-hidden="true" />
          </div>
          <div className="space-y-0.5 min-w-0">
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              {isAr ? 'التوثيق والدليل السريع' : 'Documentation'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {isAr
                ? `الدور النشط: ${roleLabel} · الإعداد القياسي للفروع والمشاريع`
                : `Rôle actif : ${roleLabel} · Flux standard des projets et des branches`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenPresentation}
            className="inline-flex items-center gap-1.5 px-3.5 min-h-[40px] text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C121D] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Presentation className="w-3.5 h-3.5" />
            {isAr ? 'العرض التقديمي' : 'Présentation'}
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadPdf()}
            className="inline-flex items-center gap-1.5 px-4 min-h-[40px] text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileDown className="w-3.5 h-3.5" />
            {isAr ? 'تحميل PDF' : 'Télécharger le PDF'}
          </button>
        </div>
      </div>

      {/* Supported Stacks Showcase for Backend & Frontend */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div
          className={`rounded-xl border p-5 space-y-4 bg-white dark:bg-[#0C121D] ${
            isBackendDev
              ? 'border-cyan-400/70 dark:border-cyan-500/50'
              : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-cyan-50/80 dark:bg-cyan-950/35 border border-cyan-200/70 dark:border-cyan-900/50 flex items-center justify-center shrink-0">
              <Server className="w-4 h-4 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {isAr ? 'تقنيات Backend' : 'Stacks Backend'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAr ? 'APIs وخدمات Docker جاهزة للإنتاج' : 'APIs, microservices & Docker prêts'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {BACKEND_STACKS.map((s) => (
              <div
                key={s.id}
                className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                <StackLogoSvg id={s.id} className="w-4 h-4 shrink-0" />
                <span>{s.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div
          className={`rounded-xl border p-5 space-y-4 bg-white dark:bg-[#0C121D] ${
            isFrontendDev
              ? 'border-violet-400/70 dark:border-violet-500/50'
              : 'border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-violet-50/80 dark:bg-violet-950/35 border border-violet-200/70 dark:border-violet-900/50 flex items-center justify-center shrink-0">
              <Monitor className="w-4 h-4 text-violet-600 dark:text-violet-400" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {isAr ? 'تقنيات Frontend' : 'Stacks Frontend'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {isAr ? 'واجهات ويب مرتبطة بعقود API' : 'Interfaces web & contrats API'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {FRONTEND_STACKS.map((s) => (
              <div
                key={s.id}
                className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-[#06090F] text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                <StackLogoSvg id={s.id} className="w-4 h-4 shrink-0" />
                <span>{s.label}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6">
        <div className="flex items-center gap-2">
          <FolderPlus className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {isAr ? '01. إنشاء مشروع ومستودع' : '01. Créer un projet et un dépôt'}
          </h2>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {isAr
            ? 'افتح تبويب المشاريع، أنشئ مجلداً للمشروع ثم انقر على «مستودع جديد». اختر إطار العمل واسم المستودع فقط: تتكفل المنصة بإنشاء الهيكل الرسمي الكامل مع Docker وCI/CD وملف .env.example.'
            : 'Ouvrez l’onglet Projets, créez un dossier projet puis cliquez sur « Nouveau dépôt ». Deux champs suffisent : le framework et le nom du dépôt. La plateforme génère le squelette officiel complet avec Docker, CI/CD et .env.example.'}
        </p>
      </section>

      <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6">
        <div className="flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {isAr ? '02. تنظيم الفروع (develop و main)' : '02. Gestion des branches (develop et main)'}
          </h2>
        </div>
        <ul className="space-y-2 text-sm text-slate-600 dark:text-slate-300 list-disc ps-5">
          <li>
            <code className="font-mono text-xs text-slate-900 dark:text-slate-100">develop</code>
            {' — '}
            {isAr
              ? 'الفرع الافتراضي لبيئة التجربة (staging).'
              : 'branche par défaut utilisée pour le développement et le staging.'}
          </li>
          <li>
            <code className="font-mono text-xs text-slate-900 dark:text-slate-100">main</code>
            {' — '}
            {isAr
              ? 'فرع الإنتاج (production)، يُحدّث عبر Pull Request فقط.'
              : 'branche de production, mise à jour via Pull Request après validation CI.'}
          </li>
        </ul>
      </section>

      <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {isAr ? '03. صلاحيات الأدوار' : '03. Permissions par rôle'}
          </h2>
        </div>
        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0C121D]">
          <table className="w-full text-xs text-start">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2.5 px-4 text-start font-medium">{isAr ? 'الإجراء' : 'Action'}</th>
                <th className="py-2.5 px-4 text-start font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Server className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
                    Backend
                  </span>
                </th>
                <th className="py-2.5 px-4 text-start font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Monitor className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" aria-hidden="true" />
                    Frontend
                  </span>
                </th>
                <th className="py-2.5 px-4 text-start font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
                    SecOps
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-slate-700 dark:text-slate-300">
              <tr>
                <td className="py-2.5 px-4">{isAr ? 'عرض وإنشاء المشاريع' : 'Lire et créer des projets'}</td>
                <PermissionCell allowed isAr={isAr} />
                <PermissionCell allowed isAr={isAr} />
                <PermissionCell allowed isAr={isAr} />
              </tr>
              <tr>
                <td className="py-2.5 px-4">{isAr ? 'إعادة تسمية أو حذف مشروع' : 'Renommer / supprimer un projet'}</td>
                <PermissionCell allowed={false} isAr={isAr} />
                <PermissionCell allowed={false} isAr={isAr} />
                <PermissionCell allowed isAr={isAr} />
              </tr>
              <tr>
                <td className="py-2.5 px-4">{isAr ? 'إنشاء / نقل / حذف Backend' : 'Créer / déplacer / supprimer backend'}</td>
                <PermissionCell allowed isAr={isAr} />
                <PermissionCell allowed={false} isAr={isAr} />
                <PermissionCell allowed isAr={isAr} />
              </tr>
              <tr>
                <td className="py-2.5 px-4">{isAr ? 'إنشاء / نقل / حذف Frontend' : 'Créer / déplacer / supprimer frontend'}</td>
                <PermissionCell allowed={false} isAr={isAr} />
                <PermissionCell allowed isAr={isAr} />
                <PermissionCell allowed isAr={isAr} />
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-6">
        <div className="flex items-center gap-2">
          <Keyboard className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {isAr ? '04. الاختصار السريع' : '04. Raccourci clavier'}
          </h2>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {isAr
            ? 'اضغط Ctrl+K (أو ⌘+K) في أي وقت للبحث عن مشروع أو مستودع أو تنفيذ إجراء سريع.'
            : 'Appuyez sur Ctrl+K (ou ⌘+K) à tout moment pour retrouver un projet, un dépôt ou lancer une action.'}
        </p>
      </section>
    </div>
  );
}
