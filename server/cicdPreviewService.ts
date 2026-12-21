import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { load as loadYaml } from 'js-yaml';
import { materializeRuntimeEnvFile } from './envVaultService.ts';
import {
  assertSafeRef,
  buildGitAuthEnv,
  commitAndPushWorkspace,
  getRepoInternalContext,
  readRepoFile,
  writeRepoFile,
} from './gitService.ts';
import { addProxyRoute, removeProxyRoute } from './infraNetworkService.ts';
import {
  execRemoteSshCommand,
  getServerNodeById,
  listServerNodes,
  shellQuote,
  syncWorkspaceOverSsh,
  writeRemoteFileOverSsh,
} from './nodesAndStorageService.ts';

const execFileAsync = promisify(execFile);

function getWorkspacesRoot(): string {
  return process.env.SECOPS_WORKSPACES_ROOT
    ? path.resolve(process.env.SECOPS_WORKSPACES_ROOT)
    : path.resolve(process.cwd(), '.git-sync-workspaces');
}

function getInfraDir(): string {
  return path.join(getWorkspacesRoot(), '_infra');
}

function getPreviewsDir(): string {
  return path.join(getWorkspacesRoot(), '_previews');
}

function getPreviewsFile(): string {
  return path.join(getInfraDir(), 'previews.json');
}

function getDeploymentsFile(): string {
  return path.join(getInfraDir(), 'deployments.json');
}

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const SAFE_SLUG_REGEX = /^[a-z0-9][a-z0-9-]{0,48}$/;
const SAFE_DOMAIN_REGEX = /^[a-z0-9.-]+\.[a-z]{2,}$/;
const SAFE_HEALTH_PATH_REGEX = /^\/[a-zA-Z0-9._/?=&-]*$/;

export const PINNED_GITHUB_ACTIONS = {
  checkout: 'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2',
  setupNode: 'actions/setup-node@1d0ff469b7ec7b3cb9d3673f40c8f67e50f5efd2 # v4.2.0',
  setupPython: 'actions/setup-python@42375524e23c412d23fb67b93db5f4efb3fd3e39 # v5.3.0',
  setupGo: 'actions/setup-go@f111f3307d8850f501cc00bb046ebff3f19e927d # v5.3.0',
  setupJava: 'actions/setup-java@99b8673ff64fbf99d8d325f52d9a5bdedb8483e9 # v4.2.1',
  setupPhp: 'shivammathur/setup-php@6d72471db8acc0826fc1972a5a542ea451e0f09b # v2.32.0',
  uploadArtifact: 'actions/upload-artifact@65462800fd760344b1a7b4382951275a0abb4808 # v4.3.3',
  dockerSetupQemu: 'docker/setup-qemu-action@68827325e0b33c7199eb31dd4e31fbe9023e06e3 # v3.0.0',
  dockerSetupBuildx: 'docker/setup-buildx-action@b5ca514318bd6ebc0fb2ef15d326e8dbbf63f05b # v3.9.0',
  dockerLogin: 'docker/login-action@9780b0c442fcf111f7e967015a306c3d11ce8380 # v3.3.0',
  dockerBuildPush: 'docker/build-push-action@10e90e3645eae34f1e60eeb005ba3a3d33f178e8 # v6',
  codeqlInit: 'github/codeql-action/init@66247203dcf72efb68872b786199cb9c02626e25 # v3.28.9',
  codeqlAnalyze: 'github/codeql-action/analyze@66247203dcf72efb68872b786199cb9c02626e25 # v3.28.9',
  trivy: 'aquasecurity/trivy-action@ed142fd0673e97e23eac54620cfb913e5ce36c25 # v0.36.0',
  gitleaks: 'gitleaks/gitleaks-action@e0c47f4f8be36e29cdc102c57e68cb5cbf0e8d1e # v3.0.0',
} as const;

export interface WorkflowGenerationOptions {
  templateId?: string | null;
  slug: string;
  domain: string;
  port?: number;
  healthPath?: string;
  proxyEngine?: 'nginx' | 'traefik';
  branch?: string;
  previewDomainBase?: string;
}

export interface GithubActionRunInfo {
  id: number;
  name: string;
  workflowPath: string;
  event: string;
  headBranch: string;
  headSha: string;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  actor: string;
  createdAt: string;
  updatedAt: string;
}

export interface GithubWorkflowFileInfo {
  id: number;
  name: string;
  path: string;
  state: string;
  htmlUrl: string;
}

export interface PreviewEnvironmentRecord {
  id: string;
  repoId: string;
  repoName: string;
  prNumber: number;
  branch: string;
  commitSha: string;
  previewDomain: string;
  previewUrl: string;
  previewPort: number;
  healthPath: string;
  nodeId: string;
  nodeName: string;
  proxyEngine: 'nginx' | 'traefik';
  proxyRouteId: string | null;
  composeProject: string;
  executionMode: 'remote-ssh' | 'local-docker' | 'workspace-ready';
  status: 'running' | 'healthy' | 'degraded' | 'failed';
  healthHttpStatus: number | null;
  logs: string[];
  createdAt: string;
  updatedAt: string;
}

async function readJson<T>(filePath: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

function sanitizeSlug(raw: string): string {
  const s = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return s && SAFE_SLUG_REGEX.test(s) ? s : 'app-service';
}

export async function detectRepoStackHint(repoDir: string): Promise<{
  templateId: string;
  port: number;
  healthPath: string;
}> {
  const specRaw = await fs.readFile(path.join(repoDir, 'healthcheck-spec.json'), 'utf-8').catch(() => '');
  if (specRaw) {
    try {
      const spec = JSON.parse(specRaw) as { template?: string; port?: number; healthPath?: string };
      if (spec.template) {
        return {
          templateId: spec.template,
          port: Number(spec.port) || 3000,
          healthPath: spec.healthPath || '/health',
        };
      }
    } catch {
      // ignore invalid spec
    }
  }

  const hasFile = (name: string) =>
    fs
      .access(path.join(repoDir, name))
      .then(() => true)
      .catch(() => false);

  if (await hasFile('composer.json')) {
    const composer = await fs.readFile(path.join(repoDir, 'composer.json'), 'utf-8').catch(() => '');
    if (composer.includes('laravel/framework')) {
      return { templateId: 'laravel-php', port: 8000, healthPath: '/api/health' };
    }
  }
  if (await hasFile('nest-cli.json')) {
    return { templateId: 'nestjs-node', port: 3000, healthPath: '/health' };
  }
  if ((await hasFile('next.config.mjs')) || (await hasFile('next.config.ts')) || (await hasFile('next.config.js'))) {
    return { templateId: 'nextjs-node', port: 3000, healthPath: '/api/health' };
  }
  if (await hasFile('angular.json')) {
    return { templateId: 'angular-spa', port: 8080, healthPath: '/health' };
  }
  if (await hasFile('package.json')) {
    const pkg = await fs.readFile(path.join(repoDir, 'package.json'), 'utf-8').catch(() => '');
    if (pkg.includes('@nestjs/core')) return { templateId: 'nestjs-node', port: 3000, healthPath: '/health' };
    if (pkg.includes('"next"')) return { templateId: 'nextjs-node', port: 3000, healthPath: '/api/health' };
    if (pkg.includes('"vue"')) return { templateId: 'vue-vite', port: 8080, healthPath: '/health' };
    if (pkg.includes('"react-native"') || pkg.includes('"expo"')) {
      return { templateId: 'react-native', port: 8080, healthPath: '/health' };
    }
    if (pkg.includes('"react"')) return { templateId: 'react-vite', port: 8080, healthPath: '/health' };
    return { templateId: 'nestjs-node', port: 3000, healthPath: '/health' };
  }
  if (await hasFile('requirements.txt')) {
    return { templateId: 'python-fastapi', port: 8000, healthPath: '/health' };
  }
  if (await hasFile('go.mod')) {
    return { templateId: 'go-microservice', port: 8080, healthPath: '/health' };
  }
  if (await hasFile('pom.xml')) {
    return { templateId: 'java-springboot', port: 8080, healthPath: '/actuator/health' };
  }

  return { templateId: 'nestjs-node', port: 3000, healthPath: '/health' };
}

function getCodeQlLanguageForTemplate(templateId: string): string | null {
  switch (templateId) {
    case 'nestjs-node':
    case 'nextjs-node':
    case 'react-vite':
    case 'vue-vite':
    case 'angular-spa':
    case 'react-native':
      return 'javascript-typescript';
    case 'python-fastapi':
      return 'python';
    case 'go-microservice':
      return 'go';
    case 'java-springboot':
      return 'java-kotlin';
    default:
      return null;
  }
}

export function generateDependabotYaml(templateId: string): string {
  const ecosystems: Array<{ ecosystem: string; directory: string }> = [
    { ecosystem: 'github-actions', directory: '/' },
    { ecosystem: 'docker', directory: '/' },
  ];
  if (
    templateId === 'nestjs-node' ||
    templateId === 'nextjs-node' ||
    templateId === 'react-vite' ||
    templateId === 'vue-vite' ||
    templateId === 'angular-spa' ||
    templateId === 'react-native'
  ) {
    ecosystems.push({ ecosystem: 'npm', directory: '/' });
  } else if (templateId === 'laravel-php') {
    ecosystems.push({ ecosystem: 'composer', directory: '/' });
    ecosystems.push({ ecosystem: 'npm', directory: '/' });
  } else if (templateId === 'python-fastapi') {
    ecosystems.push({ ecosystem: 'pip', directory: '/' });
  } else if (templateId === 'go-microservice') {
    ecosystems.push({ ecosystem: 'gomod', directory: '/' });
  } else if (templateId === 'java-springboot') {
    ecosystems.push({ ecosystem: 'maven', directory: '/' });
  }

  return `# Mises à jour de sécurité automatisées — Généré par SecOps & Git Sync
version: 2
updates:
${ecosystems
  .map(
    (e) => `  - package-ecosystem: "${e.ecosystem}"
    directory: "${e.directory}"
    schedule:
      interval: "weekly"
    open-pull-requests-limit: 5`
  )
  .join('\n')}
`;
}

export interface WorkflowValidationResult {
  valid: boolean;
  engine: 'actionlint+js-yaml' | 'js-yaml-structural';
  errors: string[];
  warnings: string[];
}

export async function validateWorkflowYamlContent(
  workflowYaml: string
): Promise<WorkflowValidationResult> {
  const errors: string[] = [];
  const warnings: string[] = [];

  let parsed: Record<string, unknown> | null = null;
  try {
    const loaded = loadYaml(workflowYaml);
    if (!loaded || typeof loaded !== 'object' || Array.isArray(loaded)) {
      errors.push('Le workflow YAML doit définir un objet racine valide.');
    } else {
      parsed = loaded as Record<string, unknown>;
    }
  } catch (err) {
    errors.push(`Syntaxe YAML invalide : ${err instanceof Error ? err.message : 'erreur parseur'}`);
  }

  // Enforce Phase 1 & Phase 4 security invariants
  if (/^\s*if:\s*.*\bsecrets\.[A-Z0-9_]+/im.test(workflowYaml)) {
    errors.push('Expression interdite : secrets.* référencé directement dans une condition if:.');
  }
  if (/StrictHostKeyChecking\s*=\s*(no|accept-new)/i.test(workflowYaml)) {
    errors.push('Sécurité SSH : StrictHostKeyChecking=no/accept-new interdit (utilisez known_hosts + StrictHostKeyChecking=yes).');
  }
  if (/curl[^\n]*(127\.0\.0\.1|localhost)[^\n]*\|\|\s*true/i.test(workflowYaml)) {
    errors.push('Healthcheck production : "|| true" interdit sur la sonde de santé.');
  }

  // Verify 40-char SHA pinning on all `uses:` lines
  const usesLines = workflowYaml.match(/^\s*-?\s*uses:\s*([^\s#]+)/gm) || [];
  for (const rawLine of usesLines) {
    const ref = rawLine.replace(/^\s*-?\s*uses:\s*/, '').trim();
    if (ref.startsWith('./') || ref.startsWith('docker://')) continue;
    const atParts = ref.split('@');
    const sha = atParts[1] || '';
    if (!/^[a-f0-9]{40}$/i.test(sha)) {
      errors.push(`Action non épinglée par SHA 40 caractères : "${ref}".`);
    }
  }

  if (parsed) {
    if (!parsed.permissions) {
      errors.push('Bloc permissions: explicite manquant au niveau du workflow.');
    }
    if (!parsed.jobs || typeof parsed.jobs !== 'object') {
      errors.push('Aucun job défini dans le workflow.');
    }
  }

  let engine: WorkflowValidationResult['engine'] = 'js-yaml-structural';
  if (await commandExists('actionlint')) {
    engine = 'actionlint+js-yaml';
    const tmpDir = await fs.mkdtemp(path.join(getPreviewsDir(), 'actionlint-')).catch(async () => {
      const os = await import('node:os');
      return fs.mkdtemp(path.join(os.tmpdir(), 'actionlint-'));
    });
    const wfTmp = path.join(tmpDir, 'ci-cd.yml');
    try {
      await fs.writeFile(wfTmp, workflowYaml, 'utf-8');
      await execFileAsync('actionlint', ['-no-color', wfTmp], { timeout: 10000 });
    } catch (err: unknown) {
      const e = err as { stdout?: string; stderr?: string; message?: string };
      const detail = (e.stdout || e.stderr || e.message || 'erreur actionlint').trim();
      for (const line of detail.split('\n').filter(Boolean).slice(0, 6)) {
        errors.push(`actionlint: ${line}`);
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  } else {
    warnings.push('Binaire actionlint absent sur cet hôte — validation YAML structurelle + règles SecOps appliquée.');
  }

  return { valid: errors.length === 0, engine, errors, warnings };
}

export function generateCiCdWorkflowYaml(opts: WorkflowGenerationOptions): string {
  const slug = sanitizeSlug(opts.slug);
  const templateId = opts.templateId || 'nestjs-node';
  const branch = assertSafeRef(opts.branch || 'main');
  const port = Math.min(65535, Math.max(80, Number(opts.port) || 3000));
  const healthPath = SAFE_HEALTH_PATH_REGEX.test(opts.healthPath || '/health')
    ? opts.healthPath || '/health'
    : '/health';
  const baseDomain = SAFE_DOMAIN_REGEX.test(opts.domain.toLowerCase())
    ? opts.domain.toLowerCase()
    : 'app.alger.dz';
  const previewDomainBase =
    opts.previewDomainBase && SAFE_DOMAIN_REGEX.test(opts.previewDomainBase.toLowerCase())
      ? opts.previewDomainBase.toLowerCase()
      : baseDomain;

  const codeqlLang = getCodeQlLanguageForTemplate(templateId);

  let testSteps = '';
  if (templateId === 'laravel-php') {
    testSteps = `      - name: Setup PHP 8.5
        uses: ${PINNED_GITHUB_ACTIONS.setupPhp}
        with:
          php-version: "8.5"
          extensions: pdo_mysql, pdo_pgsql, sqlite3, pdo_sqlite, redis, mbstring, xml, bcmath, intl, zip
          coverage: none

      - name: Setup Node.js 26 LTS
        uses: ${PINNED_GITHUB_ACTIONS.setupNode}
        with:
          node-version: "26"

      - name: Install Composer & NPM dependencies
        run: |
          composer install --no-interaction --prefer-dist --optimize-autoloader
          if [ -f .env.example ] && [ ! -f .env ]; then cp .env.example .env; fi
          php artisan key:generate --force
          if [ -f package.json ]; then
            if [ -f package-lock.json ]; then npm ci; else npm install; fi
            npm run build
          fi

      - name: Lint (Laravel Pint) & PHPUnit 12 Tests
        run: |
          if [ -f vendor/bin/pint ]; then ./vendor/bin/pint --test; fi
          php artisan test`;
  } else if (templateId === 'nestjs-node') {
    testSteps = `      - name: Setup Node.js 26 LTS
        uses: ${PINNED_GITHUB_ACTIONS.setupNode}
        with:
          node-version: "26"

      - name: Install dependencies & Prisma generate
        run: |
          if [ -f package-lock.json ]; then npm ci; else npm install; fi
          if [ -f prisma/schema.prisma ]; then npx prisma generate; fi

      - name: Lint, Typecheck, Build & Tests
        run: |
          npm run lint --if-present
          npx tsc --noEmit
          npm run build
          npm test`;
  } else if (templateId === 'nextjs-node') {
    testSteps = `      - name: Setup Node.js 26 LTS
        uses: ${PINNED_GITHUB_ACTIONS.setupNode}
        with:
          node-version: "26"

      - name: Install dependencies
        run: |
          if [ -f package-lock.json ]; then npm ci; else npm install; fi

      - name: Lint, Typecheck, Build & Tests
        run: |
          npm run lint --if-present
          npx tsc --noEmit
          npm run build
          npm test`;
  } else if (
    templateId === 'react-vite' ||
    templateId === 'vue-vite' ||
    templateId === 'angular-spa' ||
    templateId === 'react-native'
  ) {
    testSteps = `      - name: Setup Node.js 26 LTS
        uses: ${PINNED_GITHUB_ACTIONS.setupNode}
        with:
          node-version: "26"

      - name: Install dependencies
        run: |
          if [ -f package-lock.json ]; then npm ci; else npm install; fi

      - name: Lint, Typecheck, Build & Tests
        run: |
          npm run lint --if-present
          npm run build
          npm test --if-present`;
  } else if (templateId === 'python-fastapi') {
    testSteps = `      - name: Setup Python 3.15
        uses: ${PINNED_GITHUB_ACTIONS.setupPython}
        with:
          python-version: "3.15"

      - name: Install dependencies & Linters
        run: |
          python -m pip install --upgrade pip
          pip install -r requirements.txt

      - name: Ruff Lint & Pytest
        run: |
          ruff check .
          pytest -q`;
  } else if (templateId === 'go-microservice') {
    testSteps = `      - name: Setup Go 1.27
        uses: ${PINNED_GITHUB_ACTIONS.setupGo}
        with:
          go-version: "1.27"

      - name: Vet, Build & Test Go
        run: |
          go vet ./...
          go test -race ./...
          go build ./...`;
  } else if (templateId === 'java-springboot') {
    testSteps = `      - name: Setup Java 25 LTS (Temurin)
        uses: ${PINNED_GITHUB_ACTIONS.setupJava}
        with:
          distribution: "temurin"
          java-version: "25"

      - name: Maven Test & Package
        run: mvn -B verify`;
  } else {
    testSteps = `      - name: Validate Docker Compose Manifest
        run: docker compose -f docker-compose.yml config -q`;
  }

  const codeqlJob = codeqlLang
    ? `
  codeql-sast:
    if: github.event.action != 'closed'
    name: Analyse SAST CodeQL (${codeqlLang})
    runs-on: ubuntu-latest
    permissions:
      actions: read
      contents: read
      security-events: write
    steps:
      - name: Checkout source
        uses: ${PINNED_GITHUB_ACTIONS.checkout}

      # Note licence : CodeQL / GHAS est gratuit sur dépôts publics ; sur dépôt privé, GitHub Code Security / GHAS est requis.
      - name: Initialize CodeQL
        uses: ${PINNED_GITHUB_ACTIONS.codeqlInit}
        with:
          languages: ${codeqlLang}

      - name: Perform CodeQL Analysis
        uses: ${PINNED_GITHUB_ACTIONS.codeqlAnalyze}
        continue-on-error: true
`
    : `
  # Note CodeQL : le langage de ce template (${templateId}) n'est pas supporté nativement par GitHub CodeQL.
`;

  const prodBranch = branch === 'develop' ? 'main' : branch;
  const pushBranches = Array.from(new Set([prodBranch, 'develop']));
  const pushBranchListYaml = pushBranches.map((b) => `      - "${b}"`).join('\n');

  return `# Pipeline CI/CD, Sécurité SecOps & Previews automatisé — Généré par SecOps & Git Sync (Wilaya d'Alger)
name: CI-CD & PR Previews (${slug})

on:
  push:
    branches:
${pushBranchListYaml}
  pull_request:
    branches:
${pushBranchListYaml}
    types: [opened, synchronize, reopened, closed]
  workflow_dispatch:

permissions:
  contents: read
  security-events: write
  packages: write
  pull-requests: write

concurrency:
  group: \${{ github.workflow }}-\${{ github.ref }}
  cancel-in-progress: true

env:
  APP_SLUG: "${slug}"
  APP_PORT: "${port}"
  HEALTH_PATH: "${healthPath}"

jobs:
  qualite-et-tests:
    if: github.event.action != 'closed'
    name: Qualité, Lint & Tests (${templateId})
    runs-on: ubuntu-latest
    permissions:
      contents: read
    steps:
      - name: Checkout source
        uses: ${PINNED_GITHUB_ACTIONS.checkout}

${testSteps}

  gitleaks-secret-scan:
    if: github.event.action != 'closed'
    name: Détection de Secrets (Gitleaks)
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
    steps:
      - name: Checkout full history
        uses: ${PINNED_GITHUB_ACTIONS.checkout}
        with:
          fetch-depth: 0

      # Note licence : Gitleaks-action requiert GITLEAKS_LICENSE pour les dépôts d'organisation GitHub.
      - name: Scan secrets with Gitleaks
        uses: ${PINNED_GITHUB_ACTIONS.gitleaks}
        env:
          GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}
          GITLEAKS_LICENSE: \${{ secrets.GITLEAKS_LICENSE }}

  trivy-fs-and-sbom:
    if: github.event.action != 'closed'
    name: Vulnérabilités FS & SBOM CycloneDX (Trivy)
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
    steps:
      - name: Checkout source
        uses: ${PINNED_GITHUB_ACTIONS.checkout}

      - name: Trivy Filesystem Scan (CRITICAL/HIGH)
        uses: ${PINNED_GITHUB_ACTIONS.trivy}
        with:
          scan-type: fs
          scan-ref: .
          severity: CRITICAL,HIGH
          exit-code: "1"
          ignore-unfixed: true

      - name: Générer SBOM CycloneDX
        uses: ${PINNED_GITHUB_ACTIONS.trivy}
        with:
          scan-type: fs
          scan-ref: .
          format: cyclonedx
          output: sbom-cyclonedx.json

      - name: Archiver SBOM CycloneDX
        uses: ${PINNED_GITHUB_ACTIONS.uploadArtifact}
        with:
          name: sbom-cyclonedx-${slug}
          path: sbom-cyclonedx.json
          retention-days: 30
${codeqlJob}
  docker-build:
    if: github.event.action != 'closed'
    name: Build Docker Multi-Stage & Scan Image
    needs: [qualite-et-tests, gitleaks-secret-scan, trivy-fs-and-sbom]
    runs-on: ubuntu-latest
    permissions:
      contents: read
      packages: write
      security-events: write
    env:
      HAS_GH_TOKEN: \${{ github.token != '' }}
    steps:
      - name: Checkout source
        uses: ${PINNED_GITHUB_ACTIONS.checkout}

      - name: Setup QEMU & Docker Buildx
        uses: ${PINNED_GITHUB_ACTIONS.dockerSetupQemu}

      - name: Setup Docker Buildx
        uses: ${PINNED_GITHUB_ACTIONS.dockerSetupBuildx}

      - name: Log in to GitHub Container Registry
        if: github.event_name == 'push' && env.HAS_GH_TOKEN == 'true'
        uses: ${PINNED_GITHUB_ACTIONS.dockerLogin}
        with:
          registry: ghcr.io
          username: \${{ github.actor }}
          password: \${{ github.token }}

      - name: Build & Push Docker image
        uses: ${PINNED_GITHUB_ACTIONS.dockerBuildPush}
        with:
          context: .
          push: \${{ github.event_name == 'push' && (github.ref == 'refs/heads/${prodBranch}' || github.ref == 'refs/heads/develop') }}
          load: \${{ github.event_name != 'push' || (github.ref != 'refs/heads/${prodBranch}' && github.ref != 'refs/heads/develop') }}
          tags: |
            ghcr.io/\${{ github.repository }}:\${{ github.sha }}
            ghcr.io/\${{ github.repository }}:\${{ github.ref == 'refs/heads/${prodBranch}' && 'latest' || 'staging' }}
          cache-from: type=gha
          cache-to: type=gha,mode=max

      - name: Scan Image Conteneur (Trivy CRITICAL)
        if: github.event_name != 'push' || (github.ref != 'refs/heads/${prodBranch}' && github.ref != 'refs/heads/develop')
        uses: ${PINNED_GITHUB_ACTIONS.trivy}
        with:
          scan-type: image
          image-ref: ghcr.io/\${{ github.repository }}:\${{ github.sha }}
          severity: CRITICAL
          exit-code: "1"
          ignore-unfixed: true

  deploy-preview:
    if: github.event_name == 'pull_request' && github.event.action != 'closed'
    name: Déploiement Preview PR
    needs: docker-build
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
    env:
      HAS_SECOPS_WEBHOOK: \${{ secrets.SECOPS_WEBHOOK_URL != '' && secrets.SECOPS_WEBHOOK_SECRET != '' }}
      HAS_PREVIEW_SSH: \${{ secrets.PREVIEW_SSH_HOST != '' && secrets.PREVIEW_SSH_KEY != '' }}
    environment:
      name: preview-pr-\${{ github.event.pull_request.number }}
      url: https://pr-\${{ github.event.pull_request.number }}.${previewDomainBase}
    steps:
      - name: Checkout source
        uses: ${PINNED_GITHUB_ACTIONS.checkout}

      - name: Notifier orchestrateur SecOps (création environnement Preview)
        if: env.HAS_SECOPS_WEBHOOK == 'true'
        env:
          WEBHOOK_URL: \${{ secrets.SECOPS_WEBHOOK_URL }}
          WEBHOOK_SECRET: \${{ secrets.SECOPS_WEBHOOK_SECRET }}
        run: |
          PAYLOAD=$(cat <<'JSON'
          {
            "action": "synchronize",
            "number": \${{ github.event.pull_request.number }},
            "repository": { "full_name": "\${{ github.repository }}" },
            "pull_request": {
              "number": \${{ github.event.pull_request.number }},
              "head": {
                "ref": "\${{ github.head_ref }}",
                "sha": "\${{ github.event.pull_request.head.sha }}"
              }
            }
          }
          JSON
          )
          SIG=$(printf '%s' "$PAYLOAD" | openssl dgst -sha256 -hmac "$WEBHOOK_SECRET" | sed 's/^.* //')
          curl -fsS -X POST "$WEBHOOK_URL" \\
            -H "Content-Type: application/json" \\
            -H "X-GitHub-Event: pull_request" \\
            -H "X-Hub-Signature-256: sha256=$SIG" \\
            -d "$PAYLOAD"

      - name: Déploiement SSH direct si configuré (PREVIEW_SSH_HOST)
        if: env.HAS_PREVIEW_SSH == 'true'
        env:
          PR_NUM: \${{ github.event.pull_request.number }}
          PREVIEW_DOMAIN: pr-\${{ github.event.pull_request.number }}.${previewDomainBase}
          SSH_HOST: \${{ secrets.PREVIEW_SSH_HOST }}
          SSH_PORT: \${{ secrets.PREVIEW_SSH_PORT || '22' }}
          SSH_USER: \${{ secrets.PREVIEW_SSH_USER || 'deploy' }}
          SSH_KEY: \${{ secrets.PREVIEW_SSH_KEY }}
          SSH_KNOWN_HOSTS: \${{ secrets.PREVIEW_SSH_KNOWN_HOSTS }}
        run: |
          if [ -z "$SSH_KNOWN_HOSTS" ]; then
            echo "::error::Secret PREVIEW_SSH_KNOWN_HOSTS requis pour vérifier l'empreinte SSH de l'hôte."
            exit 1
          fi
          install -m 700 -d ~/.ssh
          printf '%s\\n' "$SSH_KEY" > ~/.ssh/deploy_ed25519
          chmod 600 ~/.ssh/deploy_ed25519
          printf '%s\\n' "$SSH_KNOWN_HOSTS" > ~/.ssh/known_hosts
          chmod 644 ~/.ssh/known_hosts
          SSH_OPTS="-i ~/.ssh/deploy_ed25519 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=~/.ssh/known_hosts -p $SSH_PORT"
          REMOTE_DIR="/opt/secops-apps/pr-\${PR_NUM}-${slug}"
          ssh $SSH_OPTS "\${SSH_USER}@\${SSH_HOST}" "mkdir -p $REMOTE_DIR"
          tar --exclude=.git --exclude=node_modules --exclude=vendor -czf - . | ssh $SSH_OPTS "\${SSH_USER}@\${SSH_HOST}" "tar -xzf - -C $REMOTE_DIR && cd $REMOTE_DIR && docker compose -p pr-\${PR_NUM}-${slug} up -d --build"

  cleanup-preview:
    if: github.event_name == 'pull_request' && github.event.action == 'closed'
    name: Nettoyage Preview PR fermée
    runs-on: ubuntu-latest
    permissions:
      contents: read
    env:
      HAS_SECOPS_WEBHOOK: \${{ secrets.SECOPS_WEBHOOK_URL != '' && secrets.SECOPS_WEBHOOK_SECRET != '' }}
    steps:
      - name: Supprimer Preview PR via Webhook SecOps
        if: env.HAS_SECOPS_WEBHOOK == 'true'
        env:
          WEBHOOK_URL: \${{ secrets.SECOPS_WEBHOOK_URL }}
          WEBHOOK_SECRET: \${{ secrets.SECOPS_WEBHOOK_SECRET }}
        run: |
          PAYLOAD='{"action":"closed","number":\${{ github.event.pull_request.number }},"repository":{"full_name":"\${{ github.repository }}"},"pull_request":{"number":\${{ github.event.pull_request.number }},"head":{"ref":"\${{ github.head_ref }}","sha":"\${{ github.event.pull_request.head.sha }}"}}}'
          SIG=$(printf '%s' "$PAYLOAD" | openssl dgst -sha256 -hmac "$WEBHOOK_SECRET" | sed 's/^.* //')
          curl -fsS -X POST "$WEBHOOK_URL" \\
            -H "Content-Type: application/json" \\
            -H "X-GitHub-Event: pull_request" \\
            -H "X-Hub-Signature-256: sha256=$SIG" \\
            -d "$PAYLOAD"

  deploy-staging:
    if: github.event_name == 'push' && github.ref == 'refs/heads/develop'
    name: Déploiement Staging (staging.${baseDomain})
    needs: docker-build
    runs-on: ubuntu-latest
    permissions:
      contents: read
    env:
      HAS_STAGING_SSH: \${{ secrets.STAGING_SSH_HOST != '' && secrets.STAGING_SSH_KEY != '' }}
      HAS_SECOPS_WEBHOOK: \${{ secrets.SECOPS_WEBHOOK_URL != '' && secrets.SECOPS_WEBHOOK_SECRET != '' }}
    environment:
      name: staging
      url: https://staging.${baseDomain}
    steps:
      - name: Checkout source
        uses: ${PINNED_GITHUB_ACTIONS.checkout}

      - name: Déploiement SSH Staging si configuré
        if: env.HAS_STAGING_SSH == 'true'
        env:
          SSH_HOST: \${{ secrets.STAGING_SSH_HOST }}
          SSH_PORT: \${{ secrets.STAGING_SSH_PORT || '22' }}
          SSH_USER: \${{ secrets.STAGING_SSH_USER || 'deploy' }}
          SSH_KEY: \${{ secrets.STAGING_SSH_KEY }}
          SSH_KNOWN_HOSTS: \${{ secrets.STAGING_SSH_KNOWN_HOSTS }}
        run: |
          if [ -z "$SSH_KNOWN_HOSTS" ]; then
            echo "::error::Secret STAGING_SSH_KNOWN_HOSTS requis pour vérifier l'empreinte SSH de staging."
            exit 1
          fi
          install -m 700 -d ~/.ssh
          printf '%s\\n' "$SSH_KEY" > ~/.ssh/staging_ed25519
          chmod 600 ~/.ssh/staging_ed25519
          printf '%s\\n' "$SSH_KNOWN_HOSTS" > ~/.ssh/known_hosts
          chmod 644 ~/.ssh/known_hosts
          SSH_OPTS="-i ~/.ssh/staging_ed25519 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=~/.ssh/known_hosts -p $SSH_PORT"
          REMOTE_DIR="/opt/secops-apps/staging-${slug}"
          ssh $SSH_OPTS "\${SSH_USER}@\${SSH_HOST}" "mkdir -p '$REMOTE_DIR'"
          tar --exclude=.git --exclude=node_modules --exclude=vendor -czf - . | ssh $SSH_OPTS "\${SSH_USER}@\${SSH_HOST}" "tar -xzf - -C '$REMOTE_DIR' && cd '$REMOTE_DIR' && docker compose -p 'staging-${slug}' up -d --build"

  deploy-production:
    if: github.event_name == 'push' && github.ref == 'refs/heads/${prodBranch}'
    name: Déploiement Blue/Green Production (${baseDomain})
    needs: docker-build
    runs-on: ubuntu-latest
    permissions:
      contents: read
    env:
      HAS_PROD_SSH: \${{ secrets.PROD_SSH_HOST != '' && secrets.PROD_SSH_KEY != '' }}
      HAS_SECOPS_WEBHOOK: \${{ secrets.SECOPS_WEBHOOK_URL != '' && secrets.SECOPS_WEBHOOK_SECRET != '' }}
    environment:
      name: production
      url: https://${baseDomain}
    steps:
      - name: Checkout source
        uses: ${PINNED_GITHUB_ACTIONS.checkout}

      - name: Déploiement SSH Production + Healthcheck & Rollback
        if: env.HAS_PROD_SSH == 'true'
        env:
          SSH_HOST: \${{ secrets.PROD_SSH_HOST }}
          SSH_PORT: \${{ secrets.PROD_SSH_PORT || '22' }}
          SSH_USER: \${{ secrets.PROD_SSH_USER || 'deploy' }}
          SSH_KEY: \${{ secrets.PROD_SSH_KEY }}
          SSH_KNOWN_HOSTS: \${{ secrets.PROD_SSH_KNOWN_HOSTS }}
        run: |
          if [ -z "$SSH_KNOWN_HOSTS" ]; then
            echo "::error::Secret PROD_SSH_KNOWN_HOSTS requis pour vérifier l'empreinte SSH de production."
            exit 1
          fi
          install -m 700 -d ~/.ssh
          printf '%s\\n' "$SSH_KEY" > ~/.ssh/prod_ed25519
          chmod 600 ~/.ssh/prod_ed25519
          printf '%s\\n' "$SSH_KNOWN_HOSTS" > ~/.ssh/known_hosts
          chmod 644 ~/.ssh/known_hosts
          SSH_OPTS="-i ~/.ssh/prod_ed25519 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=~/.ssh/known_hosts -p $SSH_PORT"
          REMOTE_DIR="/opt/secops-apps/${slug}"
          ssh $SSH_OPTS "\${SSH_USER}@\${SSH_HOST}" "mkdir -p '$REMOTE_DIR' && cd '$REMOTE_DIR' && if [ -f docker-compose.yml ]; then cp docker-compose.yml docker-compose.rollback.yml; fi && : > .rollback-images && for cid in \$(docker compose -p '${slug}' ps -q 2>/dev/null); do img_id=\$(docker inspect -f '{{.Image}}' \"\$cid\" 2>/dev/null || true); img_ref=\$(docker inspect -f '{{.Config.Image}}' \"\$cid\" 2>/dev/null || true); if [ -n \"\$img_id\" ] && [ -n \"\$img_ref\" ]; then printf '%s|%s\\n' \"\$img_ref\" \"\$img_id\" >> .rollback-images; fi; done"
          tar --exclude=.git --exclude=node_modules --exclude=vendor -czf - . | ssh $SSH_OPTS "\${SSH_USER}@\${SSH_HOST}" "
            set -e
            tar -xzf - -C '$REMOTE_DIR'
            cd '$REMOTE_DIR'
            rollback_release() {
              echo '::error::Déploiement/Healthcheck production en échec — rollback automatique.'
              if [ -s .rollback-images ]; then
                while IFS='|' read -r img_ref img_id; do
                  [ -n \"\$img_ref\" ] && [ -n \"\$img_id\" ] && docker tag \"\$img_id\" \"\$img_ref\" 2>/dev/null || true
                done < .rollback-images
              fi
              if [ -f docker-compose.rollback.yml ]; then
                cp docker-compose.rollback.yml docker-compose.yml
                docker compose -p '${slug}' up -d --no-build --remove-orphans || docker compose -p '${slug}' down --remove-orphans
              else
                docker compose -p '${slug}' down --remove-orphans
              fi
            }
            if ! docker compose -p '${slug}' up -d --build; then
              rollback_release
              exit 1
            fi
            HEALTH_OK=0
            for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
              if curl -fsS --max-time 5 'http://127.0.0.1:${port}${healthPath}' >/dev/null; then
                HEALTH_OK=1
                break
              fi
              sleep 3
            done
            if [ \"\$HEALTH_OK\" -ne 1 ]; then
              rollback_release
              exit 1
            fi
          "

      - name: Notifier SecOps de l'échec / rollback production
        if: failure() && env.HAS_PROD_SSH == 'true' && env.HAS_SECOPS_WEBHOOK == 'true'
        env:
          WEBHOOK_URL: \${{ secrets.SECOPS_WEBHOOK_URL }}
          WEBHOOK_SECRET: \${{ secrets.SECOPS_WEBHOOK_SECRET }}
        run: |
          PAYLOAD='{"event":"production_rollback","repository":{"full_name":"\${{ github.repository }}"},"sha":"\${{ github.sha }}","domain":"${baseDomain}"}'
          SIG=$(printf '%s' "$PAYLOAD" | openssl dgst -sha256 -hmac "$WEBHOOK_SECRET" | sed 's/^.* //')
          curl -fsS -X POST "$WEBHOOK_URL" \\
            -H "Content-Type: application/json" \\
            -H "X-GitHub-Event: deployment_status" \\
            -H "X-Hub-Signature-256: sha256=$SIG" \\
            -d "$PAYLOAD" || true
`;
}

export async function getRepoWorkflowState(repoId: string): Promise<{
  repoId: string;
  exists: boolean;
  filePath: string;
  yaml: string;
  detectedTemplate: string;
  detectedPort: number;
  detectedHealthPath: string;
}> {
  const { repo } = await getRepoInternalContext(repoId);
  const detected = await detectRepoStackHint(repo.localPath);
  const relPath = '.github/workflows/ci-cd.yml';
  let yaml = '';
  let exists = false;
  try {
    yaml = await readRepoFile(repoId, relPath);
    exists = true;
  } catch {
    yaml = '';
  }
  return {
    repoId,
    exists,
    filePath: relPath,
    yaml,
    detectedTemplate: detected.templateId,
    detectedPort: detected.port,
    detectedHealthPath: detected.healthPath,
  };
}

export async function generateWorkflowForRepo(input: {
  repoId: string;
  templateId?: string;
  domain?: string;
  port?: number;
  healthPath?: string;
  branch?: string;
  commitAndPush?: boolean;
}): Promise<{
  repoId: string;
  filePath: string;
  yaml: string;
  pushed: boolean;
  pushError?: string;
}> {
  const { repo } = await getRepoInternalContext(input.repoId);
  const detected = await detectRepoStackHint(repo.localPath);
  const deployments = await readJson<
    Array<{
      repoId: string;
      domain: string;
      appPort: number;
      healthPath: string;
      templateId: string | null;
      proxyEngine: 'nginx' | 'traefik';
    }>
  >(getDeploymentsFile(), []);
  const linkedDep = deployments.find((d) => d.repoId === input.repoId);

  const slug = sanitizeSlug(linkedDep?.domain?.split('.')[0] || repo.name);
  const domain = input.domain?.trim() || linkedDep?.domain || `${slug}.alger.dz`;
  const templateId = input.templateId || linkedDep?.templateId || detected.templateId;
  const port = input.port || linkedDep?.appPort || detected.port;
  const healthPath = input.healthPath || linkedDep?.healthPath || detected.healthPath;
  const branch = input.branch || repo.branch || 'main';

  const yaml = generateCiCdWorkflowYaml({
    templateId,
    slug,
    domain,
    port,
    healthPath,
    proxyEngine: linkedDep?.proxyEngine || 'nginx',
    branch,
    previewDomainBase: domain,
  });

  const relPath = '.github/workflows/ci-cd.yml';
  await writeRepoFile(input.repoId, relPath, yaml);

  let pushed = false;
  let pushError: string | undefined;
  if (input.commitAndPush) {
    const pushRes = await commitAndPushWorkspace(
      input.repoId,
      `ci: workflow GitHub Actions (${templateId}) & environnements de preview PR`
    );
    pushed = pushRes.pushed;
    pushError = pushRes.error;
  }

  return { repoId: input.repoId, filePath: relPath, yaml, pushed, pushError };
}

export async function listGithubWorkflowRuns(repoId: string): Promise<{
  githubConnected: boolean;
  ownerRepo: string | null;
  workflows: GithubWorkflowFileInfo[];
  runs: GithubActionRunInfo[];
  error?: string;
}> {
  const { repo, token } = await getRepoInternalContext(repoId);
  if (!repo.githubOwnerRepo) {
    return {
      githubConnected: false,
      ownerRepo: null,
      workflows: [],
      runs: [],
      error: 'Dépôt sandbox local : liez ou publiez ce dépôt sur GitHub pour suivre les exécutions GitHub Actions.',
    };
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'SecOps-Git-Sync-Wilaya-Alger',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const [wfRes, runsRes] = await Promise.all([
    fetch(`https://api.github.com/repos/${repo.githubOwnerRepo}/actions/workflows`, {
      headers,
      signal: AbortSignal.timeout(7000),
    }).catch(() => null),
    fetch(`https://api.github.com/repos/${repo.githubOwnerRepo}/actions/runs?per_page=15`, {
      headers,
      signal: AbortSignal.timeout(7000),
    }).catch(() => null),
  ]);

  if (!runsRes) {
    return {
      githubConnected: true,
      ownerRepo: repo.githubOwnerRepo,
      workflows: [],
      runs: [],
      error: 'API GitHub inaccessible depuis le serveur.',
    };
  }

  if (!runsRes.ok) {
    const payload = (await runsRes.json().catch(() => ({}))) as { message?: string };
    return {
      githubConnected: true,
      ownerRepo: repo.githubOwnerRepo,
      workflows: [],
      runs: [],
      error: `GitHub Actions HTTP ${runsRes.status} : ${payload.message || 'Vérifiez le jeton PAT (scope repo / actions).'}`,
    };
  }

  const wfData = wfRes?.ok
    ? ((await wfRes.json().catch(() => ({ workflows: [] }))) as {
        workflows?: Array<{
          id: number;
          name: string;
          path: string;
          state: string;
          html_url: string;
        }>;
      })
    : { workflows: [] };

  const runsData = (await runsRes.json().catch(() => ({ workflow_runs: [] }))) as {
    workflow_runs?: Array<{
      id: number;
      name?: string;
      path?: string;
      event?: string;
      head_branch?: string;
      head_sha?: string;
      status?: string;
      conclusion?: string | null;
      html_url?: string;
      created_at?: string;
      updated_at?: string;
      actor?: { login?: string };
    }>;
  };

  return {
    githubConnected: true,
    ownerRepo: repo.githubOwnerRepo,
    workflows: (wfData.workflows || []).map((w) => ({
      id: w.id,
      name: w.name,
      path: w.path,
      state: w.state,
      htmlUrl: w.html_url,
    })),
    runs: (runsData.workflow_runs || []).map((r) => ({
      id: r.id,
      name: r.name || 'CI/CD Pipeline',
      workflowPath: r.path || '.github/workflows/ci-cd.yml',
      event: r.event || 'push',
      headBranch: r.head_branch || 'main',
      headSha: (r.head_sha || '').slice(0, 7),
      status: r.status || 'unknown',
      conclusion: r.conclusion ?? null,
      htmlUrl: r.html_url || `https://github.com/${repo.githubOwnerRepo}/actions`,
      actor: r.actor?.login || 'github',
      createdAt: r.created_at || new Date().toISOString(),
      updatedAt: r.updated_at || new Date().toISOString(),
    })),
  };
}

export async function dispatchGithubWorkflow(
  repoId: string,
  workflowFile = 'ci-cd.yml',
  ref?: string
): Promise<{ ok: boolean; message: string }> {
  const { repo, token } = await getRepoInternalContext(repoId);
  if (!repo.githubOwnerRepo) {
    throw new Error('Dépôt non lié à GitHub.');
  }
  const effectiveToken = token;
  if (!effectiveToken) {
    throw new Error('Jeton PAT GitHub requis (scope repo/workflow) pour déclencher un workflow.');
  }
  const safeWorkflow = path.posix.basename(workflowFile.trim() || 'ci-cd.yml');
  if (!/^[a-zA-Z0-9._-]+\.(yml|yaml)$/.test(safeWorkflow)) {
    throw new Error('Nom de fichier workflow invalide.');
  }
  const safeRef = assertSafeRef(ref || repo.branch || 'main');

  const res = await fetch(
    `https://api.github.com/repos/${repo.githubOwnerRepo}/actions/workflows/${encodeURIComponent(safeWorkflow)}/dispatches`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${effectiveToken}`,
        'Content-Type': 'application/json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'SecOps-Git-Sync-Wilaya-Alger',
      },
      body: JSON.stringify({ ref: safeRef }),
      signal: AbortSignal.timeout(7000),
    }
  );

  if (!res.ok) {
    const errPayload = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(
      `Échec déclenchement GitHub Actions (${res.status}) : ${errPayload.message || 'Vérifiez que workflow_dispatch est activé et poussé sur GitHub.'}`
    );
  }

  return {
    ok: true,
    message: `Workflow ${safeWorkflow} déclenché sur GitHub (${repo.githubOwnerRepo} @ ${safeRef}).`,
  };
}

// ============================================================================
// Real PR Preview Environments (Isolated Compose + Proxy Route + Healthcheck)
// ============================================================================

async function commandExists(bin: string): Promise<boolean> {
  return execFileAsync('which', [bin], { timeout: 2000 })
    .then(() => true)
    .catch(() => false);
}

function buildPreviewComposeYaml(opts: {
  composeProject: string;
  templateId: string;
  internalPort: number;
  previewPort: number;
  previewDomain: string;
  proxyEngine: 'nginx' | 'traefik';
  hasDockerfile: boolean;
}): string {
  const runtimeImage =
    opts.templateId === 'laravel-php'
      ? 'php:8.4-fpm-alpine'
      : opts.templateId === 'python-fastapi'
      ? 'python:3.15-slim'
      : opts.templateId === 'go-microservice'
      ? 'golang:1.27-alpine'
      : opts.templateId === 'java-springboot'
      ? 'eclipse-temurin:25-jre-alpine'
      : 'node:26-alpine';

  const buildSection = opts.hasDockerfile
    ? `    build:\n      context: .\n      dockerfile: Dockerfile`
    : `    image: ${runtimeImage}`;

  const traefikLabels =
    opts.proxyEngine === 'traefik'
      ? `    labels:
      - "traefik.enable=true"
      - "traefik.http.routers.${opts.composeProject}.rule=Host(\`${opts.previewDomain}\`)"
      - "traefik.http.routers.${opts.composeProject}.entrypoints=websecure"
      - "traefik.http.routers.${opts.composeProject}.tls=true"
      - "traefik.http.services.${opts.composeProject}.loadbalancer.server.port=${opts.internalPort}"`
      : '';

  return `# Environnement de Preview éphémère (${opts.previewDomain})
services:
  preview-app:
${buildSection}
    container_name: ${opts.composeProject}
    restart: unless-stopped
    env_file:
      - .env
    ports:
      - "127.0.0.1:${opts.previewPort}:${opts.internalPort}"
${traefikLabels ? traefikLabels + '\n' : ''}    networks:
      - preview_net

networks:
  preview_net:
    driver: bridge
`;
}

function buildPreviewNginxConfig(opts: {
  composeProject: string;
  previewDomain: string;
  previewPort: number;
}): string {
  return `# Reverse Proxy Nginx Preview PR — ${opts.previewDomain}
upstream ${opts.composeProject}_up {
    server 127.0.0.1:${opts.previewPort};
}

server {
    listen 80;
    server_name ${opts.previewDomain};

    add_header X-Robots-Tag "noindex, nofollow" always;
    add_header X-Preview-Environment "${opts.composeProject}" always;

    location / {
        proxy_pass http://${opts.composeProject}_up;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
`;
}

function buildPreviewTraefikConfig(opts: {
  composeProject: string;
  previewDomain: string;
  previewPort: number;
}): string {
  return `http:
  routers:
    ${opts.composeProject}:
      rule: "Host(\`${opts.previewDomain}\`)"
      service: ${opts.composeProject}
      entryPoints:
        - web
        - websecure
  services:
    ${opts.composeProject}:
      loadBalancer:
        servers:
          - url: "http://127.0.0.1:${opts.previewPort}"
`;
}

async function copyWorkspaceSnapshot(srcDir: string, destDir: string): Promise<void> {
  await fs.rm(destDir, { recursive: true, force: true });
  await fs.mkdir(destDir, { recursive: true });
  await fs.cp(srcDir, destDir, {
    recursive: true,
    filter: (src) => {
      const base = path.basename(src);
      return base !== '.git' && base !== 'node_modules' && base !== 'vendor' && base !== '.venv' && base !== '.env';
    },
  });
}

async function allocatePreviewPort(
  existing: PreviewEnvironmentRecord[],
  deployments: Array<{ appPort: number }>
): Promise<number> {
  const used = new Set<number>();
  for (const p of existing) used.add(p.previewPort);
  for (const d of deployments) {
    if (Number.isInteger(d.appPort)) {
      used.add(d.appPort);
      used.add(d.appPort + 100);
    }
  }
  for (let p = 4100; p <= 4950; p += 1) {
    if (!used.has(p)) return p;
  }
  return 4100 + Math.floor(Math.random() * 800);
}

export async function listPreviewEnvironments(repoId?: string): Promise<PreviewEnvironmentRecord[]> {
  const all = await readJson<PreviewEnvironmentRecord[]>(getPreviewsFile(), []);
  const sorted = [...all].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return repoId ? sorted.filter((p) => p.repoId === repoId) : sorted;
}

export async function deployPreviewEnvironment(input: {
  repoId: string;
  prNumber: number;
  branch?: string;
  commitSha?: string;
  nodeId?: string;
  domainBase?: string;
  proxyEngine?: 'nginx' | 'traefik';
}): Promise<PreviewEnvironmentRecord> {
  const prNumber = Number(input.prNumber);
  if (!Number.isInteger(prNumber) || prNumber < 1 || prNumber > 999999) {
    throw new Error('Numéro de Pull Request invalide (1–999999).');
  }
  if (!SAFE_ID_REGEX.test(input.repoId)) {
    throw new Error('Identifiant de dépôt invalide.');
  }

  const { repo, token } = await getRepoInternalContext(input.repoId);
  const deployments = await readJson<
    Array<{
      repoId: string;
      domain: string;
      appPort: number;
      containerPort?: number;
      healthPath: string;
      nodeId: string;
      proxyEngine: 'nginx' | 'traefik';
      templateId: string | null;
    }>
  >(getDeploymentsFile(), []);
  const linkedDep = deployments.find((d) => d.repoId === input.repoId);
  const detected = await detectRepoStackHint(repo.localPath);

  const branch = assertSafeRef(input.branch?.trim() || `pr-${prNumber}`);
  const commitSha = (input.commitSha || 'HEAD').replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'HEAD';
  const baseDomainRaw = (input.domainBase || linkedDep?.domain || `${sanitizeSlug(repo.name)}.alger.dz`)
    .trim()
    .toLowerCase();
  if (!SAFE_DOMAIN_REGEX.test(baseDomainRaw)) {
    throw new Error('Domaine de base invalide pour la preview.');
  }
  const previewDomain = `pr-${prNumber}.${baseDomainRaw}`;
  const previewUrl = `https://${previewDomain}`;
  const slug = sanitizeSlug(repo.name);
  const composeProject = `pr-${prNumber}-${slug}`.slice(0, 42).replace(/-+$/, '');
  const internalPort = linkedDep?.containerPort || detected.port || linkedDep?.appPort || 3000;
  const healthPath = linkedDep?.healthPath || detected.healthPath;
  const proxyEngine = input.proxyEngine || linkedDep?.proxyEngine || 'nginx';

  const nodes = await listServerNodes();
  const targetNode =
    nodes.find((n) => n.id === (input.nodeId || linkedDep?.nodeId)) || nodes[0];
  if (!targetNode) throw new Error('Aucun nœud cible disponible.');

  const existingList = await readJson<PreviewEnvironmentRecord[]>(getPreviewsFile(), []);
  const existingItem = existingList.find(
    (p) => p.repoId === input.repoId && p.prNumber === prNumber
  );
  const previewPort =
    existingItem?.previewPort || (await allocatePreviewPort(existingList, deployments));

  await fs.mkdir(getPreviewsDir(), { recursive: true });
  const previewDir = path.resolve(getPreviewsDir(), composeProject);
  if (!previewDir.startsWith(getPreviewsDir() + path.sep)) {
    throw new Error('Chemin preview hors périmètre.');
  }

  const logs: string[] = [];
  let sourceFetchedFromRemote = false;

  // Attempt isolated git clone of the PR branch if repo has origin; fallback to workspace copy
  if (!repo.isSandbox && repo.remoteUrl && input.branch) {
    try {
      await fs.rm(previewDir, { recursive: true, force: true });
      const cloneArgs = ['clone', '--depth', '1', '--branch', branch, repo.remoteUrl, previewDir];
      await execFileAsync('git', cloneArgs, {
        cwd: getPreviewsDir(),
        env: buildGitAuthEnv(process.env, token),
        timeout: 25000,
      });
      await fs.rm(path.join(previewDir, '.git'), { recursive: true, force: true });
      sourceFetchedFromRemote = true;
      logs.push(`Code de la branche "${branch}" cloné depuis GitHub.`);
    } catch {
      await copyWorkspaceSnapshot(repo.localPath, previewDir);
      logs.push(`Copie locale isolée du workspace utilisée (branche "${branch}").`);
    }
  } else {
    await copyWorkspaceSnapshot(repo.localPath, previewDir);
    logs.push(
      `Snapshot isolé préparé depuis ${repo.id} (branche cible : ${branch}).`
    );
  }
  void sourceFetchedFromRemote;

  const hasDockerfile = await fs
    .access(path.join(previewDir, 'Dockerfile'))
    .then(() => true)
    .catch(() => false);

  const composeYaml = buildPreviewComposeYaml({
    composeProject,
    templateId: linkedDep?.templateId || detected.templateId,
    internalPort,
    previewPort,
    previewDomain,
    proxyEngine,
    hasDockerfile,
  });
  await fs.writeFile(path.join(previewDir, 'docker-compose.preview.yml'), composeYaml, 'utf-8');

  const nginxConf = buildPreviewNginxConfig({ composeProject, previewDomain, previewPort });
  const traefikConf = buildPreviewTraefikConfig({ composeProject, previewDomain, previewPort });
  await fs.writeFile(
    path.join(previewDir, proxyEngine === 'nginx' ? 'nginx.preview.conf' : 'traefik.preview.yml'),
    proxyEngine === 'nginx' ? nginxConf : traefikConf,
    'utf-8'
  );

  // Materialize staging .env
  const runtimeVault = await materializeRuntimeEnvFile(input.repoId, 'staging');
  const vaultEnvText = await fs.readFile(runtimeVault.filePath, 'utf-8').catch(() => '');
  const envContent = [
    vaultEnvText.trim(),
    `APP_ENV=staging`,
    `PREVIEW_PR=${prNumber}`,
    `PREVIEW_BRANCH=${branch}`,
    `APP_DOMAIN=${previewDomain}`,
    `APP_URL=${previewUrl}`,
    `PORT=${internalPort}`,
  ]
    .filter(Boolean)
    .join('\n') + '\n';
  await fs.writeFile(path.join(previewDir, '.env'), envContent, { mode: 0o600 });
  logs.push(`Variables staging (${runtimeVault.count} secrets du coffre) injectées (.env chmod 600).`);

  // Register reverse proxy route in console
  let proxyRouteId = existingItem?.proxyRouteId || null;
  if (!proxyRouteId) {
    try {
      const route = await addProxyRoute({
        domain: previewDomain,
        upstream: `http://127.0.0.1:${previewPort}`,
        engine: proxyEngine,
        tlsEnabled: true,
        redirectHttps: false,
      });
      proxyRouteId = route.id;
      logs.push(`Route Reverse Proxy ${proxyEngine.toUpperCase()} enregistrée : ${previewDomain} → :${previewPort}`);
    } catch {
      // route already registered
    }
  }

  let executionMode: PreviewEnvironmentRecord['executionMode'] = 'workspace-ready';
  let status: PreviewEnvironmentRecord['status'] = 'running';
  let healthHttpStatus: number | null = null;

  if (targetNode.authMethod === 'ed25519-key') {
    executionMode = 'remote-ssh';
    const remoteDir = `/opt/secops-apps/${composeProject}`;
    try {
      const synced = await syncWorkspaceOverSsh({
        nodeId: targetNode.id,
        localDir: previewDir,
        remoteDir,
        envContent,
      });
      logs.push(
        `SFTP SSH vers ${targetNode.sshUser}@${targetNode.wireguardIp || targetNode.host}:${remoteDir} (${synced.bytesSent} octets)`
      );

      const upRes = await execRemoteSshCommand(
        targetNode.id,
        `cd ${shellQuote(remoteDir)} && docker compose -p ${shellQuote(composeProject)} -f docker-compose.preview.yml up -d --build`,
        120000
      );
      if (upRes.exitCode !== 0) {
        status = 'failed';
        logs.push(`Erreur Docker Compose distant (exit ${upRes.exitCode}) : ${upRes.stderr || upRes.stdout}`);
      } else {
        logs.push(`Conteneur preview démarré sur ${targetNode.name} (port 127.0.0.1:${previewPort}).`);

        // Push proxy vhost on remote node
        if (proxyEngine === 'nginx') {
          const remoteNginxPath = `/etc/nginx/conf.d/${composeProject}.conf`;
          await writeRemoteFileOverSsh({
            nodeId: targetNode.id,
            remotePath: remoteNginxPath,
            content: nginxConf,
            sudoFallback: true,
          });
          const reloadRes = await execRemoteSshCommand(
            targetNode.id,
            `sudo -n nginx -t && (sudo -n systemctl reload nginx || sudo -n nginx -s reload)`,
            15000
          );
          if (reloadRes.exitCode === 0) {
            logs.push(`Nginx rechargé avec succès (${remoteNginxPath}).`);
          } else {
            logs.push(`Avertissement reload Nginx : ${reloadRes.stderr || reloadRes.stdout}`);
          }
        } else {
          const remoteTraefikPath = `/etc/traefik/dynamic/${composeProject}.yml`;
          await writeRemoteFileOverSsh({
            nodeId: targetNode.id,
            remotePath: remoteTraefikPath,
            content: traefikConf,
            sudoFallback: true,
          });
          logs.push(`Route dynamique Traefik écrite (${remoteTraefikPath}).`);
        }

        // Real /health probe on remote container
        const hc = await execRemoteSshCommand(
          targetNode.id,
          `sleep 2; code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 ${shellQuote(`http://127.0.0.1:${previewPort}${healthPath}`)} || echo "000"); echo "HTTP_CODE=$code"`,
          15000
        );
        const m = hc.stdout.match(/HTTP_CODE=(\d{3})/);
        healthHttpStatus = m ? Number(m[1]) : null;
        if (healthHttpStatus && healthHttpStatus >= 200 && healthHttpStatus < 400) {
          status = 'healthy';
          logs.push(`Healthcheck réel réussi : http://127.0.0.1:${previewPort}${healthPath} → HTTP ${healthHttpStatus}`);
        } else {
          status = 'degraded';
          logs.push(
            `Healthcheck HTTP ${healthHttpStatus ?? '000'} sur :${previewPort}${healthPath} (vérifiez les logs du conteneur).`
          );
        }
      }
    } catch (err) {
      status = 'failed';
      logs.push(
        `Échec SSH vers ${targetNode.name} : ${err instanceof Error ? err.message : 'Erreur connexion SSH'}`
      );
    }
  } else {
    // Local host execution: run real docker compose if installed locally
    const [hasDocker, hasNginx] = await Promise.all([
      commandExists('docker'),
      commandExists('nginx'),
    ]);
    if (hasDocker) {
      executionMode = 'local-docker';
      try {
        await execFileAsync(
          'docker',
          ['compose', '-p', composeProject, '-f', 'docker-compose.preview.yml', 'up', '-d', '--build'],
          { cwd: previewDir, timeout: 120000 }
        );
        logs.push(`Docker Compose local exécuté (${composeProject} sur 127.0.0.1:${previewPort}).`);

        try {
          const probeRes = await fetch(`http://127.0.0.1:${previewPort}${healthPath}`, {
            signal: AbortSignal.timeout(4000),
          });
          healthHttpStatus = probeRes.status;
          status = probeRes.ok ? 'healthy' : 'degraded';
          logs.push(`Sonde /health locale : HTTP ${probeRes.status}`);
        } catch (err) {
          status = 'degraded';
          logs.push(
            `Sonde /health en attente : ${err instanceof Error ? err.message : 'conteneur en démarrage'}`
          );
        }

        if (hasNginx && proxyEngine === 'nginx') {
          try {
            await fs.writeFile(`/etc/nginx/conf.d/${composeProject}.conf`, nginxConf, 'utf-8');
            await execFileAsync('nginx', ['-t'], { timeout: 5000 });
            logs.push(`Configuration Nginx locale validée.`);
          } catch {
            logs.push(`Config Nginx générée dans ${previewDir}/nginx.preview.conf (écriture système root requise).`);
          }
        }
      } catch (err) {
        status = 'failed';
        logs.push(
          `Erreur Docker Compose local : ${err instanceof Error ? err.message : 'Échec exécution'}`
        );
      }
    } else {
      executionMode = 'workspace-ready';
      status = 'running';
      logs.push(
        `Workspace preview isolé & manifestes (Compose + Nginx/Traefik + .env) prêts sur le contrôleur. Attachez un nœud Linux SSH avec Docker pour l’exécution conteneurisée distante.`
      );
    }
  }

  const now = new Date().toISOString();
  const record: PreviewEnvironmentRecord = {
    id: existingItem?.id || `prev-${crypto.randomBytes(4).toString('hex')}`,
    repoId: input.repoId,
    repoName: repo.name,
    prNumber,
    branch,
    commitSha,
    previewDomain,
    previewUrl,
    previewPort,
    healthPath,
    nodeId: targetNode.id,
    nodeName: targetNode.name,
    proxyEngine,
    proxyRouteId,
    composeProject,
    executionMode,
    status,
    healthHttpStatus,
    logs,
    createdAt: existingItem?.createdAt || now,
    updatedAt: now,
  };

  const next = [record, ...existingList.filter((p) => p.id !== record.id)];
  await writeJson(getPreviewsFile(), next);
  return record;
}

export async function probePreviewEnvironment(id: string): Promise<PreviewEnvironmentRecord> {
  const list = await readJson<PreviewEnvironmentRecord[]>(getPreviewsFile(), []);
  const item = list.find((p) => p.id === id);
  if (!item) throw new Error('Environnement de preview introuvable.');

  const node = await getServerNodeById(item.nodeId);
  const url = `http://127.0.0.1:${item.previewPort}${item.healthPath}`;

  if (node && node.authMethod === 'ed25519-key') {
    const res = await execRemoteSshCommand(
      node.id,
      `code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 ${shellQuote(url)} || echo "000"); echo "HTTP_CODE=$code"`,
      12000
    );
    const m = res.stdout.match(/HTTP_CODE=(\d{3})/);
    const code = m ? Number(m[1]) : 0;
    item.healthHttpStatus = code || null;
    item.status = code >= 200 && code < 400 ? 'healthy' : 'degraded';
    item.logs = [
      ...item.logs.slice(-8),
      `[${new Date().toLocaleTimeString('fr-FR')}] Sonde SSH ${url} → HTTP ${code || 'ERR'}`,
    ];
  } else {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
      item.healthHttpStatus = res.status;
      item.status = res.ok ? 'healthy' : 'degraded';
      item.logs = [
        ...item.logs.slice(-8),
        `[${new Date().toLocaleTimeString('fr-FR')}] Sonde locale ${url} → HTTP ${res.status}`,
      ];
    } catch (err) {
      item.healthHttpStatus = null;
      item.status = item.executionMode === 'workspace-ready' ? 'running' : 'degraded';
      item.logs = [
        ...item.logs.slice(-8),
        `[${new Date().toLocaleTimeString('fr-FR')}] Sonde ${url} : ${
          err instanceof Error ? err.message : 'non démarré'
        }`,
      ];
    }
  }

  item.updatedAt = new Date().toISOString();
  await writeJson(getPreviewsFile(), list);
  return item;
}

export async function destroyPreviewEnvironment(id: string): Promise<{ removedId: string }> {
  const list = await readJson<PreviewEnvironmentRecord[]>(getPreviewsFile(), []);
  const item = list.find((p) => p.id === id);
  if (!item) throw new Error('Environnement de preview introuvable.');

  const node = await getServerNodeById(item.nodeId);
  const remoteDir = `/opt/secops-apps/${item.composeProject}`;

  if (node && node.authMethod === 'ed25519-key') {
    const cleanupCmd = [
      `if [ -d ${shellQuote(remoteDir)} ]; then cd ${shellQuote(remoteDir)} && docker compose -p ${shellQuote(item.composeProject)} -f docker-compose.preview.yml down -v --remove-orphans || true; fi`,
      `rm -rf ${shellQuote(remoteDir)}`,
      item.proxyEngine === 'nginx'
        ? `(sudo -n rm -f ${shellQuote(`/etc/nginx/conf.d/${item.composeProject}.conf`)} && sudo -n nginx -t && (sudo -n systemctl reload nginx || sudo -n nginx -s reload)) || true`
        : `sudo -n rm -f ${shellQuote(`/etc/traefik/dynamic/${item.composeProject}.yml`)} || true`,
    ].join(' ; ');
    await execRemoteSshCommand(node.id, cleanupCmd, 45000).catch(() => {});
  } else if (await commandExists('docker')) {
    const previewDir = path.resolve(getPreviewsDir(), item.composeProject);
    await execFileAsync(
      'docker',
      ['compose', '-p', item.composeProject, '-f', 'docker-compose.preview.yml', 'down', '-v', '--remove-orphans'],
      { cwd: previewDir, timeout: 30000 }
    ).catch(() => {});
  }

  if (item.proxyRouteId) {
    await removeProxyRoute(item.proxyRouteId).catch(() => {});
  }

  const previewDir = path.resolve(getPreviewsDir(), item.composeProject);
  if (previewDir.startsWith(getPreviewsDir() + path.sep)) {
    await fs.rm(previewDir, { recursive: true, force: true }).catch(() => {});
  }

  await writeJson(
    getPreviewsFile(),
    list.filter((p) => p.id !== id)
  );
  return { removedId: id };
}

export async function destroyPreviewsForClosedPr(
  repoId: string,
  prNumber: number
): Promise<number> {
  const list = await readJson<PreviewEnvironmentRecord[]>(getPreviewsFile(), []);
  const targets = list.filter((p) => p.repoId === repoId && p.prNumber === prNumber);
  let removed = 0;
  for (const t of targets) {
    await destroyPreviewEnvironment(t.id);
    removed += 1;
  }
  return removed;
}
