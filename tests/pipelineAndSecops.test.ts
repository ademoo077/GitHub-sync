import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

describe('Phases 3, 4 & 6 — Modular Express App, RBAC, SecOps Gate & E2E Pipeline', () => {
  let tmpRoot = '';
  let server: http.Server;
  let baseUrl = '';
  let leadToken = '';
  let devToken = '';

  async function apiJson<T = Record<string, unknown>>(
    endpoint: string,
    opts: { method?: string; token?: string; body?: unknown } = {}
  ): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    const data = (text ? JSON.parse(text) : {}) as T;
    return { status: res.status, data };
  }

  before(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'secops-e2e-'));
    process.env.SECOPS_WORKSPACES_ROOT = tmpRoot;
    process.env.SECOPS_NO_LISTEN = '1';
    process.env.SESSION_SECRET = 'integration-test-session-secret-0123456789';
    process.env.VAULT_MASTER_KEY = 'integration-test-vault-master-key-012345';

    const { createApp } = await import('../server.ts');
    const app = await createApp({ attachFrontend: false, startSchedulers: false });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    // Bootstrap secops-lead account
    const setupRes = await apiJson<{ token: string }>('/api/auth/setup', {
      method: 'POST',
      body: { username: 'lead_alger', password: 'StrongPassword#2026' },
    });
    assert.equal(setupRes.status, 201);
    leadToken = setupRes.data.token;

    // Create backend-dev operator
    const devCreateRes = await apiJson('/api/auth/users', {
      method: 'POST',
      token: leadToken,
      body: {
        username: 'dev_alger',
        displayName: 'Dev Backend',
        password: 'DevPassword#2026',
        role: 'backend-dev',
      },
    });
    assert.equal(devCreateRes.status, 201);

    const devLoginRes = await apiJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: { username: 'dev_alger', password: 'DevPassword#2026' },
    });
    assert.equal(devLoginRes.status, 200);
    devToken = devLoginRes.data.token;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    delete process.env.SECOPS_WORKSPACES_ROOT;
    delete process.env.SECOPS_NO_LISTEN;
    if (tmpRoot) {
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('serves /api/health and enforces auth on protected endpoints', async () => {
    const health = await apiJson<{ ok: boolean }>('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);

    const unauth = await apiJson('/api/secops/overview');
    assert.equal(unauth.status, 401);
  });

  it('enforces RBAC: backend-dev cannot approve SecOps requests, mutate policy/waivers, or configure GitHub creds', async () => {
    // backend-dev creates request
    const createReq = await apiJson<{ request: { id: string; state: string } }>('/api/secops/requests', {
      method: 'POST',
      token: devToken,
      body: {
        projectName: 'api-taxe-alger',
        domain: 'taxe.alger.dz',
        templateId: 'nestjs-node',
        justification: 'Service fiscal Wilaya',
      },
    });
    assert.equal(createReq.status, 201);
    assert.equal(createReq.data.request.state, 'requested');
    const reqId = createReq.data.request.id;

    // backend-dev tries to self-approve -> 403
    const forbiddenApprove = await apiJson(`/api/secops/requests/${reqId}/transition`, {
      method: 'POST',
      token: devToken,
      body: { targetState: 'secops-approved' },
    });
    assert.equal(forbiddenApprove.status, 403);

    // backend-dev tries to change security policy -> 403
    const forbiddenPolicy = await apiJson('/api/secops/policy', {
      method: 'PUT',
      token: devToken,
      body: { maxCritical: 99 },
    });
    assert.equal(forbiddenPolicy.status, 403);

    // backend-dev tries to configure global GitHub PAT -> 403
    const forbiddenPat = await apiJson('/api/repos/github-pat', {
      method: 'PUT',
      token: devToken,
      body: { token: 'ghp_ShouldBeRejected403' },
    });
    assert.equal(forbiddenPat.status, 403);
  });

  it('enforces stateful SecOps workflow, CI security gate blocking, and dated waivers', async () => {
    const createReq = await apiJson<{ request: { id: string } }>('/api/secops/requests', {
      method: 'POST',
      token: devToken,
      body: {
        projectName: 'portail-etat-civil',
        domain: 'etat-civil.alger.dz',
        templateId: 'laravel-php',
        justification: 'Portail citoyen',
      },
    });
    assert.equal(createReq.status, 201);
    const reqId = createReq.data.request.id;

    // secops-lead approves
    const approve = await apiJson<{ request: { state: string } }>(
      `/api/secops/requests/${reqId}/transition`,
      {
        method: 'POST',
        token: leadToken,
        body: { targetState: 'secops-approved', note: 'Architecture conforme' },
      }
    );
    assert.equal(approve.status, 200);
    assert.equal(approve.data.request.state, 'secops-approved');

    // backend-dev advances provisioned -> pr-open
    const prov = await apiJson<{ request: { state: string } }>(
      `/api/secops/requests/${reqId}/transition`,
      {
        method: 'POST',
        token: devToken,
        body: { targetState: 'provisioned', repoId: 'repo-etat-civil' },
      }
    );
    assert.equal(prov.status, 200);

    const prOpen = await apiJson<{ request: { state: string } }>(
      `/api/secops/requests/${reqId}/transition`,
      {
        method: 'POST',
        token: devToken,
        body: { targetState: 'pr-open', prNumber: 42 },
      }
    );
    assert.equal(prOpen.status, 200);

    // Record blocking Trivy scan (1 critical)
    const blockedScan = await apiJson<{
      request: { state: string; scanSummary: { gatePassed: boolean; blockingReasons: string[] } };
    }>('/api/secops/scans', {
      method: 'POST',
      token: devToken,
      body: {
        requestId: reqId,
        repoId: 'repo-etat-civil',
        source: 'trivy+codeql+gitleaks',
        criticalCount: 1,
        highCount: 0,
        secretLeaks: 0,
        codeqlPassed: true,
        sbomGenerated: true,
      },
    });
    assert.equal(blockedScan.status, 200);
    assert.equal(blockedScan.data.request.scanSummary.gatePassed, false);
    assert.ok(blockedScan.data.request.scanSummary.blockingReasons.length > 0);

    // Cannot approve deploy while gate failed
    const blockedDeploy = await apiJson(`/api/secops/requests/${reqId}/transition`, {
      method: 'POST',
      token: leadToken,
      body: { targetState: 'deploy-approved' },
    });
    assert.equal(blockedDeploy.status, 400);

    // secops-lead grants dated justified waiver for critical-vuln
    const expiresAt = new Date(Date.now() + 7 * 86400_000).toISOString();
    const waiverRes = await apiJson('/api/secops/waivers', {
      method: 'POST',
      token: leadToken,
      body: {
        repoId: 'repo-etat-civil',
        rule: 'critical-vuln',
        reason: 'Patch fournisseur prévu sous 48h — CVE non exploitable derrière WAF',
        expiresAt,
      },
    });
    assert.equal(waiverRes.status, 201);

    // Re-record scan -> now passes via active waiver
    const waivedScan = await apiJson<{
      request: { scanSummary: { gatePassed: boolean; appliedWaivers: string[] } };
    }>('/api/secops/scans', {
      method: 'POST',
      token: devToken,
      body: {
        requestId: reqId,
        repoId: 'repo-etat-civil',
        source: 'trivy+codeql+gitleaks',
        criticalCount: 1,
        highCount: 0,
        secretLeaks: 0,
        codeqlPassed: true,
        sbomGenerated: true,
      },
    });
    assert.equal(waivedScan.status, 200);
    assert.equal(waivedScan.data.request.scanSummary.gatePassed, true);
    assert.ok(waivedScan.data.request.scanSummary.appliedWaivers.length >= 1);

    // secops-lead approves deploy
    const deployApproved = await apiJson<{ request: { state: string } }>(
      `/api/secops/requests/${reqId}/transition`,
      {
        method: 'POST',
        token: leadToken,
        body: { targetState: 'deploy-approved' },
      }
    );
    assert.equal(deployApproved.status, 200);
    assert.equal(deployApproved.data.request.state, 'deploy-approved');

    // Audit log recorded transitions & RBAC denials
    const overview = await apiJson<{ auditLogs: Array<{ action: string }> }>('/api/secops/overview', {
      token: leadToken,
    });
    assert.equal(overview.status, 200);
    assert.ok(overview.data.auditLogs.length >= 5);
  });

  it('tracks resumable E2E pipeline steps and requires explicit confirmation for cleanup', async () => {
    const startRes = await apiJson<{
      pipeline: {
        id: string;
        status: string;
        failedStep: string | null;
        steps: Array<{ key: string; status: string }>;
      };
    }>('/api/deploy/pipelines', {
      method: 'POST',
      token: leadToken,
      body: {
        name: 'svc-pipeline-test',
        domain: 'pipeline-test.alger.dz',
        templateId: 'go-microservice',
        environment: 'staging',
        proxyEngine: 'nginx',
        installDependencies: false,
      },
    });
    assert.equal(startRes.status, 201);
    const pipeline = startRes.data.pipeline;
    assert.equal(pipeline.steps.length, 7);
    // Without GitHub credentials configured in temp env, preflight fails cleanly at step 1 without crashing
    assert.equal(pipeline.status, 'failed');
    assert.equal(pipeline.failedStep, 'preflight');

    // Cleanup without confirm: true must fail with 400
    const unconfirmedCleanup = await apiJson(`/api/deploy/pipelines/${pipeline.id}/cleanup`, {
      method: 'POST',
      token: leadToken,
      body: { confirm: false, deleteLocalWorkspace: true },
    });
    assert.equal(unconfirmedCleanup.status, 400);

    // Cleanup with confirm: true succeeds
    const confirmedCleanup = await apiJson<{ ok: boolean }>(`/api/deploy/pipelines/${pipeline.id}/cleanup`, {
      method: 'POST',
      token: leadToken,
      body: { confirm: true, deleteLocalWorkspace: true, deleteGithubRemote: false },
    });
    assert.equal(confirmedCleanup.status, 200);
    assert.equal(confirmedCleanup.data.ok, true);
  });

  it('authenticates usernames case-insensitively and returns canonical username', async () => {
    const devUpper = await apiJson<{ token: string; username: string; role: string }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: { username: 'DEV_ALGER', password: 'DevPassword#2026' },
      }
    );
    assert.equal(devUpper.status, 200);
    assert.equal(devUpper.data.username, 'dev_alger');
    assert.equal(devUpper.data.role, 'backend-dev');

    const leadMixed = await apiJson<{ token: string; username: string; role: string }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: { username: 'Lead_Alger', password: 'StrongPassword#2026' },
      }
    );
    assert.equal(leadMixed.status, 200);
    assert.equal(leadMixed.data.username, 'lead_alger');
    assert.equal(leadMixed.data.role, 'secops-lead');
  });

  it('supports submitting, listing, triaging, and deleting feedbacks with RBAC', async () => {
    // backend-dev submits feedback
    const createDev = await apiJson<{
      feedback: { id: string; title: string; status: string; authorUsername: string; rating: number };
    }>('/api/feedbacks', {
      method: 'POST',
      token: devToken,
      body: {
        title: 'Ajouter un export des journaux Docker',
        message: 'Il serait utile de pouvoir télécharger les logs de build directement.',
        category: 'feature',
        priority: 'medium',
        rating: 5,
        contextTab: 'docker',
      },
    });
    assert.equal(createDev.status, 201);
    assert.equal(createDev.data.feedback.status, 'open');
    assert.equal(createDev.data.feedback.authorUsername, 'dev_alger');
    assert.equal(createDev.data.feedback.rating, 5);
    const devFbId = createDev.data.feedback.id;

    // secops-lead submits another feedback
    const createLead = await apiJson<{ feedback: { id: string } }>('/api/feedbacks', {
      method: 'POST',
      token: leadToken,
      body: {
        title: 'Vérifier rotation certificats',
        message: 'Ajouter une alerte 14 jours avant expiration.',
        category: 'security',
        priority: 'high',
        rating: 4,
      },
    });
    assert.equal(createLead.status, 201);
    const leadFbId = createLead.data.feedback.id;

    // List feedbacks
    const listRes = await apiJson<{ feedbacks: Array<{ id: string }> }>('/api/feedbacks', {
      token: devToken,
    });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.data.feedbacks.some((f) => f.id === devFbId));
    assert.ok(listRes.data.feedbacks.some((f) => f.id === leadFbId));

    // backend-dev cannot update status/adminNote -> 403
    const devPatchForbidden = await apiJson(`/api/feedbacks/${devFbId}`, {
      method: 'PATCH',
      token: devToken,
      body: { status: 'resolved', adminNote: 'Tentative non autorisée' },
    });
    assert.equal(devPatchForbidden.status, 403);

    // secops-lead updates status and adminNote -> 200
    const leadPatch = await apiJson<{
      feedback: { status: string; adminNote: string; reviewedBy: string };
    }>(`/api/feedbacks/${devFbId}`, {
      method: 'PATCH',
      token: leadToken,
      body: { status: 'planned', adminNote: 'Prévu dans le sprint prochain.' },
    });
    assert.equal(leadPatch.status, 200);
    assert.equal(leadPatch.data.feedback.status, 'planned');
    assert.equal(leadPatch.data.feedback.adminNote, 'Prévu dans le sprint prochain.');
    assert.equal(leadPatch.data.feedback.reviewedBy, 'lead_alger');

    // backend-dev cannot delete lead's feedback -> 403
    const devDeleteOther = await apiJson(`/api/feedbacks/${leadFbId}`, {
      method: 'DELETE',
      token: devToken,
    });
    assert.equal(devDeleteOther.status, 403);

    // backend-dev can delete own feedback -> 200
    const devDeleteOwn = await apiJson<{ ok: boolean }>(`/api/feedbacks/${devFbId}`, {
      method: 'DELETE',
      token: devToken,
    });
    assert.equal(devDeleteOwn.status, 200);
    assert.equal(devDeleteOwn.data.ok, true);

    // secops-lead deletes remaining feedback -> 200
    const leadDelete = await apiJson<{ ok: boolean }>(`/api/feedbacks/${leadFbId}`, {
      method: 'DELETE',
      token: leadToken,
    });
    assert.equal(leadDelete.status, 200);
  });

  it('provides up-to-date Dockerfiles for all 6 frameworks and generates project Dockerfiles + compose build', async () => {
    const { getDockerfilePreset } = await import('../server/dockerService.ts');
    const { STACK_TEMPLATES } = await import('../server/templates/stackTemplates.ts');
    const { scaffoldStackFiles } = await import('../server/templates/stackScaffolder.ts');
    const { buildComposeFile } = await import('../server/deployPlatformService.ts');

    const expectedBaseImages: Array<{ id: string; pattern: RegExp }> = [
      { id: 'nestjs-node', pattern: /node:26-alpine/ },
      { id: 'nextjs-node', pattern: /node:26-alpine/ },
      { id: 'python-fastapi', pattern: /python:3\.15-slim/ },
      { id: 'go-microservice', pattern: /golang:1\.27-alpine[\s\S]*distroless\/static-debian13:nonroot/ },
      { id: 'java-springboot', pattern: /eclipse-temurin:25/ },
      { id: 'laravel-php', pattern: /php:8\.5-fpm-alpine/ },
    ];

    for (const item of expectedBaseImages) {
      const df = getDockerfilePreset(item.id);
      assert.match(df, item.pattern, `Dockerfile for ${item.id} should match current base image`);
      assert.match(df, /USER\s+(1000:1000|65532:65532)/, `Dockerfile for ${item.id} must run non-root`);

      const tpl = STACK_TEMPLATES.find((t) => t.id === item.id);
      assert.ok(tpl, `Template ${item.id} must exist`);
      const projectDir = path.join(tmpRoot, `scaffold-${item.id}`);
      await fs.mkdir(projectDir, { recursive: true });
      const createdFiles = await scaffoldStackFiles({
        repoDir: projectDir,
        name: `Sample ${item.id}`,
        slug: `sample-${item.id}`,
        domain: `${item.id}.alger.dz`,
        template: tpl,
      });
      assert.ok(createdFiles.includes('Dockerfile'), `${item.id} scaffold must create Dockerfile`);
      assert.ok(createdFiles.includes('.dockerignore'), `${item.id} scaffold must create .dockerignore`);

      const writtenDf = await fs.readFile(path.join(projectDir, 'Dockerfile'), 'utf-8');
      assert.match(writtenDf, item.pattern);

      const writtenReadme = await fs.readFile(path.join(projectDir, 'README.md'), 'utf-8');
      assert.match(writtenReadme, /docker build/);

      const composeYaml = buildComposeFile({
        slug: `sample-${item.id}`,
        template: tpl,
        domain: `${item.id}.alger.dz`,
        proxyEngine: 'nginx',
        cpuLimit: '1.0',
        memoryLimitMb: 512,
        hardenRuntime: true,
        buildFromDockerfile: true,
      });
      assert.match(composeYaml, /build:\s*\n\s*context:\s*\.\s*\n\s*dockerfile:\s*Dockerfile/);

      if (item.id === 'laravel-php') {
        const requiredLaravelFiles = [
          '.editorconfig',
          '.gitattributes',
          '.env.example',
          'composer.json',
          'package.json',
          'vite.config.js',
          'pint.json',
          'phpunit.xml',
          'artisan',
          'public/index.php',
          'public/.htaccess',
          'public/robots.txt',
          'bootstrap/app.php',
          'bootstrap/providers.php',
          'bootstrap/cache/.gitignore',
          'app/Console/Commands/AppHealthCommand.php',
          'app/Services/AuditLogService.php',
          'app/Policies/ServiceAuditLogPolicy.php',
          'app/Http/Resources/AuditLogResource.php',
          'app/Models/User.php',
          'app/Models/ServiceAuditLog.php',
          'app/Http/Controllers/Controller.php',
          'app/Http/Controllers/HealthController.php',
          'app/Http/Controllers/Api/AuditLogController.php',
          'app/Http/Requests/AuditEntryRequest.php',
          'app/Http/Middleware/SecurityHeadersMiddleware.php',
          'app/Providers/AppServiceProvider.php',
          'config/app.php',
          'config/auth.php',
          'config/broadcasting.php',
          'config/cache.php',
          'config/cors.php',
          'config/database.php',
          'config/filesystems.php',
          'config/hashing.php',
          'config/logging.php',
          'config/mail.php',
          'config/queue.php',
          'config/sanctum.php',
          'config/services.php',
          'config/session.php',
          'config/view.php',
          'database/.gitignore',
          'database/factories/UserFactory.php',
          'database/migrations/0001_01_01_000000_create_users_table.php',
          'database/migrations/0001_01_01_000001_create_cache_table.php',
          'database/migrations/0001_01_01_000002_create_jobs_table.php',
          'database/migrations/2026_01_01_000000_create_personal_access_tokens_table.php',
          'database/migrations/2026_01_01_000001_create_service_audit_logs_table.php',
          'database/seeders/DatabaseSeeder.php',
          'lang/fr/auth.php',
          'lang/fr/validation.php',
          'lang/en/auth.php',
          'lang/en/validation.php',
          'resources/css/app.css',
          'resources/js/app.js',
          'resources/js/bootstrap.js',
          'resources/views/welcome.blade.php',
          'routes/web.php',
          'routes/api.php',
          'routes/console.php',
          'routes/channels.php',
          'storage/app/private/.gitignore',
          'storage/app/public/.gitignore',
          'storage/framework/cache/data/.gitignore',
          'storage/framework/sessions/.gitignore',
          'storage/framework/testing/.gitignore',
          'storage/framework/views/.gitignore',
          'storage/logs/.gitignore',
          'tests/TestCase.php',
          'tests/Unit/ExampleTest.php',
          'tests/Feature/HealthTest.php',
          'docker/nginx/default.conf',
          'docs/LARAVEL_ENV_GUIDE.md',
        ];
        for (const rel of requiredLaravelFiles) {
          assert.ok(createdFiles.includes(rel), `Laravel scaffold missing ${rel}`);
        }

        const envExample = await fs.readFile(path.join(projectDir, '.env.example'), 'utf-8');
        const expectedExactEnv = `APP_NAME=Laravel
APP_ENV=local
APP_KEY=
APP_DEBUG=true
APP_URL=http://localhost

APP_LOCALE=en
APP_FALLBACK_LOCALE=en
APP_FAKER_LOCALE=en_US

APP_MAINTENANCE_DRIVER=file
# APP_MAINTENANCE_STORE=database
# PHP_CLI_SERVER_WORKERS=4

BCRYPT_ROUNDS=12

LOG_CHANNEL=stack
LOG_STACK=single
LOG_DEPRECATIONS_CHANNEL=null
LOG_LEVEL=debug

DB_CONNECTION=sqlite
# DB_HOST=127.0.0.1
# DB_PORT=3306
# DB_DATABASE=laravel
# DB_USERNAME=root
# DB_PASSWORD=

SESSION_DRIVER=database
SESSION_LIFETIME=120
SESSION_ENCRYPT=false
SESSION_PATH=/
SESSION_DOMAIN=null

BROADCAST_CONNECTION=log
FILESYSTEM_DISK=local
QUEUE_CONNECTION=database

CACHE_STORE=database
# CACHE_PREFIX=

MEMCACHED_HOST=127.0.0.1

REDIS_CLIENT=phpredis
REDIS_HOST=127.0.0.1
REDIS_PASSWORD=null
REDIS_PORT=6379

MAIL_MAILER=log
MAIL_SCHEME=null
MAIL_HOST=127.0.0.1
MAIL_PORT=2525
MAIL_USERNAME=null
MAIL_PASSWORD=null
MAIL_FROM_ADDRESS="hello@example.com"
MAIL_FROM_NAME="\${APP_NAME}"

AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
AWS_DEFAULT_REGION=us-east-1
AWS_BUCKET=
AWS_USE_PATH_STYLE_ENDPOINT=false

VITE_APP_NAME="\${APP_NAME}"
`;
        assert.equal(envExample, expectedExactEnv, 'Laravel .env.example must match official template exactly');

        const dbConfig = await fs.readFile(path.join(projectDir, 'config/database.php'), 'utf-8');
        assert.match(dbConfig, /env\('DB_DATABASE'/);
        assert.match(dbConfig, /env\('DB_USERNAME'/);
        assert.match(dbConfig, /'sqlite'\s*=>/);
        assert.match(dbConfig, /'pgsql'\s*=>/);
        assert.match(dbConfig, /'mariadb'\s*=>/);
        assert.match(dbConfig, /'redis'\s*=>/);

        assert.match(composeYaml, /web:\s*\n\s*image:\s*nginx:1\.27-alpine/);
        assert.match(composeYaml, /redis:\s*\n\s*image:\s*redis:8\.2-alpine/);
        assert.match(composeYaml, /fastcgi|default\.conf/);
      }
    }
  });

  it('matches /api/repos/github-status and POST /api/repos/github-verify routes cleanly', async () => {
    const statusRes = await apiJson<{ envTokenConfigured: boolean }>('/api/repos/github-status', {
      token: leadToken,
    });
    assert.equal(statusRes.status, 200);
    assert.equal(typeof statusRes.data.envTokenConfigured, 'boolean');

    const verifyEmpty = await apiJson<{ valid: boolean; message: string }>('/api/repos/github-verify', {
      method: 'POST',
      token: leadToken,
      body: {},
    });
    assert.equal(verifyEmpty.status, 200);
    assert.equal(typeof verifyEmpty.data.valid, 'boolean');
    assert.ok(verifyEmpty.data.message.length > 0);
  });

  it('provides complete public presentation architecture steps, launch targets, glossary, and 4 future additions', async () => {
    const pres = await import('../src/presentation/platformPresentationData.ts');
    assert.equal(pres.ARCHITECTURE_FLOW_STEPS.length, 4);
    assert.equal(pres.EXISTING_CAPABILITIES.length, 6);
    assert.equal(pres.SIMPLE_GLOSSARY.length, 6);
    assert.equal(pres.FUTURE_ADDITIONS.length, 4);

    for (const cap of pres.EXISTING_CAPABILITIES) {
      assert.ok(cap.simpleAnalogy.trim().length > 10);
      assert.ok(cap.target.tab.trim().length > 0);
      assert.ok(cap.target.launchLabel.trim().length > 0);
    }

    const futureIds = pres.FUTURE_ADDITIONS.map((f) => f.id);
    assert.deepEqual(futureIds, [
      'sms-alerts',
      'ai-assistant',
      'budget-dashboard',
      'mobile-app',
    ]);
  });

  it('isolates Latin technical terms inside Arabic prose without breaking BiDi punctuation and ships complete Arabic presentation bundle', async () => {
    const langMod = await import('../src/i18n/language.tsx');
    const pres = await import('../src/presentation/platformPresentationData.ts');

    const sample =
      'حماية الأسرار عبر خزينة .env ونظام Blue / Green مع SecOps & Git Sync عبر HTTP / TLS بنسبة 99.98 % وزمن 92 ms على alger.dz و 24/7.';
    const segments = langMod.splitMixedTechSegments(sample);
    const techValues = segments.filter((s) => s.isTech).map((s) => s.value);

    for (const expected of [
      '.env',
      'Blue / Green',
      'SecOps & Git Sync',
      'HTTP / TLS',
      '99.98 %',
      '92 ms',
      'alger.dz',
      '24/7',
    ]) {
      assert.ok(
        techValues.includes(expected),
        `Expected "${expected}" to be isolated as an LTR technical token in Arabic prose; got ${JSON.stringify(techValues)}`
      );
    }

    const arBundle = pres.getPresentationBundle('ar');
    assert.equal(arBundle.architectureSteps.length, 4);
    assert.equal(arBundle.capabilities.length, 6);
    assert.equal(arBundle.glossary.length, 6);
    assert.equal(arBundle.beforeAfter.length, pres.BEFORE_AFTER_COMPARISON.length);
    assert.equal(arBundle.futureAdditions.length, 4);

    const arCombinedText = JSON.stringify(arBundle);
    for (const term of ['Docker', 'Blue / Green', '.env', 'SLA', 'Git Sync', 'SecOps', 'SSL']) {
      assert.ok(
        arCombinedText.includes(term),
        `Expected Arabic presentation bundle to preserve standardized technical term "${term}"`
      );
    }
  });
});

