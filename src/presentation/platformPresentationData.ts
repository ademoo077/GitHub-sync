import type { AppLanguage } from '../i18n/language';

export type ConsoleTabTarget =
  | 'platforms'
  | 'deploy'
  | 'sync'
  | 'docker'
  | 'team'
  | 'logs'
  | 'feedback';

export interface PresentationLaunchTarget {
  tab: ConsoleTabTarget;
  platformsSubView?: 'probes' | 'infra' | 'sla';
  deploySubView?: 'catalog' | 'secops' | 'cicd' | 'bluegreen' | 'vault' | 'nodes' | 'guide';
  dockerSubView?: 'containers' | 'observability' | 'db' | 'backups';
  syncSubView?: 'operations' | 'files' | 'ideas';
  secOpsOnly?: boolean;
  launchLabel: string;
}

export interface ArchitectureFlowStep {
  id: string;
  number: string;
  shortTitle: string;
  title: string;
  owner: string;
  summary: string;
  plainExplanation: string;
  directorOutcome: string;
  target: PresentationLaunchTarget;
}

export interface ExistingCapabilityCard {
  id: 'bluegreen' | 'supervision' | 'vault' | 'catalog' | 'sync' | 'backups';
  number: string;
  title: string;
  subtitle: string;
  plainSummary: string;
  simpleAnalogy: string;
  keyBenefit: string;
  actionButtonLabel: string;
  target: PresentationLaunchTarget;
}

export interface SimpleGlossaryEntry {
  term: string;
  everydayName: string;
  explanation: string;
  concreteBenefit: string;
}

export interface FutureAdditionRoadmapItem {
  id: 'sms-alerts' | 'ai-assistant' | 'budget-dashboard' | 'mobile-app';
  number: string;
  horizon: string;
  title: string;
  summary: string;
  directorBenefit: string;
  sampleHighlights: ReadonlyArray<string>;
}

const FR_ARCHITECTURE_FLOW_STEPS: ReadonlyArray<ArchitectureFlowStep> = [
  {
    id: 'prepare',
    number: '01',
    shortTitle: 'Création',
    title: 'Création & Modèles Prêts à l’Emploi',
    owner: 'Équipes de Réalisation',
    summary:
      'Pour lancer un nouveau portail administratif, l’équipe choisit un modèle déjà préparé et vérifié au lieu de tout reconstruire à zéro.',
    plainExplanation:
      'En termes simples : c’est comme utiliser un dossier administratif pré-rempli et conforme aux normes de la Wilaya plutôt qu’une feuille blanche.',
    directorOutcome: 'Un nouveau projet démarre en quelques minutes avec des règles uniformes.',
    target: {
      tab: 'deploy',
      deploySubView: 'catalog',
      launchLabel: 'Catalogue Déploiement 1-Clic',
    },
  },
  {
    id: 'verify',
    number: '02',
    shortTitle: 'Contrôle',
    title: 'Vérification Automatique & Feu Vert Sécurité',
    owner: 'Responsable Validation & Sécurité',
    summary:
      'Avant toute mise à disposition au public, la plateforme inspecte automatiquement le projet pour bloquer les erreurs ou fuites de mots de passe.',
    plainExplanation:
      'En termes simples : c’est un contrôle technique obligatoire avant l’ouverture d’un bâtiment au public, réalisé automatiquement avant validation du responsable.',
    directorOutcome: 'Aucun service risqué ou incomplet ne peut être publié par accident.',
    target: {
      tab: 'deploy',
      deploySubView: 'secops',
      launchLabel: 'Pipeline & Validation SecOps',
    },
  },
  {
    id: 'publish',
    number: '03',
    shortTitle: 'Mise en ligne',
    title: 'Publication Progressive Sans Coupure',
    owner: 'Diffusion Maîtrisée',
    summary:
      'La nouvelle version est préparée en parallèle, testée en silence, puis prend la place de l’ancienne instantanément sans couper l’accès aux citoyens.',
    plainExplanation:
      'En termes simples : on construit le nouveau guichet juste à côté de l’ancien, puis on oriente les usagers vers le nouveau dès qu’il est prêt — zéro file d’attente.',
    directorOutcome: 'Zéro interruption visible et retour immédiat à l’ancienne version au moindre souci.',
    target: {
      tab: 'deploy',
      deploySubView: 'bluegreen',
      launchLabel: 'Bascule Sans Coupure (Blue / Green)',
    },
  },
  {
    id: 'protect',
    number: '04',
    shortTitle: 'Veille 24/7',
    title: 'Surveillance Continue, Sauvegardes & Rapports',
    owner: 'Supervision Direction',
    summary:
      'Des capteurs vérifient en permanence que chaque site répond vite, les données sont copiées automatiquement et des bilans officiels restent prêts.',
    plainExplanation:
      'En termes simples : un veilleur automatique vérifie les portes jour et nuit, archive les registres en lieu sûr et prépare votre bilan du mois en un clic.',
    directorOutcome: 'Visibilité totale pour le responsable et tranquillité d’esprit face aux incidents.',
    target: {
      tab: 'platforms',
      platformsSubView: 'sla',
      secOpsOnly: true,
      launchLabel: 'Sondes SLA & Rapports PDF',
    },
  },
];

const AR_ARCHITECTURE_FLOW_STEPS: ReadonlyArray<ArchitectureFlowStep> = [
  {
    id: 'prepare',
    number: '01',
    shortTitle: 'التأسيس',
    title: 'تجهيز المشاريع عبر قوالب معتمدة مسبقاً',
    owner: 'فرق الإنجاز والتطوير',
    summary:
      'لإطلاق بوابة خدماتية جديدة، يختار الفريق قالباً جاهزاً ومضبوطاً وفق معايير الولاية بدلاً من إعادة البناء من الصفر.',
    plainExplanation:
      'ببساطة: الأمر يشبه اعتماد استمارة رسمية جاهزة ومطابقة للمعايير بدلاً من تحرير كل وثيقة من البداية.',
    directorOutcome: 'انطلاق أي مشروع جديد خلال دقائق وبمعايير موحّدة.',
    target: {
      tab: 'deploy',
      deploySubView: 'catalog',
      launchLabel: 'كتالوج النشر الفوري 1-Clic',
    },
  },
  {
    id: 'verify',
    number: '02',
    shortTitle: 'التدقيق',
    title: 'الفحص الآلي والموافقة الأمنية قبل النشر',
    owner: 'مسؤول الاعتماد والأمن (SecOps)',
    summary:
      'قبل إتاحة أي خدمة للجمهور، تفحص المنصة المشروع تلقائياً لمنع الأخطاء أو تسرب كلمات المرور والمفاتيح الحساسة.',
    plainExplanation:
      'ببساطة: بمثابة معاينة تقنية إلزامية قبل فتح أي مرفق عمومي، تُنجز آلياً قبل مصادقة المسؤول.',
    directorOutcome: 'استحالة نشر أي خدمة غير مكتملة أو معرّضة للمخاطر عن طريق الخطأ.',
    target: {
      tab: 'deploy',
      deploySubView: 'secops',
      launchLabel: 'مسار التدقيق والمصادقة SecOps',
    },
  },
  {
    id: 'publish',
    number: '03',
    shortTitle: 'النشر الآمن',
    title: 'التحديث التدريجي دون أي انقطاع (Blue / Green)',
    owner: 'نشر مضبوط وآمن',
    summary:
      'تُجهّز النسخة الجديدة في بيئة موازية وتُختبر بصمت، ثم تحل محل النسخة القديمة فوراً دون انقطاع الخدمة عن المواطنين.',
    plainExplanation:
      'ببساطة: نبني شباكاً جديداً بجانب الشباك القديم، وحين يصبح جاهزاً نحوّل إليه المرتفقين في جزء من الثانية دون إغلاق المصلحة.',
    directorOutcome: 'استمرارية تامة للخدمة مع إمكانية التراجع الفوري للنسخة السابقة عند أي طارئ.',
    target: {
      tab: 'deploy',
      deploySubView: 'bluegreen',
      launchLabel: 'التبديل دون انقطاع Blue / Green',
    },
  },
  {
    id: 'protect',
    number: '04',
    shortTitle: 'المراقبة 24/7',
    title: 'المتابعة المستمرة، النسخ الاحتياطي والتقارير الرسمية',
    owner: 'إشراف الإدارة',
    summary:
      'تراقب مجسات الفحص (SLA) سرعة استجابة كل بوابة على مدار الساعة، مع حفظ نسخ احتياطية آلية وتجهيز تقارير PDF رسمية.',
    plainExplanation:
      'ببساطة: حارس رقمي يتفقد البوابات ليلاً ونهاراً، يحفظ السجلات في مكان آمن، ويُعدّ لك تقرير الجاهزية بضغطة زر.',
    directorOutcome: 'رؤية شاملة للمسؤول وطمأنينة كاملة تجاه استمرارية المرفق الرقمي.',
    target: {
      tab: 'platforms',
      platformsSubView: 'sla',
      secOpsOnly: true,
      launchLabel: 'مراقبة SLA وتقارير PDF',
    },
  },
];

const FR_EXISTING_CAPABILITIES: ReadonlyArray<ExistingCapabilityCard> = [
  {
    id: 'bluegreen',
    number: '01',
    title: 'Mises à jour sans aucune coupure',
    subtitle: 'Remplacement fluide des versions en ligne',
    plainSummary:
      'Mettez à jour un portail public en pleine journée sans jamais afficher de page d’erreur aux citoyens ni interrompre les agents.',
    simpleAnalogy:
      'En clair : la plateforme prépare une copie neuve à part, vérifie qu’elle fonctionne parfaitement, puis transfère les visiteurs en une fraction de seconde.',
    keyBenefit: '0 seconde d’interruption · Retour arrière en 1 clic',
    actionButtonLabel: 'Lancer Blue / Green',
    target: {
      tab: 'deploy',
      deploySubView: 'bluegreen',
      launchLabel: 'Bascule Blue / Green',
    },
  },
  {
    id: 'supervision',
    number: '02',
    title: 'Supervision 24h/24 & Rapports Officiels',
    subtitle: 'Contrôle de santé des portails et bilans de direction',
    plainSummary:
      'Vérifiez d’un coup d’œil si tous les sites de la Wilaya sont rapides, accessibles et bien protégés, puis téléchargez le rapport officiel en PDF.',
    simpleAnalogy:
      'En clair : des sondes (comme des thermomètres numériques) testent chaque portail toutes les minutes et produisent un bilan propre pour vos réunions.',
    keyBenefit: 'Alerte immédiate · Export PDF officiel Wilaya d’Alger',
    actionButtonLabel: 'Ouvrir Supervision & Rapports',
    target: {
      tab: 'platforms',
      platformsSubView: 'sla',
      secOpsOnly: true,
      launchLabel: 'Supervision & Rapports SLA',
    },
  },
  {
    id: 'vault',
    number: '03',
    title: 'Coffre-fort des accès & Anti-fuite',
    subtitle: 'Protection automatique des mots de passe et clés sensibles',
    plainSummary:
      'Empêche qu’un mot de passe ou une clé d’accès confidentielle ne soit laissé visible dans les fichiers d’un projet.',
    simpleAnalogy:
      'En clair : tous les codes confidentiels sont rangés dans un coffre-fort chiffré centralisé, et un détecteur bloque toute publication si une clé traîne en clair.',
    keyBenefit: 'Données chiffrées · Détection automatique avant envoi',
    actionButtonLabel: 'Ouvrir le Coffre Sécurisé',
    target: {
      tab: 'deploy',
      deploySubView: 'vault',
      launchLabel: 'Coffre .env & Anti-Fuite',
    },
  },
  {
    id: 'catalog',
    number: '04',
    title: 'Lancement rapide de nouveaux projets',
    subtitle: 'Catalogue de modèles prêts et conformes',
    plainSummary:
      'Créez un nouvel espace applicatif complet (site public, service interne ou base de données) à partir de modèles standards éprouvés.',
    simpleAnalogy:
      'En clair : au lieu de configurer chaque outil à la main pendant plusieurs jours, un assistant prépare automatiquement l’espace, la sécurité et l’adresse web.',
    keyBenefit: 'Déploiement en quelques minutes · Normes unifiées',
    actionButtonLabel: 'Ouvrir le Catalogue 1-Clic',
    target: {
      tab: 'deploy',
      deploySubView: 'catalog',
      launchLabel: 'Déploiement 1-Clic',
    },
  },
  {
    id: 'sync',
    number: '05',
    title: 'Synchronisation & Mémoire des travaux',
    subtitle: 'Alignement sûr entre les équipes et le serveur',
    plainSummary:
      'Chaque modification des développeurs est enregistrée avec son auteur, la date et une copie de sécurité permettant de revenir en arrière.',
    simpleAnalogy:
      'En clair : c’est un registre infalsifiable avec bouton « Annuler l’erreur » qui remet l’ensemble du service à l’état exact d’hier en cas de problème.',
    keyBenefit: 'Historique complet · Restauration immédiate',
    actionButtonLabel: 'Ouvrir Git Sync',
    target: {
      tab: 'sync',
      syncSubView: 'operations',
      launchLabel: 'Synchronisation & Historique',
    },
  },
  {
    id: 'backups',
    number: '06',
    title: 'Sauvegardes automatiques & Espaces isolés',
    subtitle: 'Protection des bases de données et compartimentage',
    plainSummary:
      'Les données des applications sont sauvegardées régulièrement et chaque projet fonctionne dans son propre espace isolé.',
    simpleAnalogy:
      'En clair : comme des compartiments étanches sur un navire — si un service rencontre un incident, les autres portails de la Wilaya continuent de tourner normalement.',
    keyBenefit: 'Copies planifiées · Restauration guidée en 1 clic',
    actionButtonLabel: 'Ouvrir les Sauvegardes',
    target: {
      tab: 'docker',
      dockerSubView: 'backups',
      launchLabel: 'Sauvegardes & Bases de données',
    },
  },
];

const AR_EXISTING_CAPABILITIES: ReadonlyArray<ExistingCapabilityCard> = [
  {
    id: 'bluegreen',
    number: '01',
    title: 'تحديثات فورية دون أي انقطاع (Blue / Green)',
    subtitle: 'انتقال سلس بين النسخة الحالية والنسخة الجديدة',
    plainSummary:
      'تحديث أي بوابة عمومية خلال ساعات العمل دون إظهار أي صفحة عطل للمواطنين أو توقيف عمل الموظفين.',
    simpleAnalogy:
      'ببساطة: تجهّز المنصة نسخة محدثة في فضاء معزول، تتحقق من سلامتها، ثم تنقل الزوار إليها في لمح البصر.',
    keyBenefit: '0 ثانية توقف · تراجع آمن بضغطة زر',
    actionButtonLabel: 'تشغيل نظام Blue / Green',
    target: {
      tab: 'deploy',
      deploySubView: 'bluegreen',
      launchLabel: 'نظام Blue / Green',
    },
  },
  {
    id: 'supervision',
    number: '02',
    title: 'المراقبة على مدار الساعة والتقارير الرسمية (SLA)',
    subtitle: 'متابعة جاهزية البوابات وإصدار تقارير PDF للإدارة',
    plainSummary:
      'الاطلاع الفوري على سرعة وأمن كافة مواقع الولاية، مع استخراج تقرير رسمي بصيغة PDF جاهز للاجتماعات.',
    simpleAnalogy:
      'ببساطة: مجسات فحص ذكية تختبر كل موقع كل دقيقة وتُعدّ لك حصيلة موثقة ومقروءة دون تعقيد.',
    keyBenefit: 'تنبيه فوري · تصدير تقرير PDF رسمي لولاية الجزائر',
    actionButtonLabel: 'فتح مركز المراقبة والتقارير',
    target: {
      tab: 'platforms',
      platformsSubView: 'sla',
      secOpsOnly: true,
      launchLabel: 'المراقبة وتقارير SLA',
    },
  },
  {
    id: 'vault',
    number: '03',
    title: 'الخزينة المشفّرة ومنع تسرب الأسرار (.env Vault)',
    subtitle: 'حماية تلقائية لكلمات المرور ومفاتيح الربط الحساسة',
    plainSummary:
      'تمنع بقاء أي كلمة مرور أو مفتاح دخول سري مكشوفاً داخل ملفات العمل الخاصة بالمشاريع.',
    simpleAnalogy:
      'ببساطة: تُحفظ جميع الرموز السرية داخل خزينة مشفّرة، ويقوم كاشف آلي بمنع أي نشر إذا تبيّن وجود سر غير محمي.',
    keyBenefit: 'تشفير كامل للبيانات · فحص وقائي قبل الإرسال',
    actionButtonLabel: 'فتح الخزينة الآمنة .env',
    target: {
      tab: 'deploy',
      deploySubView: 'vault',
      launchLabel: 'خزينة الأسرار .env',
    },
  },
  {
    id: 'catalog',
    number: '04',
    title: 'إطلاق مشاريع جديدة بسرعة فائقة (Deploy 1-Clic)',
    subtitle: 'قوالب جاهزة ومطابقة للمعايير الأمنية',
    plainSummary:
      'إنشاء فضاء متكامل لخدمة عمومية أو أداة داخلية أو قاعدة بيانات انطلاقاً من نماذج مضبوطة مسبقاً.',
    simpleAnalogy:
      'ببساطة: بدلاً من تهيئة الخوادم يدوياً لعدة أيام، يتكفل المساعد الآلي بإعداد المساحة والحماية والرابط الإلكتروني.',
    keyBenefit: 'نشر خلال دقائق · معايير موحّدة لكل الفرق',
    actionButtonLabel: 'فتح كتالوج النشر الفوري',
    target: {
      tab: 'deploy',
      deploySubView: 'catalog',
      launchLabel: 'النشر الفوري 1-Clic',
    },
  },
  {
    id: 'sync',
    number: '05',
    title: 'مزامنة الأعمال وسجل التعديلات (Git Sync)',
    subtitle: 'تطابق آمن ومؤرّخ بين حواسيب الفرق والخادم المركزي',
    plainSummary:
      'كل تعديل ينجزه الفريق يُحفظ باسم صاحبه وتاريخه مع نقطة أمان تتيح استرجاع الحالة السابقة.',
    simpleAnalogy:
      'ببساطة: سجل رقمي موثق مزوّد بزر «التراجع عن الخطأ» يعيد الخدمة فوراً إلى وضعها المستقر بالأمس.',
    keyBenefit: 'سجل مؤرّخ بالكامل · استرجاع فوري عند الحاجة',
    actionButtonLabel: 'فتح فضاء Git Sync',
    target: {
      tab: 'sync',
      syncSubView: 'operations',
      launchLabel: 'مزامنة Git Sync',
    },
  },
  {
    id: 'backups',
    number: '06',
    title: 'النسخ الاحتياطي الآلي وعزل الخدمات (Docker)',
    subtitle: 'حماية قواعد البيانات وفصل كل تطبيق في مساحة مستقلة',
    plainSummary:
      'تُحفظ قواعد البيانات آلياً وفق جدول منتظم، ويعمل كل مشروع داخل حاوية Docker مستقلة تماماً.',
    simpleAnalogy:
      'ببساطة: مثل حجرات محكمة الإغلاق داخل سفينة؛ إذا تعطل تطبيق واحد، تستمر بقية بوابات الولاية في العمل دون أي تأثر.',
    keyBenefit: 'نسخ احتياطية مجدولة · استعادة موثوقة بضغطة زر',
    actionButtonLabel: 'فتح النسخ الاحتياطي و Docker',
    target: {
      tab: 'docker',
      dockerSubView: 'backups',
      launchLabel: 'النسخ الاحتياطي و Docker',
    },
  },
];

const FR_SIMPLE_GLOSSARY: ReadonlyArray<SimpleGlossaryEntry> = [
  {
    term: 'Conteneur isolé (Docker)',
    everydayName: 'Un compartiment étanche dédié à chaque service',
    explanation:
      'Au lieu de mélanger tous les logiciels sur une même machine, chaque portail dispose de sa propre boîte fermée avec exactement ce dont il a besoin.',
    concreteBenefit:
      'Un souci sur un projet ne bloque jamais les autres services de la Wilaya.',
  },
  {
    term: 'Bascule Blue / Green',
    everydayName: 'Changement de version sans fermeture au public',
    explanation:
      'Deux espaces fonctionnent en alternance : pendant que le public utilise l’espace actif, la mise à jour est préparée et testée sur l’espace de réserve.',
    concreteBenefit:
      'Les citoyens ne voient jamais de message « site en maintenance ».',
  },
  {
    term: 'Coffre-fort chiffré (.env)',
    everydayName: 'Armoire forte numérique pour les accès confidentiels',
    explanation:
      'Les mots de passe des bases de données et clés de connexion sont stockés séparément et brouillés mathématiquement pour être illisibles en dehors du serveur.',
    concreteBenefit:
      'Réduit fortement le risque de fuite d’informations sensibles.',
  },
  {
    term: 'Sonde de disponibilité (SLA)',
    everydayName: 'Contrôleur automatique de bonne santé 24h/24',
    explanation:
      'Un test automatique vérifie régulièrement que chaque page s’ouvre vite, sans erreur, et mesure le temps exact de réponse.',
    concreteBenefit:
      'Vous êtes informé par des faits chiffrés avant même qu’un usager n’appelle.',
  },
  {
    term: 'Pare-feu & Certificat SSL',
    everydayName: 'Portier filtrant et cadenas de confiance officiel',
    explanation:
      'Le cadenas garantit aux citoyens que les échanges sont confidentiels et authentiques ; le portier bloque automatiquement les tentatives d’accès non autorisées.',
    concreteBenefit:
      'Inspire confiance aux usagers et protège les portails publics.',
  },
  {
    term: 'Synchronisation & Retour arrière',
    everydayName: 'Historique daté avec bouton marche arrière',
    explanation:
      'Chaque évolution validée crée un point de repère horodaté conservé sur le serveur.',
    concreteBenefit:
      'Permet de revenir instantanément à la version stable précédente en cas d’imprévu.',
  },
];

const AR_SIMPLE_GLOSSARY: ReadonlyArray<SimpleGlossaryEntry> = [
  {
    term: 'Docker Container',
    everydayName: 'غرفة مستقلة ومعزولة لكل منصة رقمية',
    explanation:
      'بدلاً من تداخل جميع البرامج في بيئة واحدة، يعمل كل موقع داخل صندوق معزول يضم احتياجاته فقط.',
    concreteBenefit:
      'أي خلل يمس منصة واحدة لا يؤثر نهائياً على بقية خدمات الولاية.',
  },
  {
    term: 'Blue / Green Deployment',
    everydayName: 'تحديث المواقع دون إغلاقها أمام المواطنين',
    explanation:
      'يشتغل فضاءان بالتناوب: أثناء تصفح المواطنين للنسخة النشطة، تُحضّر النسخة الجديدة وتُختبر في الفضاء الموازي.',
    concreteBenefit:
      'لا يرى المواطن أبداً رسالة «الموقع قيد الصيانة».',
  },
  {
    term: 'Coffre-fort .env',
    everydayName: 'خزينة رقمية مشفّرة لحفظ كلمات المرور الحساسة',
    explanation:
      'تُعزل مفاتيح قواعد البيانات وبيانات الربط وتُشفّر رياضياً بحيث تبقى غير مقروءة خارج الخادم الآمن.',
    concreteBenefit:
      'تمنع تسرب المعطيات السرية حتى عند تداول ملفات المشروع.',
  },
  {
    term: 'Sonde SLA',
    everydayName: 'مراقب آلي للجاهزية على مدار 24/7',
    explanation:
      'اختبار دوري يفحص كل بوابة آلياً للتأكد من سرعة الاستجابة وخلوّها من الأخطاء مع حساب النسبة بدقة.',
    concreteBenefit:
      'يصل المسؤول إلى المعلومة الدقيقة بالأرقام قبل تلقي أي شكوى.',
  },
  {
    term: 'Firewall & SSL / TLS',
    everydayName: 'حاجز أمني وقفل تشفير موثوق للموقع',
    explanation:
      'يؤكد قفل SSL للمرتفق أن الموقع رسمي ومشفر، بينما يصد جدار الحماية (Firewall) أي محاولات اختراق مشبوهة.',
    concreteBenefit:
      'يعزز ثقة المواطن ويحمي البوابات الإدارية.',
  },
  {
    term: 'Git Sync & Rollback',
    everydayName: 'ذاكرة تاريخية مؤرّخة مع زر التراجع الفوري',
    explanation:
      'كل تحديث مُعتمد يُسجّل بنقطة مرجعية محفوظة بدقة على الخادم المركزي.',
    concreteBenefit:
      'إمكانية العودة في ثوانٍ إلى آخر نسخة سليمة عند حدوث أي طارئ.',
  },
];

const FR_BEFORE_AFTER = [
  {
    topic: 'Lancement d’un nouveau portail',
    before: 'Plusieurs jours d’installation manuelle avec réglages différents selon chaque équipe.',
    after: 'Quelques minutes grâce aux modèles approuvés intégrant déjà les règles de sécurité.',
  },
  {
    topic: 'Mise à jour en service',
    before: 'Coupure temporaire du site et stress en cas de problème après publication.',
    after: 'Bascule invisible pour l’usager et retour arrière immédiat en un clic.',
  },
  {
    topic: 'Contrôle & Visibilité direction',
    before: 'Informations dispersées ; difficile de savoir quels sites sont protégés et sauvegardés.',
    after: 'Tableau de bord central, journal complet des actions et rapports PDF officiels.',
  },
];

const AR_BEFORE_AFTER = [
  {
    topic: 'إطلاق بوابة رقمية جديدة',
    before: 'عدة أيام من الإعداد اليدوي مع اختلاف الإعدادات من فريق إلى آخر.',
    after: 'دقائق معدودة عبر قوالب موحّدة مدمجة بها قواعد الحماية مسبقاً.',
  },
  {
    topic: 'تحديث الخدمة أثناء التشغيل',
    before: 'توقف مؤقت للموقع ومخاطر تعطل بعد النشر.',
    after: 'انتقال خفي عبر Blue / Green دون انقطاع مع تراجع فوري بضغطة زر.',
  },
  {
    topic: 'الرقابة ورؤية الإدارة',
    before: 'معطيات متفرقة وصعوبة معرفة أي المنصات محمية أو محفوظة احتياطياً.',
    after: 'لوحة قيادة موحّدة، سجل تدقيق كامل، وتقارير PDF رسمية جاهزة.',
  },
];

const FR_FUTURE_ADDITIONS: ReadonlyArray<FutureAdditionRoadmapItem> = [
  {
    id: 'sms-alerts',
    number: '01',
    horizon: 'Priorité Court Terme',
    title: 'Alertes Automatiques par SMS ou Messagerie Direction',
    summary:
      'En cas de ralentissement inhabituel, d’expiration prochaine d’un certificat ou d’anomalie critique, le responsable reçoit immédiatement un message clair sur son téléphone.',
    directorBenefit:
      'Plus besoin d’ouvrir l’ordinateur pour savoir qu’un service demande une attention — les messages indiquent déjà si la plateforme a corrigé le souci toute seule.',
    sampleHighlights: [
      'Alerte claire en français ou en arabe sans code technique',
      'Confirmation immédiate lorsque le retour automatique à la version stable a réussi',
      'Résumé hebdomadaire envoyé chaque jeudi matin à la direction',
    ],
  },
  {
    id: 'ai-assistant',
    number: '02',
    horizon: 'Prochaine Phase',
    title: 'Assistant Intelligent de Suivi & Détection d’Anomalies',
    summary:
      'Un assistant intégré analyse en continu l’activité des portails, repère les signes avant-coureurs de saturation et répond aux questions simples du responsable.',
    directorBenefit:
      'Anticiper les pannes avant qu’elles ne touchent les citoyens et obtenir des synthèses compréhensibles en quelques secondes.',
    sampleHighlights: [
      'Détection précoce des pics d’affluence ou espaces disque presque pleins',
      'Synthèse directe : « Tout est normal sur 100 % des portails »',
      'Recommandations simples d’action priorisées par impact sur les usagers',
    ],
  },
  {
    id: 'budget-dashboard',
    number: '03',
    horizon: 'Planification Ressources',
    title: 'Tableau de Bord Budgétaire & Coûts d’Hébergement',
    summary:
      'Suivi mensuel clair de la consommation matérielle de chaque projet et estimation financière des économies réalisées grâce au regroupement souverain.',
    directorBenefit:
      'Piloter le budget numérique de la Cellule avec des chiffres lisibles pour les arbitrages financiers et les nouveaux projets communaux.',
    sampleHighlights: [
      'Coût estimé par direction et par portail public',
      'Repérage des ressources inutilisées pour optimiser les dépenses',
      'Export annuel prêt pour les dossiers budgétaires de la Wilaya',
    ],
  },
  {
    id: 'mobile-app',
    number: '04',
    horizon: 'Mobilité Direction',
    title: 'Application Mobile Dédiée au Responsable de la Cellule',
    summary:
      'Compagnon mobile sécurisé permettant de consulter la santé des plateformes en déplacement, de lire les rapports et d’approuver une mise en ligne en un geste.',
    directorBenefit:
      'Ne jamais bloquer une équipe lors d’un déplacement officiel : l’accord de validation s’effectue en toute sécurité depuis le smartphone.',
    sampleHighlights: [
      'Validation biométrique des mises en production sensibles',
      'Vue météo instantanée : Vert (tout va bien), Orange (attention), Rouge (action)',
      'Consultation directe des bilans de disponibilité hors bureau',
    ],
  },
];

const AR_FUTURE_ADDITIONS: ReadonlyArray<FutureAdditionRoadmapItem> = [
  {
    id: 'sms-alerts',
    number: '01',
    horizon: 'أولوية قصيرة المدى',
    title: 'تنبيهات فورية عبر SMS أو مراسلات الإدارة',
    summary:
      'عند حدوث بطء غير معتاد، اقتراب انتهاء شهادة SSL، أو خلل حرج، يتلقى المسؤول فوراً رسالة واضحة على هاتفه.',
    directorBenefit:
      'لا حاجة لفتح الحاسوب لمتابعة الطوارئ؛ فالرسالة توضح الحالة وما إذا كانت المنصة قد عالجت الخلل تلقائياً.',
    sampleHighlights: [
      'إشعار واضح بلغة إدارية سليمة خالية من التعقيد البرمجي',
      'تأكيد فوري عند نجاح التراجع الآلي إلى النسخة المستقرة',
      'ملخص أسبوعي يُرسل آلياً صباح كل خميس إلى الإدارة',
    ],
  },
  {
    id: 'ai-assistant',
    number: '02',
    horizon: 'المرحلة المقبلة',
    title: 'مساعد ذكي للمتابعة واستباق الأعطال',
    summary:
      'محلل ذكي يراقب نشاط البوابات باستمرار، يرصد مؤشرات الامتلاء قبل وقوعها، ويجيب عن استفسارات المسؤول بلغة واضحة.',
    directorBenefit:
      'استباق الأعطال قبل وصول أثرها للمواطنين والحصول على خلاصة تنفيذية خلال ثوانٍ.',
    sampleHighlights: [
      'تنبيه مبكر حول ذروة الضغط أو امتلاء مساحات التخزين',
      'ملخص فوري: «جميع المنصات تعمل بكفاءة 100 %»',
      'توصيات عملية مرتّبة حسب الأولوية وتأثيرها على الخدمة العمومية',
    ],
  },
  {
    id: 'budget-dashboard',
    number: '03',
    horizon: 'تخطيط الموارد',
    title: 'لوحة متابعة الميزانية وتكاليف الاستضافة',
    summary:
      'متابعة شهرية شفافة لاستهلاك الموارد لكل مشروع، مع تقدير مالي للوفورات المحققة بفضل التجميع السيادي للمنصات.',
    directorBenefit:
      'ضبط الميزانية الرقمية للخلية بأرقام واضحة تساعد على اتخاذ القرار المالي وتوسيع مشاريع البلديات.',
    sampleHighlights: [
      'تقدير التكلفة الشهرية والسنوية حسب كل مديرية أو بوابة',
      'رصد الموارد غير المستغلة لترشيد النفقات',
      'ملفات سنوية جاهزة لإدراجها ضمن تقارير الميزانية للولاية',
    ],
  },
  {
    id: 'mobile-app',
    number: '04',
    horizon: 'القيادة عن بُعد',
    title: 'تطبيق هاتف مخصص لمسؤول الخلية التقنية',
    summary:
      'تطبيق محمول آمن يمكّن المسؤول أثناء تنقلاته من متابعة صحة المنصات، قراءة التقارير، والمصادقة على التحديثات بلمسة واحدة.',
    directorBenefit:
      'عدم تعطيل وتيرة عمل الفرق أثناء المهام الميدانية؛ حيث تتم الموافقات الأمنية مباشرة من الهاتف.',
    sampleHighlights: [
      'مصادقة آمنة بالبصمة قبل إطلاق التحديثات الكبرى',
      'مؤشر حالة فوري بالألوان: أخضر (مستقر)، برتقالي (للمتابعة)، أحمر (تدخل)',
      'اطلاع مباشر على تقارير الجاهزية خارج المكتب',
    ],
  },
];

export function getPresentationBundle(lang: AppLanguage) {
  return {
    architectureSteps:
      lang === 'ar' ? AR_ARCHITECTURE_FLOW_STEPS : FR_ARCHITECTURE_FLOW_STEPS,
    capabilities: lang === 'ar' ? AR_EXISTING_CAPABILITIES : FR_EXISTING_CAPABILITIES,
    glossary: lang === 'ar' ? AR_SIMPLE_GLOSSARY : FR_SIMPLE_GLOSSARY,
    beforeAfter: lang === 'ar' ? AR_BEFORE_AFTER : FR_BEFORE_AFTER,
    futureAdditions: lang === 'ar' ? AR_FUTURE_ADDITIONS : FR_FUTURE_ADDITIONS,
  };
}

// Keep French default exports for compatibility
export const ARCHITECTURE_FLOW_STEPS = FR_ARCHITECTURE_FLOW_STEPS;
export const EXISTING_CAPABILITIES = FR_EXISTING_CAPABILITIES;
export const SIMPLE_GLOSSARY = FR_SIMPLE_GLOSSARY;
export const BEFORE_AFTER_COMPARISON = FR_BEFORE_AFTER;
export const FUTURE_ADDITIONS = FR_FUTURE_ADDITIONS;
