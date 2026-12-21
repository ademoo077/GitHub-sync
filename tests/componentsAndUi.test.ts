import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type { Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.SECOPS_NO_LISTEN = '1';

const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'secops-components-test-'));
process.env.SECOPS_WORKSPACES_ROOT = tempRoot;
process.env.SESSION_SECRET = 'test-session-secret-key-min-32-chars!!';
process.env.VAULT_MASTER_KEY = 'test-vault-master-key-min-32-chars!!';

const { createApp } = await import('../server.ts');
const {
  PINNED_COMPONENT_IMAGES,
  buildComponentComposeYaml,
} = await import('../server/componentService.ts');
const { buildComposeFile, listDeployTemplates } = await import(
  '../server/deployPlatformService.ts'
);
const { listCreationTemplatesForRole } = await import('../server/repoQuickstartService.ts');
const { listAuditLogs } = await import('../server/secopsWorkflowService.ts');

let server: Server;
let baseUrl = '';
let leadToken = '';
let backendToken = '';
let frontendToken = '';
let projectId = '';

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

describe('Project Components, PostgreSQL 18, Garage S3, RBAC & Simplified Creation Metadata', () => {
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
    assert.equal(loginBe.status, 200);
    backendToken = loginBe.data.token;

    const loginFe = await reqJson<{ token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'dev.front', password: 'FrontPassword123!' }),
    });
    assert.equal(loginFe.status, 200);
    frontendToken = loginFe.data.token;

    const projRes = await reqJson<{ project: { id: string } }>('/api/projects', {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({ name: 'Portail Citoyen' }),
    });
    assert.equal(projRes.status, 201);
    projectId = projRes.data.project.id;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it('pins PostgreSQL 18.7 (/var/lib/postgresql), Redis 8.2.13, and Garage S3 v2.6.0', () => {
    assert.equal(PINNED_COMPONENT_IMAGES.postgres.image, 'postgres:18.7-alpine');
    assert.equal(PINNED_COMPONENT_IMAGES.postgres.volumeMountPath, '/var/lib/postgresql');
    assert.equal(PINNED_COMPONENT_IMAGES.redis.image, 'redis:8.2.13-alpine');
    assert.equal(PINNED_COMPONENT_IMAGES.redis.volumeMountPath, '/data');
    assert.equal(PINNED_COMPONENT_IMAGES.s3.image, 'dxflrs/garage:v2.6.0');
  });

  it('uses /var/lib/postgresql (not /var/lib/postgresql/data) in deployPlatformService compose', () => {
    const pgTemplate = listDeployTemplates().find((t) => t.id === 'postgres-redis');
    assert.ok(pgTemplate, 'postgres-redis template should exist');
    assert.equal(pgTemplate.runtimeImage, 'postgres:18.7-alpine');
    const compose = buildComposeFile({
      slug: 'demo-pg',
      template: pgTemplate,
      domain: 'demo.internal',
      proxyEngine: 'nginx',
      cpuLimit: '1.0',
      memoryLimitMb: 512,
      hardenRuntime: true,
    });
    assert.match(compose, /postgres:18\.7-alpine/);
    assert.match(compose, /\/var\/lib\/postgresql\b/);
    assert.doesNotMatch(compose, /\/var\/lib\/postgresql\/data/);
  });

  it('returns shortName for all roles and hides technical metadata from developers', () => {
    const leadItems = listCreationTemplatesForRole('secops-lead');
    const beItems = listCreationTemplatesForRole('backend-dev');
    const feItems = listCreationTemplatesForRole('frontend-dev');

    assert.ok(leadItems.length >= 9);
    assert.ok(beItems.length > 0 && beItems.every((i) => i.kind === 'backend'));
    assert.ok(feItems.length > 0 && feItems.every((i) => i.kind === 'frontend'));

    for (const item of [...leadItems, ...beItems, ...feItems]) {
      assert.ok(item.shortName && item.shortName.length > 0);
    }

    assert.ok(leadItems[0].runtimeImage, 'secops-lead should receive runtimeImage');
    assert.equal(beItems[0].runtimeImage, undefined, 'backend-dev should not receive runtimeImage');
    assert.equal(feItems[0].runtimeImage, undefined, 'frontend-dev should not receive runtimeImage');
    assert.equal(beItems[0].recommendedCpu, undefined);
    assert.equal(feItems[0].recommendedCpu, undefined);
  });

  it('enforces RBAC matrix on staging/production components, encrypts secrets at rest, and generates isolated compose manifests', async () => {
    // 1. backend-dev creates staging Postgres -> 201
    const pgCreate = await reqJson<{
      component: { id: string; environment: string; port: number; volumeMountPath: string; secretRef: string };
      credentials: { type: string; password: string; database: string; username: string; url: string; envBlock: string };
    }>(`/api/projects/${projectId}/components`, {
      method: 'POST',
      token: backendToken,
      body: JSON.stringify({ type: 'postgres', name: 'db-principale', environment: 'staging' }),
    });
    assert.equal(pgCreate.status, 201);
    const pgId = pgCreate.data.component.id;
    const pgPassword = pgCreate.data.credentials.password;
    assert.equal(pgCreate.data.component.environment, 'staging');
    assert.equal(pgCreate.data.component.volumeMountPath, '/var/lib/postgresql');
    assert.ok(pgPassword.length >= 20);
    assert.match(pgCreate.data.credentials.envBlock, /DATABASE_URL=/);

    // 2. backend-dev CANNOT create production Postgres -> 403
    const beProdCreate = await reqJson(`/api/projects/${projectId}/components`, {
      method: 'POST',
      token: backendToken,
      body: JSON.stringify({ type: 'postgres', name: 'db-prod', environment: 'production' }),
    });
    assert.equal(beProdCreate.status, 403);

    // 3. frontend-dev CANNOT create staging component -> 403
    const feCreate = await reqJson(`/api/projects/${projectId}/components`, {
      method: 'POST',
      token: frontendToken,
      body: JSON.stringify({ type: 'redis', name: 'cache-fe', environment: 'staging' }),
    });
    assert.equal(feCreate.status, 403);

    // 4. secops-lead creates production S3 (Garage) -> 201 with bucket-scoped key only
    const s3Create = await reqJson<{
      component: { id: string; environment: string; image: string; bucket?: string; secretRef: string };
      credentials: {
        type: string;
        accessKey: string;
        secretKey: string;
        bucket: string;
        scopedToBucket: boolean;
        adminToken?: string;
        envBlock: string;
      };
    }>(`/api/projects/${projectId}/components`, {
      method: 'POST',
      token: leadToken,
      body: JSON.stringify({ type: 's3', name: 'fichiers-citoyens', environment: 'production' }),
    });
    assert.equal(s3Create.status, 201);
    const s3Id = s3Create.data.component.id;
    assert.equal(s3Create.data.component.image, 'dxflrs/garage:v2.6.0');
    assert.equal(s3Create.data.credentials.scopedToBucket, true);
    assert.equal(s3Create.data.credentials.adminToken, undefined);
    assert.match(s3Create.data.credentials.envBlock, /AWS_BUCKET=/);

    // 5. Verify registry has NO plaintext secrets and vault file uses AES-256-GCM ciphertext
    const registryRaw = await fs.readFile(path.join(tempRoot, 'components.json'), 'utf-8');
    assert.ok(!registryRaw.includes(pgPassword), 'components.json must not contain plaintext postgres password');
    assert.ok(!registryRaw.includes(s3Create.data.credentials.secretKey), 'components.json must not contain plaintext S3 secretKey');

    const vaultFileRaw = await fs.readFile(
      path.join(tempRoot, '_vault', 'components', `${pgCreate.data.component.secretRef}.vault.json`),
      'utf-8'
    );
    assert.ok(!vaultFileRaw.includes(pgPassword), 'vault file must store encrypted ciphertext only');
    const vaultJson = JSON.parse(vaultFileRaw);
    assert.ok(vaultJson.encryptedPayload?.iv && vaultJson.encryptedPayload?.tag && vaultJson.encryptedPayload?.ciphertext);

    const s3VaultRaw = await fs.readFile(
      path.join(tempRoot, '_vault', 'components', `${s3Create.data.component.secretRef}.vault.json`),
      'utf-8'
    );
    const s3Vault = JSON.parse(s3VaultRaw);
    assert.ok(s3Vault.encryptedAdminToken?.ciphertext, 'Garage admin token must be stored encrypted separately');

    // 6. Compose manifest assertions (PG18 mount, loopback bind, internal network, healthcheck, limits)
    const pgComposeRes = await reqJson<{ composeYaml: string }>(`/api/components/${pgId}/compose`, {
      token: backendToken,
    });
    assert.equal(pgComposeRes.status, 200);
    const yaml = pgComposeRes.data.composeYaml;
    assert.match(yaml, /postgres:18\.7-alpine/);
    assert.match(yaml, /\/var\/lib\/postgresql\b/);
    assert.doesNotMatch(yaml, /\/var\/lib\/postgresql\/data/);
    assert.match(yaml, /127\.0\.0\.1:\d+:5432/);
    assert.match(yaml, /internal: true/);
    assert.match(yaml, /healthcheck:/);
    assert.match(yaml, /cpus:/);
    assert.match(yaml, /memory:/);

    const redisCompose = buildComponentComposeYaml({
      id: 'comp-test',
      projectId,
      type: 'redis',
      name: 'cache',
      slug: 'cache',
      environment: 'staging',
      status: 'ready-compose',
      runtimeMode: 'compose-ready',
      host: '127.0.0.1',
      internalHost: 'redis-cache-staging',
      port: 16380,
      internalPort: 6379,
      secretRef: 'ref-test',
      engine: 'redis-8.2',
      image: 'redis:8.2.13-alpine',
      volumeName: 'vol-redis-test',
      volumeMountPath: '/data',
      networkName: 'proj_test_staging_internal',
      cpuLimit: '0.5',
      memoryLimitMb: 512,
      healthcheckSummary: 'redis-cli ping',
      createdBy: 'lead.ops',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    assert.match(redisCompose, /redis:8\.2\.13-alpine/);
    assert.match(redisCompose, /127\.0\.0\.1:16380:6379/);
    assert.match(redisCompose, /requirepass/);

    // 7. frontend-dev lists metadata WITHOUT secrets and gets 403 on reveal/restart/regenerate/delete
    const feList = await reqJson<{ components: Array<{ id: string; credentialsMasked: Record<string, string>; permissions: { canReveal: boolean; canDelete: boolean } }> }>(
      `/api/projects/${projectId}/components`,
      { token: frontendToken }
    );
    assert.equal(feList.status, 200);
    assert.equal(feList.data.components.length, 2);
    assert.equal(feList.data.components[0].permissions.canReveal, false);
    assert.equal(feList.data.components[0].permissions.canDelete, false);
    assert.ok(!JSON.stringify(feList.data).includes(pgPassword));

    assert.equal((await reqJson(`/api/components/${pgId}/credentials`, { method: 'POST', token: frontendToken })).status, 403);
    assert.equal((await reqJson(`/api/components/${pgId}/restart`, { method: 'POST', token: frontendToken })).status, 403);
    assert.equal((await reqJson(`/api/components/${pgId}/regenerate`, { method: 'POST', token: frontendToken })).status, 403);
    assert.equal((await reqJson(`/api/components/${pgId}`, { method: 'DELETE', token: frontendToken, body: JSON.stringify({ confirmName: 'db-principale' }) })).status, 403);

    // 8. backend-dev can reveal/restart/regenerate staging, NOT production or delete
    const beRevealStaging = await reqJson<{ credentials: { password: string } }>(`/api/components/${pgId}/credentials`, {
      method: 'POST',
      token: backendToken,
    });
    assert.equal(beRevealStaging.status, 200);
    assert.equal(beRevealStaging.data.credentials.password, pgPassword);

    const beRevealProd = await reqJson(`/api/components/${s3Id}/credentials`, {
      method: 'POST',
      token: backendToken,
    });
    assert.equal(beRevealProd.status, 403);

    const beRegen = await reqJson<{ credentials: { password: string } }>(`/api/components/${pgId}/regenerate`, {
      method: 'POST',
      token: backendToken,
    });
    assert.equal(beRegen.status, 200);
    assert.notEqual(beRegen.data.credentials.password, pgPassword);

    const beRestart = await reqJson(`/api/components/${pgId}/restart`, {
      method: 'POST',
      token: backendToken,
    });
    assert.equal(beRestart.status, 200);

    const beDelete = await reqJson(`/api/components/${pgId}`, {
      method: 'DELETE',
      token: backendToken,
      body: JSON.stringify({ confirmName: 'db-principale' }),
    });
    assert.equal(beDelete.status, 403);

    // 9. secops-lead delete requires exact confirmName and writes pre-deletion backup snapshot
    const badDelete = await reqJson(`/api/components/${s3Id}`, {
      method: 'DELETE',
      token: leadToken,
      body: JSON.stringify({ confirmName: 'mauvais-nom' }),
    });
    assert.equal(badDelete.status, 400);

    const okDelete = await reqJson<{ ok: boolean; backupPath: string }>(`/api/components/${s3Id}`, {
      method: 'DELETE',
      token: leadToken,
      body: JSON.stringify({ confirmName: 'fichiers-citoyens' }),
    });
    assert.equal(okDelete.status, 200);
    assert.equal(okDelete.data.ok, true);
    assert.ok(!path.isAbsolute(okDelete.data.backupPath), 'API should return safe filename, not server filesystem path');
    const stat = await fs.stat(path.join(tempRoot, '_backups', 'components', okDelete.data.backupPath));
    assert.ok(stat.size > 0, 'Pre-delete backup snapshot must exist');

    // 10. Audit log contains all component actions & denials
    const logs = await listAuditLogs(200);
    const actions = new Set(logs.map((l) => l.action));
    assert.ok(actions.has('component.create'));
    assert.ok(actions.has('component.create.denied'));
    assert.ok(actions.has('component.credentials.reveal'));
    assert.ok(actions.has('component.credentials.denied'));
    assert.ok(actions.has('component.credentials.regenerate'));
    assert.ok(actions.has('component.restart'));
    assert.ok(actions.has('component.delete'));
    assert.ok(actions.has('component.delete.denied'));
  });
});
