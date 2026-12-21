import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

process.env.SECOPS_NO_LISTEN = '1';

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'secops-phase3-test-'));
process.env.SECOPS_WORKSPACES_ROOT = tempRoot;
process.env.SESSION_SECRET = 'test-session-secret-key-min-32-chars!!';
process.env.VAULT_MASTER_KEY = 'test-vault-master-key-min-32-chars!!';

// Seed a legacy repo (without projectId or kind) BEFORE starting the app so createApp runs migration
const legacyRepoId = 'repo-legacy01';
const legacyWorkDir = path.join(tempRoot, legacyRepoId);
const legacyBareDir = path.join(tempRoot, '_remotes', 'legacy-api.git');
await fs.mkdir(legacyWorkDir, { recursive: true });
await fs.mkdir(legacyBareDir, { recursive: true });
await execFileAsync('git', ['init', '--bare', '-b', 'main'], { cwd: legacyBareDir });
await execFileAsync('git', ['init', '-b', 'main'], { cwd: legacyWorkDir });
await execFileAsync('git', ['config', 'user.name', 'Test Bot'], { cwd: legacyWorkDir });
await execFileAsync('git', ['config', 'user.email', 'test@example.local'], { cwd: legacyWorkDir });
await fs.writeFile(path.join(legacyWorkDir, 'README.md'), '# Legacy API\n', 'utf-8');
await execFileAsync('git', ['add', '-A'], { cwd: legacyWorkDir });
await execFileAsync('git', ['commit', '-m', 'chore: legacy init'], { cwd: legacyWorkDir });
await execFileAsync('git', ['remote', 'add', 'origin', legacyBareDir], { cwd: legacyWorkDir });
await execFileAsync('git', ['push', '-u', 'origin', 'main'], { cwd: legacyWorkDir });

const legacyRegistry = [
  {
    id: legacyRepoId,
    name: 'legacy-api',
    localPath: legacyWorkDir,
    remoteUrl: legacyBareDir,
    githubOwnerRepo: null,
    branch: 'main',
    isSandbox: true,
    bareRemotePath: legacyBareDir,
    templateId: 'laravel-php',
    policy: {
      strategy: 'rebase-autostash',
      autoSnapshot: true,
      autoSyncOnWebhook: false,
      useStagingBranch: false,
      stagingBranchName: 'sync/server-live',
      postPullAction: 'none',
      protectedPaths: ['.env'],
      driftIntervalMinutes: 5,
      linkedContainers: [],
    },
    createdAt: new Date().toISOString(),
    lastSyncAt: null,
  },
];
await fs.writeFile(
  path.join(tempRoot, 'registry.json'),
  JSON.stringify(legacyRegistry, null, 2),
  'utf-8'
);

const { createApp } = await import('../server.ts');
const { DEFAULT_PROJECT_ID, DEFAULT_PROJECT_NAME, migrateReposToProjectsIfNeeded } = await import(
  '../server/projectService.ts'
);

let server: Server;
let baseUrl = '';
let leadToken = '';
let backendToken = '';
let frontendToken = '';

async function reqJson<T = Record<string, unknown>>(
  urlPath: string,
  options: RequestInit & { token?: string } = {}
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

describe('Phase 3 — Projects migration & server-side RBAC matrix', () => {
  before(async () => {
    const app = await createApp({ attachFrontend: false, startSchedulers: false });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const setup = await reqJson<{ token: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ username: 'lead.ops', password: 'LeadPassword123!' }),
    });
    assert.equal(setup.status, 201);
    leadToken = setup.data.token;

    await reqJson('/api/auth/users', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({
        username: 'dev.back',
        displayName: 'Karim Backend',
        password: 'BackPassword123!',
        role: 'backend-dev',
      }),
    });
    await reqJson('/api/auth/users', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({
        username: 'dev.front',
        displayName: 'Lina Frontend',
        password: 'FrontPassword123!',
        role: 'frontend-dev',
      }),
    });

    const loginBe = await reqJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'dev.back', password: 'BackPassword123!' }),
    });
    backendToken = loginBe.data.token;

    const loginFe = await reqJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'dev.front', password: 'FrontPassword123!' }),
    });
    frontendToken = loginFe.data.token;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('backs up registry.json and migrates legacy repos idempotently into « Sans projet »', async () => {
    const bakPath = path.join(tempRoot, 'registry.json.pre-phase3.bak');
    const bakContent = await fs.readFile(bakPath, 'utf-8');
    const bakParsed = JSON.parse(bakContent) as Array<{ id: string; projectId?: string }>;
    assert.equal(bakParsed[0].id, legacyRepoId);
    assert.equal(bakParsed[0].projectId, undefined);

    const listRes = await reqJson<{
      projects: Array<{
        id: string;
        name: string;
        isSystem?: boolean;
        repoCount: number;
        backendCount: number;
        frontendCount: number;
      }>;
    }>('/api/projects', { token: leadToken });
    assert.equal(listRes.status, 200);
    const defaultProj = listRes.data.projects.find((p) => p.id === DEFAULT_PROJECT_ID);
    assert.ok(defaultProj);
    assert.equal(defaultProj.name, DEFAULT_PROJECT_NAME);
    assert.equal(defaultProj.isSystem, true);
    assert.equal(defaultProj.repoCount, 1);
    assert.equal(defaultProj.backendCount, 1);
    assert.equal(defaultProj.frontendCount, 0);

    // Running migration a second time must be a complete no-op
    const secondRun = await migrateReposToProjectsIfNeeded();
    assert.equal(secondRun.migratedCount, 0);
    assert.equal(secondRun.backupCreated, false);
  });

  it('enforces project CRUD RBAC matrix across all three roles', async () => {
    // GET list & detail: 200 for all roles
    for (const token of [leadToken, backendToken, frontendToken]) {
      assert.equal((await reqJson('/api/projects', { token })).status, 200);
      assert.equal((await reqJson(`/api/projects/${DEFAULT_PROJECT_ID}`, { token })).status, 200);
    }

    // POST create project: 201 for all three roles
    const pLead = await reqJson<{ project: { id: string } }>('/api/projects', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({ name: 'Portail Citoyen', description: 'Services citoyens' }),
    });
    assert.equal(pLead.status, 201);

    const pBack = await reqJson<{ project: { id: string } }>('/api/projects', {
      method: 'POST',
      token: backendToken,
      body: JSON.stringify({ name: 'API Etat Civil' }),
    });
    assert.equal(pBack.status, 201);

    const pFront = await reqJson<{ project: { id: string } }>('/api/projects', {
      method: 'POST',
      token: frontendToken,
      body: JSON.stringify({ name: 'App Mobile Alger' }),
    });
    assert.equal(pFront.status, 201);

    // PATCH rename project: 200 lead, 403 backend-dev & frontend-dev
    assert.equal(
      (
        await reqJson(`/api/projects/${pBack.data.project.id}`, {
          method: 'PATCH',
          token: backendToken,
          body: JSON.stringify({ name: 'Hack Rename' }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await reqJson(`/api/projects/${pFront.data.project.id}`, {
          method: 'PATCH',
          token: frontendToken,
          body: JSON.stringify({ name: 'Hack Rename' }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await reqJson(`/api/projects/${pLead.data.project.id}`, {
          method: 'PATCH',
          token: leadToken,
          body: JSON.stringify({ name: 'Portail Citoyen v2' }),
        })
      ).status,
      200
    );

    // DELETE project: 403 for devs, 400 for system/non-empty, 200 for empty as lead
    assert.equal(
      (await reqJson(`/api/projects/${pBack.data.project.id}`, { method: 'DELETE', token: backendToken }))
        .status,
      403
    );
    assert.equal(
      (await reqJson(`/api/projects/${pFront.data.project.id}`, { method: 'DELETE', token: frontendToken }))
        .status,
      403
    );
    assert.equal(
      (await reqJson(`/api/projects/${DEFAULT_PROJECT_ID}`, { method: 'DELETE', token: leadToken }))
        .status,
      400
    );
    assert.equal(
      (await reqJson(`/api/projects/${pBack.data.project.id}`, { method: 'DELETE', token: leadToken }))
        .status,
      200
    );
  });

  it('enforces backend/frontend repo create, move, delete RBAC and prevents kind spoofing', async () => {
    const projRes = await reqJson<{ project: { id: string } }>('/api/projects', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({ name: 'Guichet Unique' }),
    });
    assert.equal(projRes.status, 201);
    const projectId = projRes.data.project.id;

    // Create backend repo: allowed for backend-dev & secops-lead, blocked (403) for frontend-dev
    assert.equal(
      (
        await reqJson('/api/repos', {
          method: 'POST',
          token: frontendToken,
          body: JSON.stringify({
            name: 'spoof-laravel',
            mode: 'sandbox',
            templateId: 'laravel-php',
            kind: 'frontend',
            projectId,
          }),
        })
      ).status,
      403
    );

    const beRepoRes = await reqJson<{ repo: { repo: { id: string; kind: string; projectId: string } } }>(
      '/api/repos',
      {
        method: 'POST',
        token: backendToken,
        body: JSON.stringify({
          name: 'guichet-api',
          mode: 'sandbox',
          templateId: 'laravel-php',
          projectId,
        }),
      }
    );
    assert.equal(beRepoRes.status, 201);
    assert.equal(beRepoRes.data.repo.repo.kind, 'backend');
    assert.equal(beRepoRes.data.repo.repo.projectId, projectId);
    const beRepoId = beRepoRes.data.repo.repo.id;

    // Create frontend repo: allowed for frontend-dev & secops-lead, blocked (403) for backend-dev
    assert.equal(
      (
        await reqJson('/api/repos', {
          method: 'POST',
          token: backendToken,
          body: JSON.stringify({
            name: 'blocked-fe',
            mode: 'sandbox',
            templateId: 'react-vite',
            projectId,
          }),
        })
      ).status,
      403
    );

    const feRepoRes = await reqJson<{ repo: { repo: { id: string; kind: string; projectId: string } } }>(
      '/api/repos',
      {
        method: 'POST',
        token: frontendToken,
        body: JSON.stringify({
          name: 'guichet-web',
          mode: 'sandbox',
          templateId: 'react-vite',
          projectId,
        }),
      }
    );
    assert.equal(feRepoRes.status, 201);
    assert.equal(feRepoRes.data.repo.repo.kind, 'frontend');
    const feRepoId = feRepoRes.data.repo.repo.id;

    // Lead can create both kinds
    const leadBe = await reqJson<{ repo: { repo: { id: string } } }>('/api/repos', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({ name: 'lead-api', mode: 'sandbox', templateId: 'go-microservice' }),
    });
    assert.equal(leadBe.status, 201);

    const leadFe = await reqJson<{ repo: { repo: { id: string } } }>('/api/repos', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({ name: 'lead-web', mode: 'sandbox', templateId: 'vue-vite' }),
    });
    assert.equal(leadFe.status, 201);

    // Non-empty project cannot be deleted even by secops-lead
    assert.equal(
      (await reqJson(`/api/projects/${projectId}`, { method: 'DELETE', token: leadToken })).status,
      400
    );

    // Move repos between projects: cross-kind denied with 403
    assert.equal(
      (
        await reqJson(`/api/repos/${beRepoId}/project`, {
          method: 'PATCH',
          token: frontendToken,
          body: JSON.stringify({ projectId: DEFAULT_PROJECT_ID }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await reqJson(`/api/repos/${feRepoId}/project`, {
          method: 'PATCH',
          token: backendToken,
          body: JSON.stringify({ projectId: DEFAULT_PROJECT_ID }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await reqJson(`/api/repos/${beRepoId}/project`, {
          method: 'PATCH',
          token: backendToken,
          body: JSON.stringify({ projectId: DEFAULT_PROJECT_ID }),
        })
      ).status,
      200
    );
    assert.equal(
      (
        await reqJson(`/api/repos/${feRepoId}/project`, {
          method: 'PATCH',
          token: frontendToken,
          body: JSON.stringify({ projectId: DEFAULT_PROJECT_ID }),
        })
      ).status,
      200
    );

    // Delete repos: cross-kind denied with 403, own kind allowed (200), lead allowed on both (200)
    assert.equal(
      (await reqJson(`/api/repos/${beRepoId}`, { method: 'DELETE', token: frontendToken })).status,
      403
    );
    assert.equal(
      (await reqJson(`/api/repos/${feRepoId}`, { method: 'DELETE', token: backendToken })).status,
      403
    );
    assert.equal(
      (await reqJson(`/api/repos/${beRepoId}`, { method: 'DELETE', token: backendToken })).status,
      200
    );
    assert.equal(
      (await reqJson(`/api/repos/${feRepoId}`, { method: 'DELETE', token: frontendToken })).status,
      200
    );
    assert.equal(
      (await reqJson(`/api/repos/${leadBe.data.repo.repo.id}`, { method: 'DELETE', token: leadToken }))
        .status,
      200
    );
    assert.equal(
      (await reqJson(`/api/repos/${leadFe.data.repo.repo.id}`, { method: 'DELETE', token: leadToken }))
        .status,
      200
    );

    // GitHub credentials remain strictly forbidden for frontend-dev
    assert.equal((await reqJson('/api/repos/github-status', { token: frontendToken })).status, 403);
  });
});
