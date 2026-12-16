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
});
