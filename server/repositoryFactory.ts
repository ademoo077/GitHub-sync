import { getDockerfilePreset } from './dockerService.ts';
import {
  generateCiCdWorkflowYaml,
  generateDependabotYaml,
  validateWorkflowYamlContent,
} from './cicdPreviewService.ts';
import { addRepo, type RepoStatusDetail } from './gitService.ts';
import type { RepoCreationProgressEvent } from './repoQuickstartService.ts';
import {
  buildTemplateEnvExample,
  scaffoldStackFiles,
} from './templates/stackScaffolder.ts';
import {
  getTemplateById,
  type DeployTemplateInfo,
} from './templates/stackTemplates.ts';
import {
  ensureMergedGitignore,
  getPlatformGitignoreAdditions,
  loadTemplateManifest,
  writeIfMissing,
  type StackManifest,
} from './templates/templateEngine.ts';

export interface PlatformOverlayOptions {
  repoDir: string;
  name: string;
  slug: string;
  domain: string;
  template: DeployTemplateInfo;
  environment: string;
  branch: string;
  proxyEngine: 'nginx' | 'traefik';
  containerPort: number;
  hostPort: number;
  healthPath: string;
  composeYaml: string;
  greenComposeYaml?: string;
  proxyConfigFilename: 'nginx.conf' | 'traefik.dynamic.yml';
  proxyConfigContent: string;
  includeHealthcheckSpec?: boolean;
  validateWorkflow?: boolean;
}

export interface PlatformOverlayResult {
  createdFiles: string[];
  scaffoldFilesCount: number;
  manifest: StackManifest | null;
  workflowValidationEngine?: string;
}

/**
 * Applique dans l'ordre strict :
 * 1. Le snapshot officiel du framework (aucun écrasement de fichier existant).
 * 2. La surcouche plateforme (Docker, Compose, proxy, CI/CD, Dependabot, SECURITY.md,
 *    .env.example) exclusivement via writeIfMissing().
 * 3. La fusion ligne par ligne de .gitignore.
 */
export async function applyNonDestructiveStackAndOverlay(
  opts: PlatformOverlayOptions
): Promise<PlatformOverlayResult> {
  const { repoDir, name, slug, domain, template } = opts;
  const created = new Set<string>();

  // 1. Framework snapshot FIRST (preserves official .env.example, dotfiles, .gitkeep)
  const scaffoldFiles = await scaffoldStackFiles({
    repoDir,
    name,
    slug,
    domain,
    template,
    environment: opts.environment,
    hostPort: opts.hostPort,
  });
  for (const f of scaffoldFiles) created.add(f);

  const manifest = await loadTemplateManifest(template.id);

  // 2. Non-destructive platform overlay
  if (await writeIfMissing(repoDir, 'docker-compose.yml', opts.composeYaml)) {
    created.add('docker-compose.yml');
  }

  if (await writeIfMissing(repoDir, opts.proxyConfigFilename, opts.proxyConfigContent)) {
    created.add(opts.proxyConfigFilename);
  }

  if (opts.greenComposeYaml && template.id !== 'postgres-redis') {
    if (await writeIfMissing(repoDir, 'docker-compose.green.yml', opts.greenComposeYaml)) {
      created.add('docker-compose.green.yml');
    }
  }

  const workflowYaml = generateCiCdWorkflowYaml({
    templateId: template.id,
    slug,
    domain,
    port: opts.containerPort,
    healthPath: opts.healthPath,
    proxyEngine: opts.proxyEngine,
    branch: opts.branch,
    previewDomainBase: domain,
  });

  let workflowValidationEngine: string | undefined;
  if (opts.validateWorkflow) {
    const wfEval = await validateWorkflowYamlContent(workflowYaml);
    workflowValidationEngine = wfEval.engine;
    if (!wfEval.valid) {
      throw new Error(`Validation workflow CI/CD échouée : ${wfEval.errors.join(' | ')}`);
    }
  }

  if (await writeIfMissing(repoDir, '.github/workflows/ci-cd.yml', workflowYaml)) {
    created.add('.github/workflows/ci-cd.yml');
  }

  if (await writeIfMissing(repoDir, '.github/dependabot.yml', generateDependabotYaml(template.id))) {
    created.add('.github/dependabot.yml');
  }

  const presetKey = template.id === 'nestjs-node' ? 'nestjs' : template.id;
  if (template.id !== 'postgres-redis') {
    if (await writeIfMissing(repoDir, 'Dockerfile', getDockerfilePreset(presetKey))) {
      created.add('Dockerfile');
    }
    const bakeHcl = `group "default" {\n  targets = ["app"]\n}\n\ntarget "app" {\n  context    = "."\n  dockerfile = "Dockerfile"\n  platforms  = [${template.targetArchitectures.map((a) => `"${a}"`).join(', ')}]\n  tags       = ["${slug}:v1.0.0", "${slug}:latest"]\n}\n`;
    if (await writeIfMissing(repoDir, 'docker-bake.hcl', bakeHcl)) {
      created.add('docker-bake.hcl');
    }
  }

  if (opts.includeHealthcheckSpec) {
    const spec =
      JSON.stringify(
        {
          service: slug,
          template: template.id,
          port: opts.containerPort,
          hostPort: opts.hostPort,
          healthPath: opts.healthPath,
          architectures: template.targetArchitectures,
          blueGreen: true,
        },
        null,
        2
      ) + '\n';
    if (await writeIfMissing(repoDir, 'healthcheck-spec.json', spec)) {
      created.add('healthcheck-spec.json');
    }
  }

  const securityMd = `# Politique de Sécurité — ${name}\n\nDéployé par la **Cellule Technique de Numérisation · Wilaya d'Alger**.\n- Conteneurs non-root, \`no-new-privileges:true\`, \`cap_drop: ALL\`\n- Secrets injectés au démarrage depuis le coffre chiffré AES-256-GCM\n- Sauvegardes automatiques avant chaque bascule Blue/Green\n`;
  if (await writeIfMissing(repoDir, 'SECURITY.md', securityMd)) {
    created.add('SECURITY.md');
  }

  const fallbackEnvExample = buildTemplateEnvExample({
    name,
    slug,
    domain,
    template,
    environment: opts.environment,
    containerPort: opts.containerPort,
    hostPort: opts.hostPort,
  });
  if (await writeIfMissing(repoDir, '.env.example', fallbackEnvExample)) {
    created.add('.env.example');
  }

  // 3. Merge .gitignore cleanly without removing any framework line
  await ensureMergedGitignore(repoDir, getPlatformGitignoreAdditions(template.id));
  created.add('.gitignore');

  return {
    createdFiles: Array.from(created),
    scaffoldFilesCount: scaffoldFiles.length,
    manifest,
    workflowValidationEngine,
  };
}

export interface CreateRepositoryInput {
  name?: string;
  mode: 'github' | 'github-create' | 'sandbox';
  remoteUrl?: string;
  branch?: string;
  token?: string;
  githubRepoName?: string;
  description?: string;
  privateRepo?: boolean;
  org?: string;
  templateId?: string;
  projectId?: string;
  kind?: 'backend' | 'frontend';
  domain?: string;
  skipInitialPush?: boolean;
  onProgress?: (event: RepoCreationProgressEvent) => void;
}

/**
 * Point d'entrée unique pour créer ou connecter un dépôt avec son scaffolding complet.
 */
export async function createRepository(input: CreateRepositoryInput): Promise<RepoStatusDetail> {
  const normalizedTemplateId =
    input.templateId && input.templateId.trim()
      ? getTemplateById(input.templateId.trim()).id
      : undefined;

  return addRepo({
    ...input,
    templateId: normalizedTemplateId,
  });
}
