import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.SECOPS_NO_LISTEN = '1';

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'secops-phase4-test-'));
process.env.SECOPS_WORKSPACES_ROOT = tempRoot;
process.env.SESSION_SECRET = 'test-session-secret-key-min-32-chars!!';
process.env.VAULT_MASTER_KEY = 'test-vault-master-key-min-32-chars!!';

const { createApp } = await import('../server.ts');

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

async function reqSse(
  urlPath: string,
  token: string,
  body: Record<string, unknown>
): Promise<Array<{ step: string; status: string; error?: string; repo?: { repo: { id: string } }; quickstart?: { cloneUrl: string; defaultBranch: string; commands: string[] } }>> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  assert.equal(res.status, 200);
  const text = await res.text();
  return text
    .split('\n\n')
    .map((frame) => frame.split('\n').find((l) => l.startsWith('data: ')))
    .filter((l): l is string => Boolean(l))
    .map((l) => JSON.parse(l.slice(6)));
}

describe('Phase 4 — Safe creation defaults, SSE progress stream & quickstart', () => {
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
    leadToken = setup.data.token;

    await reqJson('/api/auth/users', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({
        username: 'dev.back',
        password: 'BackPassword123!',
        role: 'backend-dev',
      }),
    });
    await reqJson('/api/auth/users', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({
        username: 'dev.front',
        password: 'FrontPassword123!',
        role: 'frontend-dev',
      }),
    });

    backendToken = (
      await reqJson<{ token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: 'dev.back', password: 'BackPassword123!' }),
      })
    ).data.token;
    frontendToken = (
      await reqJson<{ token: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: 'dev.front', password: 'FrontPassword123!' }),
      })
    ).data.token;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('serves non-sensitive, role-filtered templates via GET /api/repos/creation-defaults', async () => {
    type Defs = {
      githubReady: boolean;
      defaultOrg: string | null;
      allowedKind: string;
      templates: Array<{ id: string; kind: string }>;
    };

    const leadDefs = await reqJson<Defs>('/api/repos/creation-defaults', { token: leadToken });
    const beDefs = await reqJson<Defs>('/api/repos/creation-defaults', { token: backendToken });
    const feDefs = await reqJson<Defs>('/api/repos/creation-defaults', { token: frontendToken });

    assert.equal(leadDefs.status, 200);
    assert.equal(beDefs.status, 200);
    assert.equal(feDefs.status, 200);

    assert.equal(leadDefs.data.allowedKind, 'all');
    assert.equal(leadDefs.data.templates.length, 9);

    assert.equal(beDefs.data.allowedKind, 'backend');
    assert.ok(beDefs.data.templates.length >= 5);
    assert.ok(beDefs.data.templates.every((t) => t.kind === 'backend'));

    assert.equal(feDefs.data.allowedKind, 'frontend');
    assert.ok(feDefs.data.templates.length >= 4);
    assert.ok(feDefs.data.templates.every((t) => t.kind === 'frontend'));

    // Never leak credentials/capabilities on the developer-accessible endpoint
    const rawKeys = Object.keys(feDefs.data);
    for (const forbidden of ['githubUsername', 'scopes', 'capabilities', 'globalPatStored', 'token']) {
      assert.equal(rawKeys.includes(forbidden), false);
    }
  });

  it('streams real server-side progress steps and quickstart commands on POST /api/repos/create-stream', async () => {
    const beEvents = await reqSse('/api/repos/create-stream', backendToken, {
      mode: 'sandbox',
      name: 'api-rh-alger',
      templateId: 'laravel-php',
    });

    const steps = beEvents.map((e) => e.step);
    assert.ok(steps.includes('validate'));
    assert.ok(steps.includes('github_repo'));
    assert.ok(steps.includes('scaffold'));
    assert.ok(steps.includes('branches'));

    const done = beEvents.find((e) => e.step === 'done');
    assert.ok(done);
    assert.equal(done.status, 'completed');
    assert.equal(done.quickstart?.defaultBranch, 'develop');
    assert.ok(done.quickstart?.commands.some((c) => c.includes('composer install')));
    assert.ok(done.quickstart?.commands.some((c) => c.includes('php artisan key:generate')));

    // frontend-dev gets real progress error when attempting a backend stack
    const blockedEvents = await reqSse('/api/repos/create-stream', frontendToken, {
      mode: 'sandbox',
      name: 'spoof-api',
      templateId: 'laravel-php',
    });
    const blockedDone = blockedEvents.find((e) => e.step === 'done');
    assert.ok(blockedDone);
    assert.equal(blockedDone.status, 'failed');
    assert.match(blockedDone.error || '', /refusée/i);

    // frontend-dev succeeds with react-vite and receives frontend quickstart commands
    const feEvents = await reqSse('/api/repos/create-stream', frontendToken, {
      mode: 'sandbox',
      name: 'web-rh-alger',
      templateId: 'react-vite',
    });
    const feDone = feEvents.find((e) => e.step === 'done');
    assert.ok(feDone);
    assert.equal(feDone.status, 'completed');
    assert.ok(feDone.quickstart?.commands.some((c) => c.includes('npm run dev')));
  });

  it('blocks developer github-create when server GitHub auth is not yet configured', async () => {
    const res = await reqJson<{ error: string }>('/api/repos', {
      method: 'POST',
      token: backendToken,
      body: JSON.stringify({
        mode: 'github-create',
        name: 'needs-gh',
        templateId: 'nestjs-node',
        privateRepo: false,
      }),
    });
    assert.equal(res.status, 400);
    assert.match(res.data.error, /GitHub/i);
  });
});
