import { FileDown, Presentation } from 'lucide-react';
import { api } from '../api';
import type { OperatorRole } from '../types';

interface DeveloperDocsViewProps {
  userRole: OperatorRole;
  isAr: boolean;
  onOpenPresentation: () => void;
  onNotify: (message: string, isError?: boolean) => void;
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

  const roleLabel =
    userRole === 'backend-dev'
      ? isAr
        ? 'مطوّر Backend'
        : 'Développeur Backend'
      : userRole === 'frontend-dev'
        ? isAr
          ? 'مطوّر Frontend'
          : 'Développeur Frontend'
        : isAr
          ? 'مسؤول SecOps'
          : 'Responsable SecOps';

  return (
    <div className="space-y-8 max-w-3xl">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {isAr ? 'التوثيق والدليل السريع' : 'Documentation'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {isAr
              ? `الدور النشط: ${roleLabel} · الإعداد القياسي للفروع والمشاريع`
              : `Rôle actif : ${roleLabel} · Flux standard des projets et des branches`}
          </p>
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

      <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {isAr ? '01. إنشاء مشروع ومستودع' : '01. Créer un projet et un dépôt'}
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {isAr
            ? 'افتح تبويب المشاريع، أنشئ مجلداً للمشروع ثم انقر على «مستودع جديد». اختر إطار العمل واسم المستودع فقط: تتكفل المنصة بإنشاء الهيكل الرسمي الكامل مع Docker وCI/CD وملف .env.example.'
            : 'Ouvrez l’onglet Projets, créez un dossier projet puis cliquez sur « Nouveau dépôt ». Deux champs suffisent : le framework et le nom du dépôt. La plateforme génère le squelette officiel complet avec Docker, CI/CD et .env.example.'}
        </p>
      </section>

      <section className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {isAr ? '02. تنظيم الفروع (develop و main)' : '02. Gestion des branches (develop et main)'}
        </h2>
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
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {isAr ? '03. صلاحيات الأدوار' : '03. Permissions par rôle'}
        </h2>
        <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl bg-white dark:bg-[#0C121D]">
          <table className="w-full text-xs text-start">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2.5 px-4 text-start font-medium">{isAr ? 'الإجراء' : 'Action'}</th>
                <th className="py-2.5 px-4 text-start font-medium">Backend</th>
                <th className="py-2.5 px-4 text-start font-medium">Frontend</th>
                <th className="py-2.5 px-4 text-start font-medium">SecOps</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-slate-700 dark:text-slate-300">
              <tr>
                <td className="py-2.5 px-4">{isAr ? 'عرض وإنشاء المشاريع' : 'Lire et créer des projets'}</td>
                <td className="py-2.5 px-4">{isAr ? 'نعم' : 'Oui'}</td>
                <td className="py-2.5 px-4">{isAr ? 'نعم' : 'Oui'}</td>
                <td className="py-2.5 px-4">{isAr ? 'نعم' : 'Oui'}</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4">{isAr ? 'إعادة تسمية أو حذف مشروع' : 'Renommer / supprimer un projet'}</td>
                <td className="py-2.5 px-4">{isAr ? 'لا' : 'Non'}</td>
                <td className="py-2.5 px-4">{isAr ? 'لا' : 'Non'}</td>
                <td className="py-2.5 px-4">{isAr ? 'نعم' : 'Oui'}</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4">{isAr ? 'إنشاء / نقل / حذف Backend' : 'Créer / déplacer / supprimer backend'}</td>
                <td className="py-2.5 px-4">{isAr ? 'نعم' : 'Oui'}</td>
                <td className="py-2.5 px-4">{isAr ? 'لا' : 'Non'}</td>
                <td className="py-2.5 px-4">{isAr ? 'نعم' : 'Oui'}</td>
              </tr>
              <tr>
                <td className="py-2.5 px-4">{isAr ? 'إنشاء / نقل / حذف Frontend' : 'Créer / déplacer / supprimer frontend'}</td>
                <td className="py-2.5 px-4">{isAr ? 'لا' : 'Non'}</td>
                <td className="py-2.5 px-4">{isAr ? 'نعم' : 'Oui'}</td>
                <td className="py-2.5 px-4">{isAr ? 'نعم' : 'Oui'}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2 border-t border-slate-200 dark:border-slate-800 pt-6">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {isAr ? '04. الاختصار السريع' : '04. Raccourci clavier'}
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {isAr
            ? 'اضغط Ctrl+K (أو ⌘+K) في أي وقت للبحث عن مشروع أو مستودع أو تنفيذ إجراء سريع.'
            : 'Appuyez sur Ctrl+K (ou ⌘+K) à tout moment pour retrouver un projet, un dépôt ou lancer une action.'}
        </p>
      </section>
    </div>
  );
}
