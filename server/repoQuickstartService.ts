import type { RepoStatusDetail } from './gitService.ts';
import { getTemplateById, OFFICIAL_STACK_IDS, STACK_TEMPLATES } from './templates/stackTemplates.ts';

export type RepoCreationStepKey =
  | 'validate'
  | 'github_repo'
  | 'scaffold'
  | 'branches'
  | 'push_and_protect'
  | 'done';

export type RepoCreationStepStatus = 'running' | 'completed' | 'warning' | 'failed';

export interface RepoCreationProgressEvent {
  step: RepoCreationStepKey;
  status: RepoCreationStepStatus;
  label: string;
  detail?: string;
  repo?: RepoStatusDetail;
  quickstart?: RepoQuickstart;
  error?: string;
}

export interface RepoQuickstart {
  cloneUrl: string;
  folderName: string;
  defaultBranch: string;
  prodBranch: string;
  commands: string[];
  envHint: string;
  nextSteps: string[];
}

export function getQuickstartCommandsForTemplate(
  templateId: string | undefined,
  folderName: string,
  cloneUrl: string,
  defaultBranch: string
): { commands: string[]; envHint: string } {
  const cloneLines = [`git clone -b ${defaultBranch} ${cloneUrl}`, `cd ${folderName}`];

  switch (templateId) {
    case 'laravel-php':
      return {
        commands: [
          ...cloneLines,
          'composer install',
          'cp .env.example .env && php artisan key:generate',
          'php artisan migrate',
          'php artisan serve',
        ],
        envHint: 'Vérifiez DB_CONNECTION, DB_DATABASE et DB_USERNAME dans .env avant la migration.',
      };
    case 'nestjs-node':
      return {
        commands: [...cloneLines, 'cp .env.example .env', 'npm ci', 'npm run start:dev'],
        envHint: 'Adaptez PORT et les variables de base de données dans .env.',
      };
    case 'python-fastapi':
      return {
        commands: [
          ...cloneLines,
          'python3 -m venv .venv && source .venv/bin/activate',
          'pip install -r requirements.txt',
          'cp .env.example .env',
          'uvicorn app.main:app --reload',
        ],
        envHint: 'Activez .venv avant de lancer uvicorn ou pytest.',
      };
    case 'java-springboot':
      return {
        commands: [...cloneLines, 'cp .env.example .env', './mvnw spring-boot:run'],
        envHint: 'JDK 25 LTS requis en local (ou utilisez Docker Compose).',
      };
    case 'go-microservice':
      return {
        commands: [...cloneLines, 'cp .env.example .env', 'go mod download', 'go run ./cmd/server'],
        envHint: 'Go 1.27 requis en local (ou utilisez Docker Compose).',
      };
    case 'nextjs-node':
      return {
        commands: [...cloneLines, 'cp .env.example .env.local', 'npm ci', 'npm run dev'],
        envHint: 'Configurez NEXT_PUBLIC_API_URL dans .env.local pour pointer vers votre API.',
      };
    case 'react-vite':
    case 'vue-vite':
      return {
        commands: [...cloneLines, 'cp .env.example .env.local', 'npm ci', 'npm run dev'],
        envHint: 'Configurez VITE_API_URL dans .env.local pour consommer le backend.',
      };
    case 'angular-spa':
      return {
        commands: [...cloneLines, 'npm ci', 'npx ng serve'],
        envHint: 'Renseignez l’URL API dans les fichiers d’environnement Angular.',
      };
    case 'react-native':
      return {
        commands: [...cloneLines, 'cp .env.example .env', 'npm ci', 'npx expo start'],
        envHint:
          'Configurez EXPO_PUBLIC_API_URL dans .env (utilisez l’IP LAN pour tester sur appareil physique iOS/Android).',
      };
    default:
      return {
        commands: [...cloneLines],
        envHint: 'Consultez README.md et .env.example pour démarrer le projet.',
      };
  }
}

export function buildRepoQuickstart(detail: RepoStatusDetail): RepoQuickstart {
  const repo = detail.repo;
  const cloneUrl = repo.githubOwnerRepo
    ? `https://github.com/${repo.githubOwnerRepo}.git`
    : repo.remoteUrl;
  const folderName =
    (repo.githubOwnerRepo ? repo.githubOwnerRepo.split('/').pop() : repo.name)
      ?.toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || repo.id;
  const defaultBranch = repo.branchSetup?.defaultBranch || repo.branch || 'develop';
  const prodBranch = repo.branchSetup?.prodBranch || 'main';
  const { commands, envHint } = getQuickstartCommandsForTemplate(
    repo.templateId,
    folderName,
    cloneUrl,
    defaultBranch
  );

  const nextSteps: string[] = [
    `Travaillez sur la branche « ${defaultBranch} » (staging) ou créez une branche feature/*.`,
    `Ouvrez une Pull Request vers « ${prodBranch} » pour déclencher la mise en production.`,
  ];
  if (repo.branchSetup && repo.branchSetup.pendingSteps.length > 0) {
    nextSteps.push(
      'Certaines étapes GitHub sont en attente : cliquez sur « Finaliser les branches » si nécessaire.'
    );
  }

  return {
    cloneUrl,
    folderName,
    defaultBranch,
    prodBranch,
    commands,
    envHint,
    nextSteps,
  };
}

const SHORT_TEMPLATE_NAMES: Record<string, string> = {
  'laravel-php': 'Laravel',
  'nestjs-node': 'NestJS',
  'python-fastapi': 'FastAPI',
  'java-springboot': 'Spring Boot',
  'go-microservice': 'Go',
  'nextjs-node': 'Next.js',
  'react-vite': 'React',
  'vue-vite': 'Vue',
  'angular-spa': 'Angular',
  'react-native': 'React Native',
  'postgres-redis': 'PostgreSQL + Redis',
  'wordpress-hardened': 'WordPress',
};

export function listCreationTemplatesForRole(role?: string) {
  const official = STACK_TEMPLATES.filter((t) => OFFICIAL_STACK_IDS.includes(t.id));
  const filtered =
    role === 'backend-dev'
      ? official.filter((t) => t.kind === 'backend')
      : role === 'frontend-dev'
        ? official.filter((t) => t.kind === 'frontend')
        : official;

  return filtered.map((t) => {
    const info = getTemplateById(t.id);
    const base = {
      id: info.id,
      kind: info.kind === 'frontend' ? ('frontend' as const) : ('backend' as const),
      name: info.name,
      shortName: SHORT_TEMPLATE_NAMES[info.id] || info.name.split('/')[0].trim(),
      stackLabel: info.stackLabel,
      defaultPort: info.defaultPort,
    };
    if (role === 'secops-lead') {
      return {
        ...base,
        description: info.description,
        runtimeImage: info.runtimeImage,
        recommendedCpu: info.recommendedCpu,
        recommendedMemoryMb: info.recommendedMemoryMb,
        targetArchitectures: info.targetArchitectures,
        healthPath: info.healthPath,
        technologies: info.technologies,
      };
    }
    return base;
  });
}
