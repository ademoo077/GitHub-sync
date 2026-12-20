import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.SECOPS_NO_LISTEN = '1';

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'secops-fhub-test-'));
process.env.SECOPS_WORKSPACES_ROOT = tempRoot;
process.env.SESSION_SECRET = 'test-session-secret-key-min-32-chars!!';
process.env.VAULT_MASTER_KEY = 'test-vault-master-key-min-32-chars!!';

const { createApp } = await import('../server.ts');

let server: Server;
let baseUrl = '';
let leadToken = '';
let backendToken = '';
let frontendToken = '';
let repoId = '';

async function reqJson<T = Record<string, unknown>>(
  urlPath: string,
  options: RequestInit & { token?: string } = {}
): Promise<{ status: number; data: T; text: string }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const res = await fetch(`${baseUrl}${urlPath}`, { ...options, headers });
  const text = await res.text();
  let data = {} as T;
  try {
    data = JSON.parse(text) as T;
  } catch {
    // non-json export
  }
  return { status: res.status, data, text };
}

describe('Frontend Dev role RBAC & Frontend Sync Hub workflow', () => {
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

    // Bootstrap secops-lead
    const setup = await reqJson<{ token: string }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ username: 'lead.ops', password: 'LeadPassword123!' }),
    });
    assert.equal(setup.status, 201);
    leadToken = setup.data.token;

    // Create backend-dev & frontend-dev
    const createBe = await reqJson('/api/auth/users', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({
        username: 'dev.back',
        displayName: 'Karim Backend',
        password: 'BackPassword123!',
        role: 'backend-dev',
      }),
    });
    assert.equal(createBe.status, 201);

    const createFe = await reqJson<{ user: { role: string } }>('/api/auth/users', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({
        username: 'dev.front',
        displayName: 'Lina Frontend',
        password: 'FrontPassword123!',
        role: 'frontend-dev',
      }),
    });
    assert.equal(createFe.status, 201);
    assert.equal(createFe.data.user.role, 'frontend-dev');

    const loginBe = await reqJson<{ token: string; role: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'dev.back', password: 'BackPassword123!' }),
    });
    assert.equal(loginBe.status, 200);
    assert.equal(loginBe.data.role, 'backend-dev');
    backendToken = loginBe.data.token;

    const loginFe = await reqJson<{ token: string; role: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'dev.front', password: 'FrontPassword123!' }),
    });
    assert.equal(loginFe.status, 200);
    assert.equal(loginFe.data.role, 'frontend-dev');
    frontendToken = loginFe.data.token;

    // Create a sandbox repo via backend-dev to test contract scanning
    const addRepo = await reqJson<{ repo: { repo: { id: string } } }>('/api/repos', {
      method: 'POST',
      token: backendToken,
      body: JSON.stringify({
        name: 'portal-citoyen-api',
        createSandbox: true,
        branch: 'main',
      }),
    });
    assert.equal(addRepo.status, 201);
    repoId = addRepo.data.repo.repo.id;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('enforces least-privilege HTTP 403 boundaries for frontend-dev', async () => {
    assert.equal((await reqJson('/api/platforms', { token: frontendToken })).status, 403);
    assert.equal((await reqJson('/api/vault/secrets', { token: frontendToken })).status, 403);
    assert.equal((await reqJson('/api/docker/overview', { token: frontendToken })).status, 403);
    assert.equal((await reqJson('/api/db-studio/' + repoId, { token: frontendToken })).status, 403);
    assert.equal((await reqJson('/api/repos/github-status', { token: frontendToken })).status, 403);
    assert.equal(
      (
        await reqJson('/api/repos', {
          method: 'POST',
          token: frontendToken,
          body: JSON.stringify({ name: 'blocked-repo', createSandbox: true }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await reqJson(`/api/frontend-hub/${repoId}/endpoints`, {
          method: 'POST',
          token: frontendToken,
          body: JSON.stringify({ method: 'GET', path: '/api/hack' }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await reqJson(`/api/frontend-hub/${repoId}/snapshots`, {
          method: 'POST',
          token: frontendToken,
          body: JSON.stringify({ version: 'v9.9.9' }),
        })
      ).status,
      403
    );

    // Allowed read-only endpoints for frontend-dev
    assert.equal((await reqJson('/api/repos', { token: frontendToken })).status, 200);
    assert.equal((await reqJson('/api/deploy/deployments', { token: frontendToken })).status, 200);
    assert.equal((await reqJson(`/api/frontend-hub/${repoId}`, { token: frontendToken })).status, 200);
  });

  it('synchronizes API contracts, drift detection, UI integration status, notes, and exports', async () => {
    // 1. Backend documents an endpoint (Contract-First)
    const ep1 = await reqJson<{ endpoints: Array<{ id: string; path: string }> }>(
      `/api/frontend-hub/${repoId}/endpoints`,
      {
        method: 'POST',
        token: backendToken,
        body: JSON.stringify({
          method: 'GET',
          path: '/api/v1/dossiers',
          summary: 'Lister les dossiers citoyens',
          tag: 'Dossiers',
          authRequired: true,
          backendStatus: 'ready',
          responseExample: JSON.stringify({ items: [], total: 0 }),
        }),
      }
    );
    assert.equal(ep1.status, 201);
    const createdEp = ep1.data.endpoints.find((e) => e.path === '/api/v1/dossiers');
    assert.ok(createdEp);

    // 2. Backend publishes v1.0.0 contract snapshot
    const snap = await reqJson<{ drift: { latestVersion: string; inSync: boolean } }>(
      `/api/frontend-hub/${repoId}/snapshots`,
      {
        method: 'POST',
        token: backendToken,
        body: JSON.stringify({ version: 'v1.0.0', note: 'Première version stable' }),
      }
    );
    assert.equal(snap.status, 201);
    assert.equal(snap.data.drift.latestVersion, 'v1.0.0');
    assert.equal(snap.data.drift.inSync, true);

    // 3. Backend adds a new endpoint -> drift detects +1 added
    const ep2 = await reqJson<{ drift: { inSync: boolean; added: Array<{ path: string }> } }>(
      `/api/frontend-hub/${repoId}/endpoints`,
      {
        method: 'POST',
        token: backendToken,
        body: JSON.stringify({
          method: 'POST',
          path: '/api/v1/dossiers',
          summary: 'Créer un dossier citoyen',
          tag: 'Dossiers',
          authRequired: true,
          backendStatus: 'draft',
          requestExample: JSON.stringify({ title: 'Demande extrait' }),
        }),
      }
    );
    assert.equal(ep2.status, 201);
    assert.equal(ep2.data.drift.inSync, false);
    assert.ok(ep2.data.drift.added.some((a) => a.path === '/api/v1/dossiers'));

    // 4. Frontend marks endpoint integrated with screen name
    const integ = await reqJson<{
      endpoints: Array<{ id: string; frontendStatus: string; frontendScreen: string }>;
    }>(`/api/frontend-hub/${repoId}/endpoints/${createdEp.id}/integration`, {
      method: 'PATCH',
      token: frontendToken,
      body: JSON.stringify({
        frontendStatus: 'integrated',
        frontendScreen: 'DossiersListPage.tsx',
        frontendNote: 'Branché avec pagination',
      }),
    });
    assert.equal(integ.status, 200);
    const updatedEp = integ.data.endpoints.find((e) => e.id === createdEp.id);
    assert.equal(updatedEp?.frontendStatus, 'integrated');
    assert.equal(updatedEp?.frontendScreen, 'DossiersListPage.tsx');

    // 5. Frontend submits a sync request note; Backend resolves it
    const noteRes = await reqJson<{ note: { id: string; authorRole: string; status: string } }>(
      `/api/frontend-hub/${repoId}/notes`,
      {
        method: 'POST',
        token: frontendToken,
        body: JSON.stringify({
          type: 'field-change',
          priority: 'high',
          title: 'Ajouter createdAt sur /api/v1/dossiers',
          message: 'Affichage requis dans le tableau de bord citoyen.',
          endpointRef: 'GET /api/v1/dossiers',
        }),
      }
    );
    assert.equal(noteRes.status, 201);
    assert.equal(noteRes.data.note.authorRole, 'frontend-dev');

    const resolved = await reqJson<{ note: { status: string; resolvedBy: string } }>(
      `/api/frontend-hub/${repoId}/notes/${noteRes.data.note.id}`,
      {
        method: 'PATCH',
        token: backendToken,
        body: JSON.stringify({ status: 'resolved', resolutionNote: 'Ajouté dans le commit abc123.' }),
      }
    );
    assert.equal(resolved.status, 200);
    assert.equal(resolved.data.note.status, 'resolved');
    assert.equal(resolved.data.note.resolvedBy, 'dev.back');

    // 6. Exports return valid generated artifacts
    const tsExp = await reqJson(`/api/frontend-hub/${repoId}/export?format=typescript`, {
      token: frontendToken,
    });
    assert.equal(tsExp.status, 200);
    assert.ok(tsExp.text.includes('/api/v1/dossiers'));

    const oaExp = await reqJson(`/api/frontend-hub/${repoId}/export?format=openapi`, {
      token: frontendToken,
    });
    assert.equal(oaExp.status, 200);
    assert.ok(oaExp.text.includes('"openapi": "3.1.0"'));

    const pmExp = await reqJson(`/api/frontend-hub/${repoId}/export?format=postman`, {
      token: frontendToken,
    });
    assert.equal(pmExp.status, 200);
    assert.ok(pmExp.text.includes('collection/v2.1.0'));

    const envExp = await reqJson(`/api/frontend-hub/${repoId}/export?format=env`, {
      token: frontendToken,
    });
    assert.equal(envExp.status, 200);
    assert.ok(envExp.text.includes('VITE_API_BASE_URL='));
  });
});
