import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BellRing,
  BookOpenCheck,
  Check,
  CheckCircle2,
  Coins,
  Copy,
  DatabaseBackup,
  FileText,
  GitBranch,
  History,
  Lock,
  Pause,
  Play,
  Rocket,
  RotateCcw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TrendingDown,
  Wallet,
} from 'lucide-react';
import heroBgImg from '../assets/images/presentation_algiers_hero_1797421276238.jpg';
import securityFlowImg from '../assets/images/presentation_security_flow_1797421274496.jpg';
import futureMobileImg from '../assets/images/presentation_future_mobile_1797421275143.jpg';
import { LanguageToggle, TechTerm, TechText, useLanguage } from '../i18n/language';
import {
  getPresentationBundle,
  type PresentationLaunchTarget,
} from '../presentation/platformPresentationData';

interface PublicPresentationPageProps {
  isAuthenticated: boolean;
  onOpenConsole: () => void;
  onLaunchFeature: (target: PresentationLaunchTarget) => void;
}

function PresentationImage({
  src,
  alt,
  fallbackLabel,
  className = '',
}: {
  src: string;
  alt: string;
  fallbackLabel: string;
  className?: string;
}) {
  const [broken, setBroken] = useState(false);

  if (broken) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#081224] via-[#0C192C] to-[#082F3C] text-slate-200 p-6 text-center ${className}`}
      >
        <ShieldCheck className="w-8 h-8 text-cyan-400 mb-2" />
        <span className="text-xs font-medium">{fallbackLabel}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className={className}
    />
  );
}

export function PublicPresentationPage({
  isAuthenticated,
  onOpenConsole,
  onLaunchFeature,
}: PublicPresentationPageProps) {
  const { lang, isRtl } = useLanguage();
  const isAr = lang === 'ar';

  const {
    architectureSteps,
    capabilities,
    glossary,
    beforeAfter,
    futureAdditions,
  } = getPresentationBundle(lang);

  // Architecture diagram state
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [isFlowPlaying, setIsFlowPlaying] = useState(true);

  // Existing capabilities interactive simulator state
  const [activeCapIdx, setActiveCapIdx] = useState(0);

  // Simulator 1: Blue/Green zero downtime
  const [activeSlot, setActiveSlot] = useState<'v1' | 'v2'>('v1');
  const [bgStatus, setBgStatus] = useState<
    'stable' | 'testing' | 'switched' | 'rolledback'
  >('stable');

  // Simulator 2: Supervision probe
  const [probing, setProbing] = useState(false);
  const [probeLatencyShift, setProbeLatencyShift] = useState(0);

  // Simulator 3: Vault leak detection
  const [hasExposedSecret, setHasExposedSecret] = useState(true);

  // Simulator 4: Catalog template
  const [selectedCatalogTpl, setSelectedCatalogTpl] = useState<
    'citoyen' | 'direction' | 'registre'
  >('citoyen');

  // Simulator 5: Sync & rollback timeline
  const [syncVersion, setSyncVersion] = useState(3);

  // Simulator 6: Backups
  const [backupCount, setBackupCount] = useState(3);
  const [lastBackupTime, setLastBackupTime] = useState<'morning' | 'now'>('morning');

  // Future additions state
  const [activeFutureIdx, setActiveFutureIdx] = useState(0);
  const [smsScenario, setSmsScenario] = useState<'auto-fixed' | 'needs-check'>('auto-fixed');
  const [aiQuestionIdx, setAiQuestionIdx] = useState(0);
  const [budgetPeriod, setBudgetPeriod] = useState<'monthly' | 'annual'>('monthly');
  const [mobileApproved, setMobileApproved] = useState(false);

  // Share copy link feedback
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (!isFlowPlaying) return;
    const timer = window.setInterval(() => {
      setActiveStepIdx((prev) => (prev + 1) % architectureSteps.length);
    }, 3200);
    return () => window.clearInterval(timer);
  }, [isFlowPlaying, architectureSteps.length]);

  const activeStep = architectureSteps[activeStepIdx] || architectureSteps[0];
  const activeCap = capabilities[activeCapIdx] || capabilities[0];
  const activeFuture = futureAdditions[activeFutureIdx] || futureAdditions[0];

  const handleCopyShareLink = async () => {
    try {
      const shareUrl = `${window.location.origin}/presentation`;
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2600);
    } catch {
      setCopiedLink(false);
    }
  };

  const triggerBlueGreenDemo = () => {
    setBgStatus('testing');
    window.setTimeout(() => {
      setActiveSlot((prev) => (prev === 'v1' ? 'v2' : 'v1'));
      setBgStatus('switched');
    }, 550);
  };

  const triggerRollbackDemo = () => {
    setActiveSlot('v1');
    setBgStatus('rolledback');
  };

  const runLiveProbeDemo = () => {
    setProbing(true);
    window.setTimeout(() => {
      setProbeLatencyShift((s) => (s + 1) % 3);
      setProbing(false);
    }, 450);
  };

  const aiFaqAnswers = isAr
    ? [
        {
          question: 'هل كافة البوابات العمومية متاحة وتعمل اليوم؟',
          answer:
            'نعم. جميع البوابات المتابعة تستجيب بشكل طبيعي ودون أي انقطاع. متوسط زمن الفتح سريع جداً (أقل من 150 ms) وتم تأكيد سلامة النسخ الاحتياطية الليلية.',
        },
        {
          question: 'هل يوجد خطر ضغط أو امتلاء هذا الأسبوع؟',
          answer:
            'تنبيه استباقي: مساحة التخزين الخاصة ببوابة ملفات التعمير ستصل إلى 80 % خلال 12 يوماً إذا استمرت نفس الوتيرة. تم تجهيز توسيع فوري جاهز للاعتماد دون أي توقف للخدمة.',
        },
        {
          question: 'ما هي التحديثات المنشورة خلال هذا الأسبوع؟',
          answer:
            'تم نشر 3 تحديثات بنجاح عبر آلية Blue / Green دون انقطاع للمواطنين. كما قام كاشف الأمان بمنع محاولة إرسال تحتوي على كلمة مرور مكشوفة قبل وصولها للنشر.',
        },
      ]
    : [
        {
          question: 'Tous nos portails sont-ils disponibles aujourd’hui ?',
          answer:
            'Oui. L’ensemble des portails publics suivis répond normalement sans interruption. Le temps d’ouverture moyen reste rapide (moins de 150 ms) et les copies de sauvegarde de cette nuit sont bien confirmées.',
        },
        {
          question: 'Y a-t-il un risque de saturation cette semaine ?',
          answer:
            'Attention préventive : l’espace de stockage du portail des dossiers d’urbanisme atteindra 80 % d’ici 12 jours si la cadence actuelle continue. Une extension simple est prête à être validée sans aucune coupure.',
        },
        {
          question: 'Quelles améliorations ont été publiées cette semaine ?',
          answer:
            'Trois mises à jour ont été publiées sans aucune interruption pour les citoyens. Une tentative de publication contenant un mot de passe non protégé a été bloquée automatiquement avant mise en ligne.',
        },
      ];

  const portalProbeSamples = isAr
    ? [
        {
          name: 'بوابة المواطن · الحالة المدنية',
          latencyMs: 92 + probeLatencyShift * 6,
          availability: '99.98 %',
        },
        {
          name: 'شباك رخص البناء والتعمير',
          latencyMs: 118 + probeLatencyShift * 9,
          availability: '99.95 %',
        },
        {
          name: 'الأرشيف والبريد الإداري',
          latencyMs: 84 + probeLatencyShift * 4,
          availability: '100 %',
        },
      ]
    : [
        {
          name: 'Portail Citoyen · État Civil',
          latencyMs: 92 + probeLatencyShift * 6,
          availability: '99.98 %',
        },
        {
          name: 'Guichet Permis & Urbanisme',
          latencyMs: 118 + probeLatencyShift * 9,
          availability: '99.95 %',
        },
        {
          name: 'Archives & Courrier Direction',
          latencyMs: 84 + probeLatencyShift * 4,
          availability: '100 %',
        },
      ];

  const DirectionalArrow = isRtl ? ArrowLeft : ArrowRight;

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-h-screen bg-[#06090F] text-slate-100 relative selection:bg-cyan-500/30"
    >
      {/* Subtle architectural dark grid backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 opacity-20 bg-[linear-gradient(to_right,rgba(100,116,139,0.16)_1px,transparent_1px),linear-gradient(to_bottom,rgba(100,116,139,0.16)_1px,transparent_1px)] bg-[size:42px_42px]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -top-40 left-1/4 w-[540px] h-[540px] rounded-full bg-cyan-500/10 blur-3xl"
      />

      {/* Top Bar Contract: 3 zones (Brand wordmark — 4 single-line links — Utility & CTA) */}
      <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-[#06090F]/90 backdrop-blur-md">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#accueil"
            className="font-display text-sm sm:text-base font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0"
          >
            {isAr
              ? 'ولاية الجزائر · الخلية التقنية للرقمنة'
              : "Wilaya d'Alger · Cellule Numérisation"}
          </a>

          <nav
            aria-label={isAr ? 'أقسام العرض التقديمي' : 'Sections de la présentation'}
            className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-300"
          >
            <a
              href="#architecture"
              className="hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0"
            >
              {isAr ? 'الهيكلة المبسطة' : 'Architecture'}
            </a>
            <a
              href="#fonctionnalites"
              className="hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0"
            >
              {isAr ? 'الوظائف الحالية' : 'Fonctionnalités'}
            </a>
            <a
              href="#vulgarisation"
              className="hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0"
            >
              {isAr ? 'بأبسط عبارة' : 'En termes simples'}
            </a>
            <a
              href="#futures-additions"
              className="hover:text-cyan-400 transition-colors whitespace-nowrap shrink-0"
            >
              {isAr ? 'التطويرات القادمة' : 'Futures additions'}
            </a>
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <LanguageToggle variant="dark" />
            <button
              type="button"
              onClick={onOpenConsole}
              className="inline-flex items-center gap-2 px-3.5 sm:px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm shadow-cyan-950/40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isAuthenticated ? (
                <>
                  {!isRtl && <ArrowLeft className="w-3.5 h-3.5" />}
                  <span>{isAr ? 'العودة إلى المنصة' : 'Retour à la console'}</span>
                  {isRtl && <ArrowRight className="w-3.5 h-3.5" />}
                </>
              ) : (
                <>
                  <span>{isAr ? 'فتح لوحة التحكم' : 'Ouvrir la console'}</span>
                  <DirectionalArrow className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 max-w-[1200px] mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-20">
        {/* SECTION 1: HERO & INSTITUTIONAL OVERVIEW */}
        <section id="accueil" className="space-y-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between gap-6">
              <div className="space-y-5">
                <div className="flex items-center gap-3.5">
                  <div className="w-11 h-11 rounded-lg bg-white border border-slate-700/80 p-1 shrink-0 flex items-center justify-center">
                    <img
                      src="/assets/aistudio/image_3c51aca1.png"
                      alt={isAr ? 'شعار ولاية الجزائر' : "Emblème de la Wilaya d'Alger"}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="text-xs text-slate-400">
                    <span>{isAr ? 'العرض التنفيذي للإدارة' : 'Présentation Direction'}</span>
                    <span aria-hidden="true"> · </span>
                    <span className="text-cyan-400 font-medium">
                      {isAr ? 'ولاية الجزائر' : "Wilaya d'Alger"}
                    </span>
                  </div>
                </div>

                <h1 className="font-display text-[clamp(2rem,3.6vw,3.1rem)] font-bold tracking-tight leading-[1.18] text-slate-50">
                  {isAr
                    ? 'منصة القيادة الموحدة التي تحوّل المشاريع الرقمية إلى خدمات عمومية موثوقة دون تعقيد أو انقطاع.'
                    : 'La plateforme qui transforme vos projets numériques en services fiables, sans jargon ni coupure.'}
                </h1>

                <p className="text-base text-slate-300 leading-relaxed max-w-[65ch]">
                  {isAr ? (
                    <TechText text="صُمّمت هذه المنصة خصيصاً للخلية التقنية للرقمنة لولاية الجزائر، لتجمع في فضاء واحد تجهيز البوابات الجديدة، التدقيق الأمني SecOps، النشر الآمن عبر Blue / Green، والمراقبة المستمرة على مدار 24/7 مع الحفاظ على كافة المصطلحات التقنية كما هي." />
                  ) : (
                    'Conçue pour la Cellule Technique de Numérisation, cette plateforme réunit en un seul endroit la préparation des nouveaux portails, leur contrôle de sécurité, leur mise en ligne auprès des citoyens et leur surveillance continue 24h/24.'
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href="#fonctionnalites"
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm shadow-cyan-950/40 transition-colors whitespace-nowrap shrink-0"
                >
                  <Rocket className="w-4 h-4" />
                  <span>
                    {isAr ? 'تجربة وتشغيل الوظائف' : 'Tester et lancer les fonctions'}
                  </span>
                </a>

                <button
                  type="button"
                  onClick={handleCopyShareLink}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg border border-slate-700/90 bg-[#0C121D] hover:bg-slate-800/70 text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedLink ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>
                        {isAr ? 'تم نسخ الرابط للمشاركة' : 'Lien copié pour partage'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{isAr ? 'نسخ رابط العرض المباشر' : 'Copier le lien public'}</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="lg:col-span-6 min-h-[280px]">
              <div className="relative h-full rounded-xl overflow-hidden border border-slate-800 bg-[#0C121D]">
                <PresentationImage
                  src={heroBgImg}
                  alt={
                    isAr
                      ? 'مركز القيادة الرقمية المطل على خليج الجزائر'
                      : "Centre de pilotage numérique face à la baie d'Alger"
                  }
                  fallbackLabel="Wilaya d'Alger · Centre de Pilotage"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#06090F]/95 via-[#06090F]/65 to-transparent p-5 sm:p-6">
                  <div className="text-xs font-medium text-cyan-400">
                    {isAr
                      ? 'الخلية التقنية للرقمنة · ولاية الجزائر'
                      : "Cellule Technique de Numérisation · Wilaya d'Alger"}
                  </div>
                  <div className="mt-1 text-sm sm:text-base font-semibold text-slate-100">
                    {isAr
                      ? 'حلقة وصل واضحة ومباشرة بين الفرق التقنية ومسؤول الخلية.'
                      : 'Un centre de commandement clair entre les équipes techniques et le responsable.'}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4-Column Executive Overview Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {(isAr
              ? [
                  {
                    figure: 'فضاء واحد',
                    label: 'قيادة مركزية موحّدة',
                    note: 'جمع كافة البوابات، الفرق، والمؤشرات في لوحة قيادة واحدة.',
                  },
                  {
                    figure: '4 مراحل',
                    label: 'مسار مضبوط ومراقب',
                    note: 'من فكرة إنشاء الخدمة حتى تأمينها ومراقبتها يومياً.',
                  },
                  {
                    figure: '0 انقطاع',
                    label: 'استمرارية الخدمة العمومية',
                    note: 'تحديثات فورية دون إغلاق الموقع في وجه المواطنين.',
                  },
                  {
                    figure: '4 تطويرات',
                    label: 'رؤية مستقبلية جاهزة',
                    note: 'تنبيهات SMS، مساعد ذكي، متابعة الميزانية، وتطبيق الهاتف.',
                  },
                ]
              : [
                  {
                    figure: '1 Espace',
                    label: 'Pilotage centralisé',
                    note: 'Tous les portails, équipes et rapports réunis au même endroit.',
                  },
                  {
                    figure: '4 Étapes',
                    label: 'Parcours maîtrisé',
                    note: 'De la création d’un projet jusqu’à sa protection continue.',
                  },
                  {
                    figure: '0 Coupure',
                    label: 'Continuité usager',
                    note: 'Les mises à jour se font sans fermer l’accès aux citoyens.',
                  },
                  {
                    figure: '4 Évolutions',
                    label: 'Vision d’avenir',
                    note: 'Alertes SMS, assistant intelligent, suivi budget et app mobile.',
                  },
                ]
            ).map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-slate-800/90 bg-[#0C121D] p-5 space-y-1.5"
              >
                <div className="font-display text-2xl font-bold text-cyan-400 tabular-nums">
                  <TechText text={item.figure} />
                </div>
                <div className="text-sm font-semibold text-slate-100">{item.label}</div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  <TechText text={item.note} />
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* SECTION 2: ANIMATED ARCHITECTURE FLOW DIAGRAM */}
        <section id="architecture" className="space-y-6 pt-4 border-t border-slate-800/80">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <div className="text-xs font-medium text-cyan-400">
                {isAr
                  ? '01. الهيكلة المبسّطة للمنصة'
                  : '01. Architecture expliquée simplement'}
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-50">
                {isAr
                  ? 'كيف ينتقل المشروع الرقمي من مرحلة الإنجاز إلى المواطن بأمان تام'
                  : 'Comment un service passe de l’idée au citoyen en toute sécurité'}
              </h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                {isAr
                  ? 'اضغط على أي مرحلة في المخطط التفاعلي أدناه لفهم دورها العملي وتشغيل الأداة الموافقة لها.'
                  : 'Cliquez sur une étape du schéma ci-dessous pour comprendre son rôle concret et ouvrir l’outil correspondant.'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setIsFlowPlaying((p) => !p)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border border-slate-700 bg-[#0C121D] hover:bg-slate-800 text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isFlowPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5 text-cyan-400" />
                  <span>
                    {isAr ? 'إيقاف الحركة مؤقتاً' : 'Mettre l’animation en pause'}
                  </span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{isAr ? 'تشغيل حركة المسار' : 'Animer le parcours'}</span>
                </>
              )}
            </button>
          </div>

          {/* Animated SVG Workflow Diagram (always dir="ltr" on SVG so coordinates stay exact; nodes order naturally LTR or RTL!) */}
          <div className="rounded-xl border border-slate-800/90 bg-[#0C121D] p-5 sm:p-6 space-y-5">
            <div dir="ltr" className="overflow-x-auto">
              <svg
                viewBox="0 0 880 185"
                className="w-full min-w-[640px] h-auto select-none"
                role="img"
                aria-label={
                  isAr
                    ? 'مخطط تفاعلي متحرك للمراحل الأربع للمنصة'
                    : 'Diagramme animé des 4 étapes de la plateforme'
                }
              >
                {/* Governance Top Labels */}
                {(isAr
                  ? [
                      { x: 115, label: 'الإشراف والمواطن 24/7', accent: 'fill-emerald-400' },
                      { x: 335, label: 'Blue / Green نشر', accent: 'fill-slate-400' },
                      { x: 555, label: 'مسؤول الأمن SecOps', accent: 'fill-cyan-400' },
                      { x: 765, label: 'فرق الإنجاز', accent: 'fill-slate-400' },
                    ]
                  : [
                      { x: 115, label: 'Équipes de Réalisation', accent: 'fill-slate-400' },
                      { x: 335, label: 'Responsable Validation', accent: 'fill-cyan-400' },
                      { x: 555, label: 'Diffusion Sans Coupure', accent: 'fill-slate-400' },
                      { x: 765, label: 'Direction & Usagers 24/7', accent: 'fill-emerald-400' },
                    ]
                ).map((g) => (
                  <text
                    key={g.x}
                    x={g.x}
                    y="24"
                    textAnchor="middle"
                    className={`${g.accent} text-[11px] font-semibold`}
                  >
                    {g.label}
                  </text>
                ))}

                {/* Animated connecting track lines */}
                {[0, 1, 2].map((connIdx) => {
                  const x1 = 200 + connIdx * 215;
                  const x2 = x1 + 45;
                  const logicalStepRequired = isRtl ? 3 - connIdx : connIdx + 1;
                  const activeConn = activeStepIdx >= logicalStepRequired;
                  return (
                    <g key={connIdx}>
                      <line
                        x1={x1}
                        y1={98}
                        x2={x2}
                        y2={98}
                        stroke={activeConn ? '#06B6D4' : '#334155'}
                        strokeWidth="2.5"
                      />
                      <line
                        x1={x1}
                        y1={98}
                        x2={x2}
                        y2={98}
                        stroke="#22D3EE"
                        strokeWidth="2.5"
                        className={
                          isFlowPlaying
                            ? isRtl
                              ? 'presentation-flow-line-rtl'
                              : 'presentation-flow-line'
                            : ''
                        }
                        opacity={isFlowPlaying ? 0.9 : 0}
                      />
                      {isRtl ? (
                        <polygon
                          points={`${x1 + 6},92 ${x1},98 ${x1 + 6},104`}
                          fill={activeConn ? '#22D3EE' : '#475569'}
                        />
                      ) : (
                        <polygon
                          points={`${x2 - 6},92 ${x2},98 ${x2 - 6},104`}
                          fill={activeConn ? '#22D3EE' : '#475569'}
                        />
                      )}
                    </g>
                  );
                })}

                {/* 4 Clickable Interactive Stage Nodes (right-to-left order in Arabic!) */}
                {architectureSteps.map((step, idx) => {
                  const visualSlot = isRtl ? 3 - idx : idx;
                  const nodeX = 25 + visualSlot * 215;
                  const isActive = idx === activeStepIdx;
                  return (
                    <g
                      key={step.id}
                      onClick={() => {
                        setIsFlowPlaying(false);
                        setActiveStepIdx(idx);
                      }}
                      className="cursor-pointer"
                    >
                      <rect
                        x={nodeX}
                        y={48}
                        width={175}
                        height={100}
                        rx={12}
                        fill={isActive ? '#0F2538' : '#080E18'}
                        stroke={isActive ? '#06B6D4' : '#1E293B'}
                        strokeWidth={isActive ? 2 : 1.25}
                      />
                      <text
                        x={isRtl ? nodeX + 159 : nodeX + 16}
                        y={74}
                        textAnchor={isRtl ? 'end' : 'start'}
                        className={`text-[11px] font-mono font-bold ${
                          isActive ? 'fill-cyan-400' : 'fill-slate-400'
                        }`}
                      >
                        {isAr ? `المرحلة ${step.number}` : `Étape ${step.number}`}
                      </text>
                      <text
                        x={isRtl ? nodeX + 159 : nodeX + 16}
                        y={98}
                        textAnchor={isRtl ? 'end' : 'start'}
                        className="fill-slate-100 text-[14px] font-semibold"
                      >
                        {step.shortTitle}
                      </text>
                      <text
                        x={isRtl ? nodeX + 159 : nodeX + 16}
                        y={124}
                        textAnchor={isRtl ? 'end' : 'start'}
                        className={`text-[11px] ${
                          isActive ? 'fill-emerald-400' : 'fill-slate-500'
                        }`}
                      >
                        {isActive
                          ? isAr
                            ? 'محدّدة حالياً'
                            : 'Sélectionnée'
                          : isAr
                          ? 'اضغط للتفاصيل'
                          : 'Cliquer pour détails'}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Active Stage Detail + Visual Shield Illustration */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch pt-2 border-t border-slate-800/80">
              <div className="lg:col-span-7 flex flex-col justify-between gap-4 pt-2">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span className="text-cyan-400 font-semibold">
                      <TechText
                        text={
                          isAr
                            ? `المرحلة ${activeStep.number} · ${activeStep.owner}`
                            : `Étape ${activeStep.number} · ${activeStep.owner}`
                        }
                      />
                    </span>
                    <span>
                      {isAr
                        ? 'اضغط على مرحلة أخرى أعلاه للمقارنة'
                        : 'Cliquez sur une autre étape ci-dessus pour comparer'}
                    </span>
                  </div>

                  <h3 className="font-display text-xl font-bold text-slate-50">
                    <TechText text={activeStep.title} />
                  </h3>

                  <p className="text-sm text-slate-300 leading-relaxed">
                    <TechText text={activeStep.summary} />
                  </p>

                  <div className="rounded-lg border border-cyan-500/30 bg-cyan-950/20 p-4 space-y-1">
                    <div className="text-xs font-semibold text-cyan-300">
                      {isAr ? 'الشرح المبسط للمسؤول' : 'Comment comprendre cela simplement'}
                    </div>
                    <p className="text-sm text-slate-200 leading-relaxed">
                      <TechText text={activeStep.plainExplanation} />
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
                  <div className="text-xs text-emerald-400 font-medium">
                    <TechText
                      text={
                        isAr
                          ? `النتيجة لكم: ${activeStep.directorOutcome}`
                          : `Résultat pour vous : ${activeStep.directorOutcome}`
                      }
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => onLaunchFeature(activeStep.target)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>
                      <TechText
                        text={
                          isAr
                            ? `فتح: ${activeStep.target.launchLabel}`
                            : `Lancer : ${activeStep.target.launchLabel}`
                        }
                      />
                    </span>
                    <DirectionalArrow className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5 min-h-[210px] pt-2">
                <div className="relative h-full rounded-xl overflow-hidden border border-slate-800 bg-[#080E18]">
                  <PresentationImage
                    src={securityFlowImg}
                    alt={
                      isAr
                        ? 'رسم توضيحي للوحدات الأربع المترابطة تحت درع الحماية'
                        : 'Illustration des quatre modules reliés sous bouclier protecteur'
                    }
                    fallbackLabel="4 étapes protégées"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#06090F]/95 via-[#06090F]/55 to-transparent p-4">
                    <div className="text-xs font-medium text-emerald-400">
                      {isAr ? 'حماية مستمرة في كل مرحلة' : 'Protection continue à chaque étape'}
                    </div>
                    <div className="text-xs text-slate-200 mt-0.5">
                      {isAr
                        ? 'كل مرحلة تتحقق من سلامة المرحلة التي تليها قبل فتح الخدمة للجمهور.'
                        : 'Chaque bloc vérifie le suivant avant toute ouverture au public.'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 3: EXISTING CAPABILITIES (INTERACTIVE PREVIEWS + REAL LAUNCH) */}
        <section id="fonctionnalites" className="space-y-6 pt-4 border-t border-slate-800/80">
          <div className="space-y-2 max-w-3xl">
            <div className="text-xs font-medium text-cyan-400">
              {isAr
                ? '02. الوظائف الحالية · معاينة تفاعلية وتشغيل مباشر'
                : '02. Fonctionnalités actuelles · Aperçus & Lancement direct'}
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-50">
              {isAr
                ? 'جرّب الآليات التفاعلية هنا، أو افتح الأداة الحقيقية مباشرة'
                : 'Testez les mécanismes ici, ou ouvrez directement l’outil réel'}
            </h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              {isAr
                ? 'اختر أي وظيفة للتجربة الآمنة داخل الصفحة، ثم اضغط على زر التشغيل للانتقال مباشرة إلى فضائها داخل لوحة التحكم.'
                : 'Choisissez une capacité à gauche pour manipuler une simulation sans risque à droite, puis cliquez sur le bouton de lancement pour accéder directement à cet espace dans la console.'}
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            {/* Left Selector Column (6 real features) */}
            <div className="lg:col-span-5 space-y-2.5">
              {capabilities.map((cap, idx) => {
                const selected = idx === activeCapIdx;
                return (
                  <button
                    key={cap.id}
                    type="button"
                    onClick={() => setActiveCapIdx(idx)}
                    className={`w-full text-start rounded-xl border p-4 transition-colors cursor-pointer ${
                      selected
                        ? 'border-cyan-500/70 bg-cyan-950/30 text-slate-50'
                        : 'border-slate-800/90 bg-[#0C121D] hover:border-slate-700 text-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-cyan-400 tabular-nums">
                        <TechText text={`${cap.number}. ${cap.subtitle}`} />
                      </span>
                      <DirectionalArrow
                        className={`w-3.5 h-3.5 transition-transform ${
                          selected ? 'text-cyan-400' : 'text-slate-600'
                        }`}
                      />
                    </div>
                    <div className="mt-1 font-display text-base font-bold text-slate-100">
                      <TechText text={cap.title} />
                    </div>
                    <div className="mt-1 text-xs text-slate-400">
                      <TechText text={cap.keyBenefit} />
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Right Live Interactive Preview & Launch Panel */}
            <div className="lg:col-span-7 rounded-xl border border-slate-800/90 bg-[#0C121D] p-5 sm:p-6 flex flex-col justify-between gap-5">
              <div className="space-y-4">
                <div className="space-y-2">
                  <div className="text-xs text-cyan-400 tabular-nums font-semibold">
                    <TechText
                      text={
                        isAr
                          ? `الوظيفة ${activeCap.number} · ${activeCap.keyBenefit}`
                          : `Fonctionnalité ${activeCap.number} · ${activeCap.keyBenefit}`
                      }
                    />
                  </div>
                  <h3 className="font-display text-xl sm:text-2xl font-bold text-slate-50">
                    <TechText text={activeCap.title} />
                  </h3>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    <TechText text={activeCap.plainSummary} />
                  </p>
                  <p className="text-xs sm:text-sm text-cyan-200/90 bg-[#06090F] border border-slate-800 rounded-lg px-3.5 py-2.5 leading-relaxed">
                    <TechText text={activeCap.simpleAnalogy} />
                  </p>
                </div>

                {/* INTERACTIVE SANDBOX SIMULATOR FOR SELECTED CAPABILITY */}
                <div className="rounded-xl border border-slate-800 bg-[#06090F] p-4 sm:p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
                    <span className="text-xs font-semibold text-slate-200">
                      {isAr
                        ? 'محاكاة تفاعلية مباشرة في هذه الصفحة'
                        : 'Démonstration interactive sur cette page'}
                    </span>
                    <span className="text-[11px] text-slate-400">
                      {isAr
                        ? 'تجربة آمنة دون أي تأثير على الإنتاج'
                        : 'Simulation pédagogique sans impact réel'}
                    </span>
                  </div>

                  {/* 1. Blue / Green Simulator */}
                  {activeCap.id === 'bluegreen' && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div
                          className={`rounded-lg border p-3.5 transition-colors ${
                            activeSlot === 'v1'
                              ? 'border-emerald-500/60 bg-emerald-950/20'
                              : 'border-slate-800 bg-[#0C121D]'
                          }`}
                        >
                          <div className="text-xs font-semibold text-slate-200">
                            {isAr ? (
                              <TechText text="الفضاء الأزرق Blue · النسخة المستقرة" />
                            ) : (
                              'Espace Bleu · Version stable précédente'
                            )}
                          </div>
                          <div className="mt-1 text-xs font-medium text-emerald-400">
                            {activeSlot === 'v1' ? (
                              <TechText
                                text={
                                  isAr
                                    ? 'متصل — يستقبل 100 % من الزوار'
                                    : 'En ligne — Reçoit 100 % des citoyens'
                                }
                              />
                            ) : isAr ? (
                              'في وضع الاستعداد للتراجع الفوري'
                            ) : (
                              'En réserve prête au retour arrière'
                            )}
                          </div>
                        </div>
                        <div
                          className={`rounded-lg border p-3.5 transition-colors ${
                            activeSlot === 'v2'
                              ? 'border-cyan-500/70 bg-cyan-950/25'
                              : 'border-slate-800 bg-[#0C121D]'
                          }`}
                        >
                          <div className="text-xs font-semibold text-slate-200">
                            {isAr ? (
                              <TechText text="الفضاء الأخضر Green · النسخة المحدثة" />
                            ) : (
                              'Espace Vert · Nouvelle mise à jour'
                            )}
                          </div>
                          <div className="mt-1 text-xs font-medium text-cyan-400">
                            {activeSlot === 'v2' ? (
                              <TechText
                                text={
                                  isAr
                                    ? 'متصل — يستقبل 100 % من الزوار'
                                    : 'En ligne — Reçoit 100 % des citoyens'
                                }
                              />
                            ) : isAr ? (
                              'مفحوص بصمت دون إغلاق الموقع'
                            ) : (
                              'Vérifié en silence sans couper le site'
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs text-slate-300">
                          {bgStatus === 'testing'
                            ? isAr
                              ? 'جارٍ التحقق من سلامة النسخة الجديدة قبل التحويل...'
                              : 'Vérification de la nouvelle version avant bascule...'
                            : bgStatus === 'switched'
                            ? isAr
                              ? 'تم التحويل بنجاح: 0 ثانية انقطاع مسجّلة.'
                              : 'Bascule réussie : 0 seconde d’interruption constatée.'
                            : bgStatus === 'rolledback'
                            ? isAr
                              ? 'تم رصد خلل: تراجع آلي فوري نحو النسخة المستقرة.'
                              : 'Anomalie détectée : retour automatique immédiat vers la version stable.'
                            : isAr
                            ? 'جاهز: جرّب التحديث دون انقطاع أو محاكاة التراجع الفوري.'
                            : 'Prêt : testez une mise en ligne ou un retour d’urgence.'}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={triggerBlueGreenDemo}
                            className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                          >
                            <TechText
                              text={isAr ? 'تبديل Blue / Green دون توقف' : 'Basculer sans coupure'}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={triggerRollbackDemo}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg border border-amber-500/40 text-amber-300 hover:bg-amber-950/30 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>
                              {isAr ? 'محاكاة التراجع الفوري' : 'Simuler retour arrière'}
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 2. Supervision Probe Simulator */}
                  {activeCap.id === 'supervision' && (
                    <div className="space-y-3">
                      <div className="space-y-2">
                        {portalProbeSamples.map((p) => (
                          <div
                            key={p.name}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0C121D] px-3.5 py-2.5 text-xs"
                          >
                            <span className="font-medium text-slate-200">{p.name}</span>
                            <div
                              dir="ltr"
                              className="flex items-center gap-3 font-mono tabular-nums"
                            >
                              <span className="text-emerald-400">
                                {isAr ? `متاح · ${p.availability}` : `Accessible · ${p.availability}`}
                              </span>
                              <span className="text-slate-400">{p.latencyMs} ms</span>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-xs text-slate-400">
                          <TechText
                            text={
                              isAr
                                ? 'يتم فحص كل بوابة آلياً عبر مجسات SLA كل دقيقة.'
                                : 'Chaque portail est contrôlé automatiquement toutes les minutes.'
                            }
                          />
                        </span>
                        <button
                          type="button"
                          onClick={runLiveProbeDemo}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                        >
                          <Activity className="w-3.5 h-3.5" />
                          <span>
                            {probing
                              ? isAr
                                ? 'جارٍ الفحص...'
                                : 'Contrôle en cours...'
                              : isAr
                              ? 'إطلاق فحص تجريبي الآن'
                              : 'Lancer un contrôle test'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 3. Vault & Leak Scanner Simulator */}
                  {activeCap.id === 'vault' && (
                    <div className="space-y-3">
                      <div
                        className={`rounded-lg border p-3.5 flex items-start gap-3 ${
                          hasExposedSecret
                            ? 'border-red-500/50 bg-red-950/20 text-red-200'
                            : 'border-emerald-500/50 bg-emerald-950/20 text-emerald-200'
                        }`}
                      >
                        {hasExposedSecret ? (
                          <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                        ) : (
                          <Lock className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-1 text-xs">
                          <div className="font-semibold">
                            <TechText
                              text={
                                hasExposedSecret
                                  ? isAr
                                    ? 'تم إيقاف النشر: رصد كلمة مرور مكشوفة في ملف العمل قبل الرفع.'
                                    : 'Publication bloquée : un mot de passe était laissé visible dans un document de travail.'
                                  : isAr
                                  ? 'تمت الموافقة: كافة الأسرار محفوظة ومشفّرة داخل خزينة .env الآمنة.'
                                  : 'Validation autorisée : tous les accès sensibles sont enfermés et chiffrés dans le coffre-fort.'
                              }
                            />
                          </div>
                          <div className="opacity-85">
                            {hasExposedSecret
                              ? isAr
                                ? 'الكاشف يمنع الأخطاء البشرية آلياً قبل وصولها للخادم العام.'
                                : 'Le détecteur empêche automatiquement l’erreur humaine avant toute mise en ligne.'
                              : isAr
                              ? 'حتى عند تصفح ملفات المشروع، تبقى المفاتيح الحساسة مخفية ومحمية.'
                              : 'Même en cas de lecture du projet, aucun mot de passe confidentiel n’apparaît.'}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setHasExposedSecret(true)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                            hasExposedSecret
                              ? 'border-red-500 bg-red-950/40 text-red-200'
                              : 'border-slate-700 text-slate-300'
                          }`}
                        >
                          {isAr
                            ? 'محاكاة نسيان كلمة سر مكشوفة'
                            : 'Simuler un oubli de mot de passe'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setHasExposedSecret(false)}
                          className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                            !hasExposedSecret
                              ? 'border-emerald-500 bg-emerald-950/40 text-emerald-200'
                              : 'border-slate-700 text-slate-300'
                          }`}
                        >
                          <TechText
                            text={
                              isAr
                                ? 'تأمين المفاتيح داخل .env Vault'
                                : 'Protéger via le coffre-fort'
                            }
                          />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 4. 1-Click Catalog Simulator */}
                  {activeCap.id === 'catalog' && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap gap-2">
                        {(isAr
                          ? [
                              { id: 'citoyen', label: 'بوابة مواطن إلكترونية' },
                              { id: 'direction', label: 'خدمة داخلية للمديرية' },
                              { id: 'registre', label: 'قاعدة بيانات مؤمّنة' },
                            ]
                          : [
                              { id: 'citoyen', label: 'Portail Citoyen Web' },
                              { id: 'direction', label: 'Service Interne Direction' },
                              { id: 'registre', label: 'Base de Données Sécurisée' },
                            ]
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setSelectedCatalogTpl(opt.id as 'citoyen' | 'direction' | 'registre')
                            }
                            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                              selectedCatalogTpl === opt.id
                                ? 'border-cyan-500 bg-cyan-950/40 text-cyan-200'
                                : 'border-slate-800 bg-[#0C121D] text-slate-400'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-200">
                        {(isAr
                          ? [
                              `حجز فضاء معزول للنطاق ${selectedCatalogTpl}.alger.dz`,
                              'تفعيل شهادة التشفير SSL / TLS تلقائياً',
                              'ربط مجس المراقبة المستمرة SLA مباشرة',
                              'جدولة النسخ الاحتياطي الآلي منذ اليوم الأول',
                            ]
                          : [
                              `Espace isolé « ${selectedCatalogTpl}.alger.dz » réservé`,
                              'Protection cadenas de sécurité SSL activée d’office',
                              'Sonde de disponibilité SLA rattachée automatiquement',
                              'Sauvegarde quotidienne programmée dès le 1er jour',
                            ]
                        ).map((item) => (
                          <div
                            key={item}
                            className="flex items-center gap-2 rounded-lg border border-slate-800 bg-[#0C121D] px-3 py-2"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span>
                              <TechText text={item} />
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 5. Sync & Rollback Timeline Simulator */}
                  {activeCap.id === 'sync' && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0C121D] p-3.5 text-xs">
                        <div>
                          <div className="font-semibold text-slate-100">
                            {isAr
                              ? `الحالة الحالية للمشروع: النسخة المعتمدة رقم ${syncVersion}`
                              : `État actuel du projet : Version validée n°${syncVersion}`}
                          </div>
                          <div className="text-slate-400 mt-0.5">
                            <TechText
                              text={
                                isAr
                                  ? 'مزامنة Git Sync مكتملة بين حواسيب الفريق وخادم الولاية.'
                                  : 'Travail d’équipe et serveur de la Wilaya parfaitement alignés.'
                              }
                            />
                          </div>
                        </div>
                        <span className="font-mono text-emerald-400 font-semibold tabular-nums">
                          {isAr ? 'متزامن' : 'Synchronisé'}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setSyncVersion((v) => v + 1)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                        >
                          <GitBranch className="w-3.5 h-3.5" />
                          <span>
                            {isAr ? 'حفظ مرحلة تطوير جديدة' : 'Enregistrer une nouvelle étape'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={syncVersion <= 1}
                          onClick={() => setSyncVersion((v) => Math.max(1, v - 1))}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-700 text-slate-200 disabled:opacity-40 cursor-pointer"
                        >
                          <History className="w-3.5 h-3.5" />
                          <span>
                            {isAr ? 'العودة إلى النسخة السابقة' : 'Revenir à l’étape précédente'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* 6. Backups Simulator */}
                  {activeCap.id === 'backups' && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0C121D] p-3.5 text-xs">
                        <div className="space-y-0.5">
                          <div className="font-semibold text-slate-100 tabular-nums">
                            {isAr
                              ? `${backupCount} نسخ احتياطية مفحوصة وجاهزة للاسترجاع`
                              : `${backupCount} copies de sauvegarde vérifiées disponibles`}
                          </div>
                          <div className="text-slate-400">
                            {isAr
                              ? `آخر نسخة آمنة: ${
                                  lastBackupTime === 'now'
                                    ? 'الآن (نسخة تجريبية يدوية)'
                                    : 'اليوم على الساعة 03:00'
                                }`
                              : `Dernière copie sûre : ${
                                  lastBackupTime === 'now'
                                    ? 'À l’instant (sauvegarde manuelle test)'
                                    : 'Aujourd’hui à 03:00'
                                }`}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setBackupCount((c) => c + 1);
                            setLastBackupTime('now');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white cursor-pointer"
                        >
                          <DatabaseBackup className="w-3.5 h-3.5" />
                          <span>
                            {isAr ? 'تجربة حفظ نسخة الآن' : 'Tester une sauvegarde immédiate'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* REAL LAUNCH FOOTER BAR */}
              <div className="pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-400">
                  {isAuthenticated
                    ? isAr
                      ? 'الجلسة مفتوحة: دخول مباشر وفوري.'
                      : 'Session ouverte : accès direct immédiat.'
                    : isAr
                    ? 'يتطلب تسجيل الدخول للوصول إلى البيانات الفعلية للولاية.'
                    : 'Connexion requise pour accéder aux données réelles de la Wilaya.'}
                </div>
                <button
                  type="button"
                  onClick={() => onLaunchFeature(activeCap.target)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Rocket className="w-3.5 h-3.5" />
                  <span>
                    <TechText
                      text={
                        isAr
                          ? `${activeCap.actionButtonLabel} داخل المنصة`
                          : `${activeCap.actionButtonLabel} dans la console`
                      }
                    />
                  </span>
                  <DirectionalArrow className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* SECTION 4: SIMPLE GLOSSARY & BEFORE / AFTER VALUE */}
        <section id="vulgarisation" className="space-y-8 pt-4 border-t border-slate-800/80">
          <div className="space-y-2 max-w-3xl">
            <div className="text-xs font-medium text-cyan-400">
              {isAr
                ? '03. المصطلحات التقنية مشروحة ببساطة دون تحريف'
                : '03. Les mots techniques expliqués simplement'}
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-50">
              {isAr
                ? 'فهم كل آلية بوضوح مع الحفاظ على اسمها التقني الدقيق'
                : 'Comprendre chaque mécanisme sans être informaticien'}
            </h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              {isAr
                ? 'عند سماع هذه المصطلحات التقنية خلال اجتماعات المتابعة، تبقى أسماؤها المعتمدة كما هي مع شرح دورها العملي بلغة إدارية واضحة.'
                : 'Si vous entendez vos équipes prononcer ces expressions lors d’un point d’avancement, voici exactement ce qu’elles signifient pour la bonne marche de la Cellule.'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {glossary.map((item) => (
              <div
                key={item.term}
                className="rounded-xl border border-slate-800/90 bg-[#0C121D] p-5 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
                    <BookOpenCheck className="w-3.5 h-3.5 shrink-0" />
                    <TechTerm mono>{item.term}</TechTerm>
                  </div>
                  <h3 className="font-display text-base font-bold text-slate-100">
                    {item.everydayName}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                    <TechText text={item.explanation} />
                  </p>
                </div>
                <div className="pt-2.5 border-t border-slate-800/80 text-xs font-medium text-emerald-400">
                  {isAr ? `الفائدة العملية: ${item.concreteBenefit}` : `Pour vous : ${item.concreteBenefit}`}
                </div>
              </div>
            ))}
          </div>

          {/* Before / With Platform Comparison Table */}
          <div className="rounded-xl border border-slate-800/90 bg-[#0C121D] overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-slate-100">
                {isAr
                  ? 'ما الذي يتغير عملياً داخل الخلية التقنية للرقمنة'
                  : 'Ce qui change concrètement pour la Cellule de Numérisation'}
              </h3>
              <span className="text-xs text-slate-400">
                {isAr ? 'مقارنة تنظيمية' : 'Comparaison organisationnelle'}
              </span>
            </div>
            <div className="divide-y divide-slate-800/80">
              {beforeAfter.map((row) => (
                <div
                  key={row.topic}
                  className="grid grid-cols-1 md:grid-cols-12 gap-3 px-5 py-4 text-xs sm:text-sm"
                >
                  <div className="md:col-span-3 font-semibold text-slate-100">{row.topic}</div>
                  <div className="md:col-span-4 text-amber-200/85">
                    <span className="font-semibold text-amber-400">
                      {isAr ? 'سابقاً: ' : 'Avant : '}
                    </span>
                    <TechText text={row.before} />
                  </div>
                  <div className="md:col-span-5 text-emerald-200">
                    <span className="font-semibold text-emerald-400">
                      {isAr ? 'مع المنصة: ' : 'Avec la plateforme : '}
                    </span>
                    <TechText text={row.after} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 5: FUTURE ROADMAP (4 CONFIRMED ADDITIONS) */}
        <section id="futures-additions" className="space-y-6 pt-4 border-t border-slate-800/80">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-7 space-y-2">
              <div className="text-xs font-medium text-cyan-400">
                {isAr
                  ? '04. الآفاق والتطويرات المستقبلية · ولاية الجزائر'
                  : "04. Perspectives & Futures Additions · Wilaya d'Alger"}
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-50">
                {isAr
                  ? 'التطويرات الأربع القادمة المخصصة لمسؤول الخلية'
                  : 'Les quatre prochaines évolutions prévues pour le responsable'}
              </h2>
              <p className="text-sm text-slate-400 leading-relaxed">
                {isAr
                  ? 'استكشف أدناه الوحدات المستقبلية المصممة لتعزيز سرعة الاستجابة، ضبط التكاليف، والقيادة عن بُعد.'
                  : 'Explorez ci-dessous les futurs modules imaginés pour renforcer encore votre réactivité, la maîtrise budgétaire et le pilotage en mobilité.'}
              </p>
            </div>
            <div className="lg:col-span-5 rounded-xl overflow-hidden border border-slate-800 bg-[#0C121D] relative min-h-[150px]">
              <PresentationImage
                src={futureMobileImg}
                alt={
                  isAr
                    ? 'آفاق القيادة الذكية عبر الهاتف لولاية الجزائر'
                    : "Horizon numérique mobile de la Wilaya d'Alger"
                }
                fallbackLabel="Wilaya d'Alger · Horizon Mobile"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#06090F]/95 via-[#06090F]/55 to-transparent p-3.5">
                <div className="text-xs font-medium text-cyan-300">
                  {isAr
                    ? 'الخطوات القادمة لدعم اتخاذ القرار'
                    : 'Prochaines étapes au service de la décision'}
                </div>
              </div>
            </div>
          </div>

          {/* 4 Interactive Future Addition Selector Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {futureAdditions.map((item, idx) => {
              const active = idx === activeFutureIdx;
              const Icon =
                item.id === 'sms-alerts'
                  ? BellRing
                  : item.id === 'ai-assistant'
                  ? Sparkles
                  : item.id === 'budget-dashboard'
                  ? Wallet
                  : Smartphone;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveFutureIdx(idx)}
                  className={`text-start rounded-xl border p-4 transition-colors cursor-pointer flex flex-col justify-between gap-2 ${
                    active
                      ? 'border-cyan-500 bg-cyan-950/30 text-slate-50'
                      : 'border-slate-800/90 bg-[#0C121D] hover:border-slate-700 text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs text-cyan-400">
                    <span className="font-mono font-semibold tabular-nums">{item.number}</span>
                    <span>{item.horizon}</span>
                  </div>
                  <div className="flex items-start gap-2">
                    <Icon className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div className="text-sm font-bold leading-snug">
                      <TechText text={item.title} />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Future Addition Detail + Interactive Mockup */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 rounded-xl border border-slate-800/90 bg-[#0C121D] p-5 sm:p-6">
            <div className="lg:col-span-6 space-y-4 flex flex-col justify-between">
              <div className="space-y-3">
                <div className="text-xs font-mono text-cyan-400">
                  {isAr
                    ? `التطوير ${activeFuture.number} · ${activeFuture.horizon}`
                    : `Évolution ${activeFuture.number} · ${activeFuture.horizon}`}
                </div>
                <h3 className="font-display text-xl font-bold text-slate-50">
                  <TechText text={activeFuture.title} />
                </h3>
                <p className="text-sm text-slate-300 leading-relaxed">
                  <TechText text={activeFuture.summary} />
                </p>
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3.5 text-xs sm:text-sm text-emerald-200 leading-relaxed">
                  <strong className="text-emerald-300">
                    {isAr ? 'الفائدة للإدارة: ' : 'Bénéfice pour vous : '}
                  </strong>
                  <TechText text={activeFuture.directorBenefit} />
                </div>
              </div>

              <ul className="space-y-2 pt-2 border-t border-slate-800/80">
                {activeFuture.sampleHighlights.map((hl) => (
                  <li key={hl} className="flex items-start gap-2 text-xs sm:text-sm text-slate-300">
                    <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <span>
                      <TechText text={hl} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Interactive Preview Mockup per Future Evolution */}
            <div className="lg:col-span-6 rounded-xl border border-slate-800 bg-[#06090F] p-5 flex flex-col justify-between gap-4">
              {activeFuture.id === 'sms-alerts' && (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                    <span className="text-xs font-semibold text-slate-200">
                      <TechText
                        text={
                          isAr
                            ? 'نموذج إشعار SMS للإدارة'
                            : 'Aperçu de notification SMS Direction'
                        }
                      />
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSmsScenario('auto-fixed')}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                          smsScenario === 'auto-fixed'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {isAr ? 'معالج تلقائياً' : 'Résolu automatiquement'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSmsScenario('needs-check')}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                          smsScenario === 'needs-check'
                            ? 'bg-amber-600 text-white'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {isAr ? 'يتطلب قراراً' : 'Action requise'}
                      </button>
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-700 bg-[#0C121D] p-4 space-y-2 max-w-md mx-auto w-full">
                    <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono">
                      <span>
                        {isAr ? 'ولاية الجزائر · تنبيهات الإدارة' : 'Wilaya Alger · Alertes Direction'}
                      </span>
                      <span>{isAr ? 'الآن' : 'Maintenant'}</span>
                    </div>
                    <div className="text-sm font-semibold text-slate-100">
                      {smsScenario === 'auto-fixed'
                        ? isAr
                          ? 'تجنّب توقف بوابة الحالة المدنية'
                          : 'Incident évité sur Portail État Civil'
                        : isAr
                        ? 'اقتراب امتلاء مساحة النسخ الاحتياطي (82 %)'
                        : 'Espace de sauvegarde bientôt plein (82 %)'}
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      <TechText
                        text={
                          smsScenario === 'auto-fixed'
                            ? isAr
                              ? 'تم رصد بطء غير معتاد بعد التحديث. فعّلت المنصة التراجع الآلي عبر Blue / Green خلال 4 ثوانٍ دون أي انقطاع للمواطنين.'
                              : 'Une lenteur anormale a été repérée après une mise à jour. La plateforme a remis l’ancienne version stable en 4 secondes. Aucun citoyen n’a été coupé.'
                            : isAr
                            ? 'بلغت سعة الأرشفة الشهرية 82 %. هل توافقون على توسيع المساحة تلقائياً عبر المنصة؟'
                            : 'La capacité d’archivage mensuelle approche du seuil prévu. Souhaitez-vous valider l’extension de stockage depuis la console ?'
                        }
                      />
                    </p>
                  </div>
                </>
              )}

              {activeFuture.id === 'ai-assistant' && (
                <>
                  <div className="text-xs font-semibold text-slate-200 border-b border-slate-800 pb-3">
                    {isAr
                      ? 'اطرح سؤالاً مباشراً على المساعد الذكي'
                      : 'Posez une question simple à votre futur assistant'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {aiFaqAnswers.map((q, i) => (
                      <button
                        key={q.question}
                        type="button"
                        onClick={() => setAiQuestionIdx(i)}
                        className={`text-start px-3 py-1.5 text-xs rounded-lg border cursor-pointer ${
                          aiQuestionIdx === i
                            ? 'border-cyan-500 bg-cyan-950/40 text-cyan-200'
                            : 'border-slate-800 bg-[#0C121D] text-slate-400'
                        }`}
                      >
                        {q.question}
                      </button>
                    ))}
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-[#0C121D] p-4 space-y-2">
                    <div className="text-xs font-semibold text-cyan-400">
                      {isAr ? 'إجابة تنفيذية مختصرة' : 'Réponse claire de l’assistant'}
                    </div>
                    <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                      <TechText text={aiFaqAnswers[aiQuestionIdx].answer} />
                    </p>
                  </div>
                </>
              )}

              {activeFuture.id === 'budget-dashboard' && (
                <>
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
                    <span className="text-xs font-semibold text-slate-200">
                      {isAr
                        ? 'محاكاة · المتابعة المالية للاستضافة'
                        : 'Simulation · Suivi financier de l’hébergement'}
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => setBudgetPeriod('monthly')}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                          budgetPeriod === 'monthly'
                            ? 'bg-cyan-600 text-white'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {isAr ? 'شهري' : 'Mensuel'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setBudgetPeriod('annual')}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                          budgetPeriod === 'annual'
                            ? 'bg-cyan-600 text-white'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {isAr ? 'سنوي' : 'Annuel'}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2.5 text-xs">
                    {(isAr
                      ? [
                          {
                            service: 'بوابات المواطن والحالة المدنية',
                            cost: budgetPeriod === 'monthly' ? '42 000 DA' : '504 000 DA',
                            saving: budgetPeriod === 'monthly' ? 'تحسين -28 %' : 'توفير -28 % سنوياً',
                          },
                          {
                            service: 'شباك الرخص والوثائق',
                            cost: budgetPeriod === 'monthly' ? '29 500 DA' : '354 000 DA',
                            saving: 'موارد مضبوطة',
                          },
                          {
                            service: 'النسخ الاحتياطي وخزينة الأسرار',
                            cost: budgetPeriod === 'monthly' ? '18 000 DA' : '216 000 DA',
                            saving: 'استضافة مشتركة سيادية',
                          },
                        ]
                      : [
                          {
                            service: 'Portails Citoyens & État Civil',
                            cost: budgetPeriod === 'monthly' ? '42 000 DA' : '504 000 DA',
                            saving: budgetPeriod === 'monthly' ? '-28 % optimisé' : '-28 % / an',
                          },
                          {
                            service: 'Guichet Permis & Documents',
                            cost: budgetPeriod === 'monthly' ? '29 500 DA' : '354 000 DA',
                            saving: 'Ressources ajustées',
                          },
                          {
                            service: 'Sauvegardes & Coffre Souverain',
                            cost: budgetPeriod === 'monthly' ? '18 000 DA' : '216 000 DA',
                            saving: 'Hébergement mutualisé',
                          },
                        ]
                    ).map((row) => (
                      <div
                        key={row.service}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#0C121D] px-3.5 py-2.5"
                      >
                        <div className="flex items-center gap-2 text-slate-200">
                          <Coins className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          <span>{row.service}</span>
                        </div>
                        <div dir="ltr" className="text-right font-mono tabular-nums">
                          <div className="font-semibold text-slate-100">{row.cost}</div>
                          <div className="text-[11px] text-emerald-400">{row.saving}</div>
                        </div>
                      </div>
                    ))}
                    <div className="flex items-center gap-2 text-xs text-emerald-400 pt-1">
                      <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {isAr
                          ? 'تجميع المنصات داخل البنية المحلية للولاية يلغي الاشتراكات المكررة.'
                          : 'Mutualisation sur l’infrastructure de la Wilaya : zéro doublon d’abonnement externe.'}
                      </span>
                    </div>
                  </div>
                </>
              )}

              {activeFuture.id === 'mobile-app' && (
                <>
                  <div className="text-xs font-semibold text-slate-200 border-b border-slate-800 pb-3">
                    {isAr
                      ? 'معاينة · التطبيق المحمول الخاص بالمسؤول'
                      : 'Aperçu · Compagnon Mobile du Responsable'}
                  </div>
                  <div className="max-w-xs mx-auto w-full rounded-2xl border border-slate-700 bg-[#0C121D] p-4 space-y-3">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>{isAr ? 'ولاية الجزائر' : "Wilaya d'Alger"}</span>
                      <span className="text-emerald-400 font-semibold">
                        {isAr ? 'الحالة العامة: ممتازة' : 'Santé globale : Optimale'}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-[#06090F] p-3 space-y-1">
                      <div className="text-xs font-semibold text-slate-100">
                        {isAr ? 'طلب نشر رقم 14' : 'Demande de mise en ligne #14'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        <TechText
                          text={
                            isAr
                              ? 'بوابة التعمير · فحوصات الأمان SecOps ناجحة 100 %'
                              : 'Portail Urbanisme · Contrôles de sécurité réussis à 100 %'
                          }
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMobileApproved((v) => !v)}
                      className={`w-full py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                        mobileApproved
                          ? 'bg-emerald-600 text-white'
                          : 'bg-cyan-600 hover:bg-cyan-500 text-white'
                      }`}
                    >
                      {mobileApproved
                        ? isAr
                          ? 'تم اعتماد النشر دون انقطاع ✓'
                          : 'Mise en ligne autorisée sans coupure ✓'
                        : isAr
                        ? 'الموافقة على النشر من الهاتف'
                        : 'Autoriser la publication depuis le mobile'}
                    </button>
                  </div>
                </>
              )}

              <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-400">
                <span>
                  {isAr ? 'هل ترغبون في اقتراح أولوية جديدة؟' : 'Vous souhaitez suggérer une priorité ?'}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onLaunchFeature({
                      tab: 'feedback',
                      launchLabel: isAr
                        ? 'فضاء الملاحظات والاقتراحات'
                        : 'Espace Retours & Suggestions',
                    })
                  }
                  className="inline-flex items-center gap-1.5 text-cyan-400 hover:underline font-medium cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>
                    {isAr ? 'إرسال ملاحظة داخل المنصة' : 'Donner votre avis dans la console'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="relative z-10 border-t border-slate-800/80 py-6 px-4 sm:px-6 mt-8">
        <div className="max-w-[1200px] mx-auto flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400">
          <span>
            {isAr ? 'المنصة الرسمية · ' : 'Plateforme Officielle · '}
            <strong className="text-slate-200">
              {isAr
                ? 'الخلية التقنية للرقمنة · ولاية الجزائر'
                : "Cellule Technique de Numérisation · Wilaya d'Alger"}
            </strong>
          </span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex items-center gap-1.5 text-slate-300 hover:text-cyan-400 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>
                {copiedLink ? (
                  isAr ? (
                    'تم نسخ الرابط'
                  ) : (
                    'Lien copié'
                  )
                ) : (
                  <TechText text={isAr ? 'مشاركة /presentation' : 'Partager /presentation'} />
                )}
              </span>
            </button>
            <button
              type="button"
              onClick={onOpenConsole}
              className="inline-flex items-center gap-1.5 text-cyan-400 hover:underline font-semibold cursor-pointer"
            >
              <span>
                {isAuthenticated
                  ? isAr
                    ? 'العودة إلى لوحة التحكم'
                    : 'Retour à la console'
                  : isAr
                  ? 'دخول المشرف'
                  : 'Connexion opérateur'}
              </span>
              <DirectionalArrow className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
