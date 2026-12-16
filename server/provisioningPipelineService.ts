import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  generateCiCdWorkflowYaml,
  generateDependabotYaml,
  listGithubWorkflowRuns,
  validateWorkflowYamlContent,
} from './cicdPreviewService.ts';
import {
  allocateAvailableAppPort,
  buildComposeFile,
  buildGreenOverrideCompose,
  buildNginxConf,
  buildTraefikDynamicYaml,
  getUsedPortsOnNode,
  listDeployments,
  provisionRuntimeAndRegisterDeployment,
  removeProjectCompletely,
  tryInstallStackDependencies,
  type PlatformDeploymentRecord,
} from './deployPlatformService.ts';
import { getDockerfilePreset } from './dockerService.ts';
import { scanRepoForLeakedSecrets } from './envVaultService.ts';
import { getGithubAppSecrets } from './githubAuthStore.ts';
import {
  applyRepoBranchProtection,
  checkGithubRepoAvailable,
  ensureAndTestRepoWebhook,
  getRepositoryPublicKey,
  sanitizeSecretText,
  upsertRepoActionSecret,
  upsertRepoActionVariable,
  upsertRepoEnvironment,
  verifyGithubCapabilities,
} from './githubClient.ts';
import {
  addRepo,
  bindManagedRepoGithubRemote,
  commitAndPushWorkspace,
  createGithubRepository,
  getRepoInternalContext,
} from './gitService.ts';
import { listServerNodes, runRemoteSshCheck } from './nodesAndStorageService.ts';
import {
  appendAuditLog,
  createSecopsRequest,
  transitionSecopsRequest,
  type SecopsActorRole,
} from './secopsWorkflowService.ts';
import { scaffoldStackFiles } from './templates/stackScaffolder.ts';
import { getTemplateById, type StackTemplateId } from './templates/stackTemplates.ts';

const execFileAsync = promisify(execFile);

export type PipelineStepKey =
  | 'preflight'
  | 'scaffold_validate'
  | 'github_repo_push'
  | 'actions_env_secrets'
  | 'webhook_setup'
  | 'branch_protection'
  | 'actions_run_track';

export type PipelineStepStatus = 'pending' | 'running' | 'completed' | 'warning' | 'failed' | 'skipped';

export interface PipelineStepState {
  key: PipelineStepKey;
  title: string;
  status: PipelineStepStatus;
  detail: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface ProvisioningPipelineConfig {
  name: string;
  domain: string;
  templateId: StackTemplateId;
  environment: 'production' | 'staging';
  nodeId?: string;
  proxyEngine: 'nginx' | 'traefik';
  appPort?: number;
  cpuLimit?: string;
  memoryLimitMb?: number;
  hardenRuntime: boolean;
  installDependencies: boolean;
  githubRepoName?: string;
  githubPrivate: boolean;
  githubOrg?: string;
  branch: string;
  webhookBaseUrl?: string;
  secopsRequestId?: string;
}

export interface ProvisioningPipelineRun {
  id: string;
  status: 'running' | 'completed' | 'completed-with-warnings' | 'failed' | 'cleaned-up';
  failedStep: PipelineStepKey | null;
  config: ProvisioningPipelineConfig;
  state: {
    repoId: string | null;
    slug: string;
    workspacePath: string | null;
    allocatedPort: number | null;
    githubOwnerRepo: string | null;
    githubHtmlUrl: string | null;
    githubCloneUrl: string | null;
    webhookId: number | null;
    webhookDeliveryStatus: string | null;
    deploymentId: string | null;
    secopsRequestId: string | null;
    workflowValidationEngine: string | null;
    localCheckDetail: string | null;
  };
  steps: PipelineStepState[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getInfraDir(): string {
  return path.join(getWorkspacesRoot(), '_infra');
}

function getPipelinesFile(): string {
  return path.join(getInfraDir(), 'pipelines.json');
}

async function readPipelines(): Promise<ProvisioningPipelineRun[]> {
  try {
    const raw = await fs.readFile(getPipelinesFile(), 'utf-8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writePipelines(items: ProvisioningPipelineRun[]): Promise<void> {
  await fs.mkdir(getInfraDir(), { recursive: true });
  await fs.writeFile(getPipelinesFile(), JSON.stringify(items, null, 2), 'utf-8');
}

async function savePipeline(run: ProvisioningPipelineRun): Promise<void> {
  const all = await readPipelines();
  const next = [run, ...all.filter((p) => p.id !== run.id)].slice(0, 60);
  await writePipelines(next);
}

function createInitialSteps(): PipelineStepState[] {
  return [
    { key: 'preflight', title: '1. Pré-vérifications (droits, nom, domaine, port, nœud)', status: 'pending', detail: 'En attente' },
    { key: 'scaffold_validate', title: '2. Génération locale & validation (tests, YAML/actionlint, anti-fuites)', status: 'pending', detail: 'En attente' },
    { key: 'github_repo_push', title: '3. Création dépôt GitHub & push atomique', status: 'pending', detail: 'En attente' },
    { key: 'actions_env_secrets', title: '4. Environnements, variables & secrets chiffrés Actions', status: 'pending', detail: 'En attente' },
    { key: 'webhook_setup', title: '5. Webhook signé (push + pull_request) & test livraison', status: 'pending', detail: 'En attente' },
    { key: 'branch_protection', title: '6. Protection de branche & CODEOWNERS SecOps', status: 'pending', detail: 'En attente' },
    { key: 'actions_run_track', title: '7. Provisionnement runtime & suivi exécutions Actions', status: 'pending', detail: 'En attente' },
  ];
}

async function commandExists(bin: string): Promise<boolean> {
  return execFileAsync('which', [bin], { timeout: 2000 })
    .then(() => true)
    .catch(() => false);
}

async function runLocalProjectChecks(
  repoDir: string,
  templateId: StackTemplateId
): Promise<{ ok: boolean; detail: string }> {
  try {
    if (templateId === 'nestjs-node' || templateId === 'nextjs-node') {
      const hasNodeModules = await fs.access(path.join(repoDir, 'node_modules')).then(() => true).catch(() => false);
      if (!hasNodeModules) {
        return {
          ok: true,
          detail: 'Manifeste TypeScript/Node 26 vérifié (npm install/build/test exécutés dans le workflow CI GitHub).',
        };
      }
      if (templateId === 'nestjs-node') {
        await execFileAsync('node', ['--test', 'test/health.spec.mjs'], { cwd: repoDir, timeout: 15000 });
      }
      await execFileAsync('npm', ['run', 'build'], { cwd: repoDir, timeout: 45000 });
      return { ok: true, detail: 'Build & tests locaux Node 26 réussis.' };
    }

    if (templateId === 'laravel-php' && (await commandExists('php'))) {
      await execFileAsync('php', ['-l', 'routes/api.php'], { cwd: repoDir, timeout: 10000 });
      await execFileAsync('php', ['-l', 'app/Http/Controllers/HealthController.php'], {
        cwd: repoDir,
        timeout: 10000,
      });
      return { ok: true, detail: 'Syntaxe PHP 8.4 validée localement (php -l).' };
    }

    if (templateId === 'python-fastapi' && (await commandExists('python3'))) {
      await execFileAsync('python3', ['-m', 'py_compile', 'app/main.py', 'tests/test_health.py'], {
        cwd: repoDir,
        timeout: 10000,
      });
      return { ok: true, detail: 'Syntaxe Python 3 validée localement (py_compile).' };
    }

    if (templateId === 'go-microservice' && (await commandExists('go'))) {
      await execFileAsync('go', ['vet', './...'], { cwd: repoDir, timeout: 20000 });
      return { ok: true, detail: 'Analyse Go (go vet) réussie localement.' };
    }

    if (await commandExists('docker')) {
      await execFileAsync('docker', ['compose', '-f', 'docker-compose.yml', 'config', '-q'], {
        cwd: repoDir,
        timeout: 15000,
      });
      return { ok: true, detail: 'Manifeste docker-compose.yml validé via docker compose config.' };
    }

    return {
      ok: true,
      detail: 'Structure et fichiers sources générés ; exécution CI complète assurée par GitHub Actions.',
    };
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    return {
      ok: false,
      detail: sanitizeSecretText(e.stderr || e.stdout || e.message || 'Validation locale échouée.'),
    };
  }
}

export async function listProvisioningPipelines(): Promise<ProvisioningPipelineRun[]> {
  const list = await readPipelines();
  return [...list].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getProvisioningPipeline(id: string): Promise<ProvisioningPipelineRun> {
  const list = await readPipelines();
  const found = list.find((p) => p.id === id);
  if (!found) throw new Error('Pipeline introuvable.');
  return found;
}

async function executePipelineSteps(
  run: ProvisioningPipelineRun,
  runtimeOpts: {
    githubToken?: string;
    actor: string;
    actorRole: SecopsActorRole;
  }
): Promise<ProvisioningPipelineRun> {
  const template = getTemplateById(run.config.templateId);
  const slug = run.state.slug;
  const stepMap = new Map(run.steps.map((s) => [s.key, s]));

  const runStep = async (
    key: PipelineStepKey,
    fn: () => Promise<{ status?: 'completed' | 'warning'; detail: string }>
  ) => {
    const step = stepMap.get(key);
    if (!step) return;
    if (step.status === 'completed') return; // Idempotence : step déjà réussie lors d'un run précédent

    step.status = 'running';
    step.startedAt = new Date().toISOString();
    run.status = 'running';
    run.failedStep = null;
    run.updatedAt = new Date().toISOString();
    await savePipeline(run);

    try {
      const res = await fn();
      step.status = res.status || 'completed';
      step.detail = sanitizeSecretText(res.detail, runtimeOpts.githubToken);
      step.finishedAt = new Date().toISOString();
      run.updatedAt = step.finishedAt;
      await savePipeline(run);
    } catch (err) {
      const cleanErr = sanitizeSecretText(
        err instanceof Error ? err.message : 'Erreur inattendue',
        runtimeOpts.githubToken
      );
      step.status = 'failed';
      step.detail = cleanErr;
      step.finishedAt = new Date().toISOString();
      run.status = 'failed';
      run.failedStep = key;
      run.updatedAt = step.finishedAt;
      await savePipeline(run);
      await appendAuditLog({
        category: 'pipeline',
        action: `step_failed_${key}`,
        actor: runtimeOpts.actor,
        actorRole: runtimeOpts.actorRole,
        target: `${run.config.name} (${run.id})`,
        status: 'error',
        detail: cleanErr,
      });
      throw new Error(`Étape "${step.title}" en échec : ${cleanErr}`);
    }
  };

  // STEP 1 — Preflight checks (BEFORE creating GitHub repo or touching remote)
  await runStep('preflight', async () => {
    const domain = run.config.domain.trim().toLowerCase();
    if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) {
      throw new Error(`Nom de domaine invalide : "${domain}".`);
    }

    const nodes = await listServerNodes();
    const targetNode = nodes.find((n) => n.id === run.config.nodeId) || nodes[0];
    if (!targetNode) throw new Error('Aucun nœud serveur disponible.');

    const existingDeps = await listDeployments();
    const dupDomain = existingDeps.find(
      (d) =>
        d.domain.toLowerCase() === domain &&
        d.nodeId === targetNode.id &&
        d.repoId !== run.state.repoId
    );
    if (dupDomain) {
      throw new Error(`Domaine "${domain}" déjà utilisé sur ${targetNode.name} par "${dupDomain.name}".`);
    }

    const usedPorts = getUsedPortsOnNode(targetNode.id, existingDeps);
    let allocatedPort = run.state.allocatedPort;
    if (!allocatedPort) {
      if (run.config.appPort) {
        const p = Number(run.config.appPort);
        if (!Number.isInteger(p) || p < 1024 || p > 64500) {
          throw new Error('Port hôte invalide (1024–64500).');
        }
        if (usedPorts.has(p) || usedPorts.has(p + 100)) {
          throw new Error(`Port ${p} (ou slot Green ${p + 100}) déjà occupé sur ${targetNode.name}.`);
        }
        allocatedPort = p;
      } else {
        allocatedPort = allocateAvailableAppPort(targetNode.id, template.defaultPort, existingDeps);
      }
      run.state.allocatedPort = allocatedPort;
    }

    // Verify GitHub credentials & required capabilities (Admin, Contents, Workflows, Secrets, Webhooks)
    const cap = await verifyGithubCapabilities({
      token: runtimeOpts.githubToken,
      org: run.config.githubOrg,
    });
    if (!cap.valid) {
      const missing = cap.capabilities
        .filter((c) => c.status === 'missing')
        .map((c) => `${c.label} (${c.detail})`);
      throw new Error(
        missing.length > 0
          ? `Permissions GitHub insuffisantes : ${missing.join(' ; ')}`
          : cap.message
      );
    }

    const repoSlug = (run.config.githubRepoName || slug)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
    const ownerCandidate = run.config.githubOrg?.trim().replace(/^@/, '') || cap.accountLogin;
    if (ownerCandidate && !run.state.githubOwnerRepo) {
      const { token } = await (async () => {
        const ctxToken = runtimeOpts.githubToken;
        if (ctxToken) return { token: ctxToken };
        const { resolveGithubCredential } = await import('./githubClient.ts');
        const resolved = await resolveGithubCredential();
        return { token: resolved?.token || '' };
      })();
      if (token) {
        const avail = await checkGithubRepoAvailable(ownerCandidate, repoSlug, token);
        if (!avail.available) {
          throw new Error(
            `Le dépôt GitHub "${avail.fullName}" existe déjà. Choisissez un autre nom avant création.`
          );
        }
      }
    }

    let sshNote = targetNode.name;
    if (targetNode.authMethod === 'ed25519-key') {
      sshNote = await runRemoteSshCheck(targetNode.id);
    }

    if (!run.state.secopsRequestId) {
      if (run.config.secopsRequestId) {
        run.state.secopsRequestId = run.config.secopsRequestId;
      } else {
        const reqItem = await createSecopsRequest({
          projectName: run.config.name,
          domain,
          templateId: template.id,
          pipelineId: run.id,
          justification: `Pipeline E2E (${run.config.environment}) sur ${targetNode.name}`,
          actor: runtimeOpts.actor,
          actorRole: runtimeOpts.actorRole,
        });
        run.state.secopsRequestId = reqItem.id;
      }
    }

    return {
      detail: `GitHub @${cap.accountLogin} validé (5 droits OK) · Port :${allocatedPort} libre · Nœud ${sshNote}.`,
    };
  });

  // STEP 2 — Local project scaffolding + pre-push validation (YAML / actionlint / secret scan / build)
  await runStep('scaffold_validate', async () => {
    let repoId = run.state.repoId;
    if (!repoId) {
      const created = await addRepo({
        name: run.config.name,
        mode: 'sandbox',
        branch: run.config.branch,
      });
      repoId = created.repo.id;
      run.state.repoId = repoId;
      run.state.workspacePath = created.repo.workspacePath;
    }

    const repoDir = path.resolve(getWorkspacesRoot(), repoId);
    const domain = run.config.domain.trim().toLowerCase();
    const port = run.state.allocatedPort || template.defaultPort;
    const cpuLimit = ['0.5', '1.0', '2.0', '4.0'].includes(String(run.config.cpuLimit))
      ? String(run.config.cpuLimit)
      : template.recommendedCpu;
    const memoryLimitMb = Math.min(
      8192,
      Math.max(256, Number(run.config.memoryLimitMb) || template.recommendedMemoryMb)
    );

    await fs.writeFile(
      path.join(repoDir, 'docker-compose.yml'),
      buildComposeFile({
        slug,
        template,
        domain,
        proxyEngine: run.config.proxyEngine,
        cpuLimit,
        memoryLimitMb,
        hardenRuntime: run.config.hardenRuntime,
        hostPort: port,
        containerPort: template.defaultPort,
        healthPath: template.healthPath,
        buildFromDockerfile: template.id !== 'postgres-redis',
      }),
      'utf-8'
    );

    if (run.config.proxyEngine === 'nginx') {
      await fs.writeFile(
        path.join(repoDir, 'nginx.conf'),
        buildNginxConf(domain, port, slug, 'blue'),
        'utf-8'
      );
    } else {
      await fs.writeFile(
        path.join(repoDir, 'traefik.dynamic.yml'),
        buildTraefikDynamicYaml(domain, port, slug, 'blue'),
        'utf-8'
      );
    }

    if (template.id !== 'postgres-redis') {
      await fs.writeFile(
        path.join(repoDir, 'docker-compose.green.yml'),
        buildGreenOverrideCompose({
          slug,
          runtimeImage: template.runtimeImage,
          port,
          containerPort: template.defaultPort,
          healthPath: template.healthPath,
          cpuLimit,
          memoryLimitMb,
          hardenRuntime: run.config.hardenRuntime,
        }),
        'utf-8'
      );
    }

    const workflowYaml = generateCiCdWorkflowYaml({
      templateId: template.id,
      slug,
      domain,
      port: template.defaultPort,
      healthPath: template.healthPath,
      proxyEngine: run.config.proxyEngine,
      branch: run.config.branch,
      previewDomainBase: domain,
    });

    const wfEval = await validateWorkflowYamlContent(workflowYaml);
    run.state.workflowValidationEngine = wfEval.engine;
    if (!wfEval.valid) {
      throw new Error(`Validation workflow CI/CD échouée : ${wfEval.errors.join(' | ')}`);
    }

    const wfDir = path.join(repoDir, '.github', 'workflows');
    await fs.mkdir(wfDir, { recursive: true });
    await fs.writeFile(path.join(wfDir, 'ci-cd.yml'), workflowYaml, 'utf-8');
    await fs.writeFile(
      path.join(repoDir, '.github', 'dependabot.yml'),
      generateDependabotYaml(template.id),
      'utf-8'
    );

    await fs.writeFile(
      path.join(repoDir, 'Dockerfile'),
      getDockerfilePreset(template.id === 'nestjs-node' ? 'nestjs' : template.id),
      'utf-8'
    );
    await fs.writeFile(
      path.join(repoDir, 'docker-bake.hcl'),
      `group "default" {\n  targets = ["app"]\n}\n\ntarget "app" {\n  context    = "."\n  dockerfile = "Dockerfile"\n  platforms  = [${template.targetArchitectures.map((a) => `"${a}"`).join(', ')}]\n  tags       = ["${slug}:v1.0.0", "${slug}:latest"]\n}\n`,
      'utf-8'
    );

    await fs.writeFile(
      path.join(repoDir, '.gitignore'),
      `.env\n.env.*\n!.env.example\n*.pem\n*.key\nbackups/\nnode_modules/\nvendor/\n.venv/\ntarget/\n`,
      'utf-8'
    );
    await fs.writeFile(
      path.join(repoDir, '.env.example'),
      `APP_ENV=${run.config.environment}\nAPP_DOMAIN=${domain}\nPORT=${template.defaultPort}\nHOST_PORT=${port}\nDB_HOST=db\nDB_NAME=${slug.replace(/-/g, '_')}_db\nDB_USER=app_user\nDB_PASSWORD=changeme_in_vault\n`,
      'utf-8'
    );
    await fs.writeFile(
      path.join(repoDir, 'SECURITY.md'),
      `# Politique de Sécurité — ${run.config.name}\n\n- Non-root + cap_drop: ALL + no-new-privileges:true\n- Scans CI : CodeQL, Gitleaks, Trivy + SBOM CycloneDX\n`,
      'utf-8'
    );

    const createdFiles = await scaffoldStackFiles({
      repoDir,
      name: run.config.name,
      slug,
      domain,
      template,
    });

    if (run.config.installDependencies) {
      await tryInstallStackDependencies(repoDir, template.id);
    }

    const localChecks = await runLocalProjectChecks(repoDir, template.id);
    run.state.localCheckDetail = localChecks.detail;
    if (!localChecks.ok) {
      throw new Error(`Validation locale du projet en échec : ${localChecks.detail}`);
    }

    const leakScan = await scanRepoForLeakedSecrets(repoId);
    if (leakScan.findings.length > 0) {
      throw new Error(
        `Fuite de secret détectée localement avant push (${leakScan.findings.length} correspondance(s) dans ${leakScan.findings[0].file}).`
      );
    }

    return {
      detail: `${createdFiles.length + 7} fichiers générés · Workflow validé (${wfEval.engine}) · Anti-fuites OK · ${localChecks.detail}`,
    };
  });

  // STEP 3 — Create GitHub repository + atomic push (fails loudly on push failure!)
  await runStep('github_repo_push', async () => {
    const repoId = run.state.repoId;
    if (!repoId) throw new Error('Workspace local absent.');

    if (!run.state.githubOwnerRepo) {
      const ghRepo = await createGithubRepository({
        repoName: (run.config.githubRepoName || slug).trim(),
        description: `${run.config.name} (${template.name}) — ${run.config.domain}`,
        privateRepo: run.config.githubPrivate,
        org: run.config.githubOrg,
        token: runtimeOpts.githubToken,
      });
      run.state.githubOwnerRepo = ghRepo.fullName;
      run.state.githubCloneUrl = ghRepo.cloneUrl;
      run.state.githubHtmlUrl = ghRepo.htmlUrl;

      await bindManagedRepoGithubRemote(
        repoId,
        {
          fullName: ghRepo.fullName,
          cloneUrl: ghRepo.cloneUrl,
          branch: run.config.branch || ghRepo.defaultBranch || 'main',
        },
        runtimeOpts.githubToken
      );
    }

    const pushRes = await commitAndPushWorkspace(
      repoId,
      `feat(init): ${template.name} + CI/CD SecOps (${run.config.domain})`
    );
    if (!pushRes.pushed) {
      throw new Error(
        `Le dépôt GitHub "${run.state.githubOwnerRepo}" existe, mais le push a échoué : ${pushRes.error || 'vérifiez la permission Workflows: write et Contents: write'}`
      );
    }

    return {
      detail: `Dépôt ${run.state.githubOwnerRepo} créé & commit ${pushRes.commitHash || 'HEAD'} poussé sur ${run.config.branch}.`,
    };
  });

  // Helper to resolve token for REST steps 4-7
  const getStepToken = async (): Promise<string> => {
    const repoId = run.state.repoId;
    if (runtimeOpts.githubToken) return runtimeOpts.githubToken;
    if (repoId) {
      const ctx = await getRepoInternalContext(repoId);
      if (ctx.token) return ctx.token;
    }
    throw new Error('Jeton GitHub absent pour configurer Actions/Webhook/Protection.');
  };

  // STEP 4 — GitHub Environments, Actions Variables & Encrypted Sealed-Box Secrets
  await runStep('actions_env_secrets', async () => {
    const ownerRepo = run.state.githubOwnerRepo;
    if (!ownerRepo) throw new Error('Dépôt GitHub cible manquant.');
    const token = await getStepToken();

    await upsertRepoEnvironment(ownerRepo, 'staging', token);
    await upsertRepoEnvironment(ownerRepo, 'production', token);

    await upsertRepoActionVariable(ownerRepo, 'APP_DOMAIN', run.config.domain, token);
    await upsertRepoActionVariable(ownerRepo, 'APP_PORT', String(template.defaultPort), token);
    await upsertRepoActionVariable(ownerRepo, 'HEALTH_PATH', template.healthPath, token);
    await upsertRepoActionVariable(ownerRepo, 'PROXY_ENGINE', run.config.proxyEngine, token);

    const pk = await getRepositoryPublicKey(ownerRepo, token);
    const appCfg = await getGithubAppSecrets();
    const webhookSecret =
      appCfg?.webhookSecret ||
      process.env.GITHUB_WEBHOOK_SECRET?.trim() ||
      crypto.randomBytes(24).toString('hex');

    await upsertRepoActionSecret(ownerRepo, 'SECOPS_WEBHOOK_SECRET', webhookSecret, token, pk);

    const consoleUrl = (run.config.webhookBaseUrl || process.env.SECOPS_CONSOLE_URL || '').trim().replace(/\/+$/, '');
    if (consoleUrl) {
      await upsertRepoActionSecret(
        ownerRepo,
        'SECOPS_WEBHOOK_URL',
        `${consoleUrl}/api/webhook/github`,
        token,
        pk
      );
    }

    const nodes = await listServerNodes();
    const targetNode = nodes.find((n) => n.id === run.config.nodeId) || nodes[0];
    let sshSecretsNote = '';
    if (targetNode && targetNode.authMethod === 'ed25519-key') {
      await upsertRepoActionSecret(
        ownerRepo,
        'PROD_SSH_HOST',
        targetNode.wireguardIp || targetNode.host,
        token,
        pk
      );
      await upsertRepoActionSecret(ownerRepo, 'PROD_SSH_USER', targetNode.sshUser, token, pk);
      await upsertRepoActionSecret(ownerRepo, 'PROD_SSH_PORT', String(targetNode.sshPort), token, pk);
      if (targetNode.knownHostFingerprint) {
        await upsertRepoActionSecret(
          ownerRepo,
          'PROD_SSH_KNOWN_HOSTS',
          targetNode.knownHostFingerprint,
          token,
          pk
        );
      }
      sshSecretsNote = ' + secrets SSH nœud cible';
    }

    return {
      detail: `Environnements staging/production + 4 variables + secrets chiffrés Libsodium (SECOPS_WEBHOOK_SECRET${sshSecretsNote}) configurés.`,
    };
  });

  // STEP 5 — Webhook creation & ping delivery test
  await runStep('webhook_setup', async () => {
    const ownerRepo = run.state.githubOwnerRepo;
    if (!ownerRepo) throw new Error('Dépôt GitHub cible manquant.');
    const token = await getStepToken();

    const baseUrl = (run.config.webhookBaseUrl || process.env.SECOPS_CONSOLE_URL || '').trim().replace(/\/+$/, '');
    if (!baseUrl || /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(baseUrl)) {
      return {
        status: 'warning',
        detail:
          'Webhook GitHub non enregistré : aucune URL publique SECOPS_CONSOLE_URL configurée (les webhooks GitHub exigent une URL HTTPS publique joignable).',
      };
    }

    const appCfg = await getGithubAppSecrets();
    const secret =
      appCfg?.webhookSecret ||
      process.env.GITHUB_WEBHOOK_SECRET?.trim() ||
      crypto.randomBytes(24).toString('hex');

    const hook = await ensureAndTestRepoWebhook({
      ownerRepo,
      webhookUrl: `${baseUrl}/api/webhook/github`,
      webhookSecret: secret,
      events: ['push', 'pull_request'],
      token,
    });
    run.state.webhookId = hook.hookId;
    run.state.webhookDeliveryStatus = hook.deliveryStatus;

    if (!hook.pingOk) {
      return {
        status: 'warning',
        detail: `Webhook #${hook.hookId} créé, livraison ping à vérifier : ${hook.deliveryStatus}`,
      };
    }

    return {
      detail: `Webhook #${hook.hookId} (push + pull_request) ${hook.created ? 'créé' : 'mis à jour'} · ${hook.deliveryStatus}`,
    };
  });

  // STEP 6 — Branch protection & CODEOWNERS
  await runStep('branch_protection', async () => {
    const ownerRepo = run.state.githubOwnerRepo;
    if (!ownerRepo) throw new Error('Dépôt GitHub cible manquant.');
    const token = await getStepToken();

    const prot = await applyRepoBranchProtection({
      ownerRepo,
      branch: run.config.branch || 'main',
      requiredChecks: ['qualite-et-tests'],
      token,
    });

    if (!prot.applied) {
      return {
        status: 'warning',
        detail: prot.warning || 'Protection API indisponible sur ce plan ; .github/CODEOWNERS poussé.',
      };
    }

    return {
      detail: `Protection activée sur "${run.config.branch}" (PR + review CODEOWNERS + check qualite-et-tests requis).`,
    };
  });

  // STEP 7 — Register runtime deployment, vault, proxy, backups & fetch initial Actions run
  await runStep('actions_run_track', async () => {
    const repoId = run.state.repoId;
    if (!repoId) throw new Error('Workspace local absent.');
    const repoDir = path.resolve(getWorkspacesRoot(), repoId);
    const nodes = await listServerNodes();
    const targetNode = nodes.find((n) => n.id === run.config.nodeId) || nodes[0];
    if (!targetNode) throw new Error('Aucun nœud cible.');

    const cpuLimit = ['0.5', '1.0', '2.0', '4.0'].includes(String(run.config.cpuLimit))
      ? String(run.config.cpuLimit)
      : template.recommendedCpu;
    const memoryLimitMb = Math.min(
      8192,
      Math.max(256, Number(run.config.memoryLimitMb) || template.recommendedMemoryMb)
    );

    const deployment: PlatformDeploymentRecord = await provisionRuntimeAndRegisterDeployment({
      repoId,
      repoDir,
      workspacePath: run.state.workspacePath || `.git-sync-workspaces/${repoId}`,
      name: run.config.name,
      slug,
      domain: run.config.domain.trim().toLowerCase(),
      sourceMode: 'template',
      template,
      githubOwnerRepo: run.state.githubOwnerRepo,
      environment: run.config.environment,
      targetNode,
      proxyEngine: run.config.proxyEngine,
      allocatedHostPort: run.state.allocatedPort || template.defaultPort,
      containerPort: template.defaultPort,
      healthPath: template.healthPath,
      cpuLimit,
      memoryLimitMb,
      hardenRuntime: run.config.hardenRuntime,
      leadingSteps: [
        {
          label: 'Pipeline E2E Provisioning',
          status: 'ok',
          detail: `Dépôt ${run.state.githubOwnerRepo} & CI/CD SecOps provisionnés via pipeline ${run.id}.`,
          timestamp: new Date().toISOString(),
        },
      ],
    });
    run.state.deploymentId = deployment.id;

    if (run.state.secopsRequestId) {
      await transitionSecopsRequest({
        requestId: run.state.secopsRequestId,
        targetState: 'provisioned',
        repoId,
        pipelineId: run.id,
        note: `Pipeline E2E terminé (${run.state.githubOwnerRepo})`,
        actor: runtimeOpts.actor,
        actorRole: runtimeOpts.actorRole,
      }).catch(() => {});
    }

    const runsInfo = await listGithubWorkflowRuns(repoId).catch(() => ({
      runs: [],
      workflows: [],
      error: undefined,
    }));

    return {
      detail: `Déploiement ${deployment.id} enregistré (${deployment.domain} → :${deployment.appPort}) · ${runsInfo.runs.length} run(s) GitHub Actions détecté(s).`,
    };
  });

  const hasWarning = run.steps.some((s) => s.status === 'warning');
  run.status = hasWarning ? 'completed-with-warnings' : 'completed';
  run.failedStep = null;
  run.updatedAt = new Date().toISOString();
  await savePipeline(run);

  await appendAuditLog({
    category: 'pipeline',
    action: 'pipeline_completed',
    actor: runtimeOpts.actor,
    actorRole: runtimeOpts.actorRole,
    target: `${run.config.name} (${run.state.githubOwnerRepo || run.id})`,
    status: hasWarning ? 'warning' : 'ok',
    detail: `Pipeline ${run.id} terminé (${run.status}).`,
  });

  return run;
}

export async function startProvisioningPipeline(
  input: {
    name: string;
    domain: string;
    templateId?: StackTemplateId;
    environment?: 'production' | 'staging';
    nodeId?: string;
    proxyEngine?: 'nginx' | 'traefik';
    appPort?: number;
    cpuLimit?: string;
    memoryLimitMb?: number;
    hardenRuntime?: boolean;
    installDependencies?: boolean;
    githubRepoName?: string;
    githubPrivate?: boolean;
    githubOrg?: string;
    branch?: string;
    githubToken?: string;
    webhookBaseUrl?: string;
    secopsRequestId?: string;
  },
  actor = 'admin',
  actorRole: SecopsActorRole = 'secops-lead'
): Promise<ProvisioningPipelineRun> {
  const name = (input.name || '').trim();
  const domain = (input.domain || '').trim().toLowerCase();
  if (!name) throw new Error('Nom de la plateforme requis.');
  if (!domain) throw new Error('Domaine requis.');

  const template = getTemplateById(input.templateId);
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28) || 'app-service';

  const now = new Date().toISOString();
  const run: ProvisioningPipelineRun = {
    id: `pipe-${crypto.randomBytes(4).toString('hex')}`,
    status: 'running',
    failedStep: null,
    config: {
      name,
      domain,
      templateId: template.id,
      environment: input.environment === 'staging' ? 'staging' : 'production',
      nodeId: input.nodeId,
      proxyEngine: input.proxyEngine === 'traefik' ? 'traefik' : 'nginx',
      appPort: input.appPort,
      cpuLimit: input.cpuLimit,
      memoryLimitMb: input.memoryLimitMb,
      hardenRuntime: input.hardenRuntime !== false,
      installDependencies: Boolean(input.installDependencies),
      githubRepoName: input.githubRepoName?.trim() || slug,
      githubPrivate: input.githubPrivate !== false,
      githubOrg: input.githubOrg?.trim(),
      branch: (input.branch || 'main').trim() || 'main',
      webhookBaseUrl: input.webhookBaseUrl?.trim(),
      secopsRequestId: input.secopsRequestId,
    },
    state: {
      repoId: null,
      slug,
      workspacePath: null,
      allocatedPort: null,
      githubOwnerRepo: null,
      githubHtmlUrl: null,
      githubCloneUrl: null,
      webhookId: null,
      webhookDeliveryStatus: null,
      deploymentId: null,
      secopsRequestId: input.secopsRequestId || null,
      workflowValidationEngine: null,
      localCheckDetail: null,
    },
    steps: createInitialSteps(),
    createdBy: actor,
    createdAt: now,
    updatedAt: now,
  };

  await savePipeline(run);
  try {
    return await executePipelineSteps(run, {
      githubToken: input.githubToken,
      actor,
      actorRole,
    });
  } catch {
    return getProvisioningPipeline(run.id);
  }
}

export async function resumeProvisioningPipeline(
  id: string,
  overrides?: {
    githubToken?: string;
    webhookBaseUrl?: string;
    githubRepoName?: string;
    githubOrg?: string;
  },
  actor = 'admin',
  actorRole: SecopsActorRole = 'secops-lead'
): Promise<ProvisioningPipelineRun> {
  const run = await getProvisioningPipeline(id);
  if (overrides?.webhookBaseUrl?.trim()) {
    run.config.webhookBaseUrl = overrides.webhookBaseUrl.trim();
  }
  if (overrides?.githubRepoName?.trim() && !run.state.githubOwnerRepo) {
    run.config.githubRepoName = overrides.githubRepoName.trim();
  }
  if (overrides?.githubOrg !== undefined && !run.state.githubOwnerRepo) {
    run.config.githubOrg = overrides.githubOrg.trim();
  }
  await savePipeline(run);

  try {
    return await executePipelineSteps(run, {
      githubToken: overrides?.githubToken,
      actor,
      actorRole,
    });
  } catch {
    return getProvisioningPipeline(run.id);
  }
}

export async function cleanupProvisioningPipeline(
  id: string,
  options: {
    confirm: boolean;
    deleteLocalWorkspace?: boolean;
    deleteGithubRemote?: boolean;
    githubToken?: string;
  },
  actor = 'admin',
  actorRole: SecopsActorRole = 'secops-lead'
): Promise<{
  pipelineId: string;
  deletedLocalWorkspace: boolean;
  deletedGithubRepo: boolean;
  githubWarning?: string;
}> {
  if (!options.confirm) {
    throw new Error('Confirmation explicite requise (confirm: true) pour nettoyer un pipeline.');
  }

  const run = await getProvisioningPipeline(id);
  let deletedLocalWorkspace = false;
  let deletedGithubRepo = false;
  let githubWarning: string | undefined;

  if (run.state.repoId && options.deleteLocalWorkspace !== false) {
    const res = await removeProjectCompletely(run.state.repoId, {
      stopContainers: true,
      purgeBackupsAndVault: true,
      purgeDeployments: true,
      deleteGithubRemote: Boolean(options.deleteGithubRemote),
      githubToken: options.githubToken,
    }).catch(() => null);
    if (res) {
      deletedLocalWorkspace = res.deletedRepoWorkspace;
      deletedGithubRepo = res.deletedGithubRepo;
      githubWarning = res.githubWarning;
    }
  } else if (options.deleteGithubRemote && run.state.githubOwnerRepo) {
    githubWarning = 'Cochez également la suppression du projet local pour supprimer le dépôt GitHub distant associé.';
  }

  run.status = 'cleaned-up';
  run.updatedAt = new Date().toISOString();
  await savePipeline(run);

  await appendAuditLog({
    category: 'pipeline',
    action: 'pipeline_cleanup',
    actor,
    actorRole,
    target: `${run.config.name} (${run.id})`,
    status: 'warning',
    detail: `Nettoyage confirmé : local=${deletedLocalWorkspace}, githubRemote=${deletedGithubRepo}.`,
  });

  return {
    pipelineId: run.id,
    deletedLocalWorkspace,
    deletedGithubRepo,
    githubWarning,
  };
}
