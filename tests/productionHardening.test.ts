import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

process.env.SECOPS_NO_LISTEN = '1';

const prevRoot = process.env.SECOPS_WORKSPACES_ROOT;
const prevSecret = process.env.SESSION_SECRET;
const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'gitsync-hardening-'));
process.env.SECOPS_WORKSPACES_ROOT = tmpRoot;
process.env.SESSION_SECRET = 'test-persistent-secret-key-at-least-32-chars!!';

const { createApp } = await import('../server.ts');
const {
  authenticateOperator,
  flushAuthSecurityState,
  initAuthSecurityState,
  issueSessionToken,
  revokeSessionToken,
  setupInitialOperator,
  verifySessionToken,
} = await import('../server/authService.ts');
const { atomicWriteJson, safeReadJson, updateJsonFile } = await import('../server/storageEngine.ts');

describe('Production Hardening — Atomic Storage, Persistent Auth State & Realtime SSE', () => {
  let server: http.Server | null = null;
  let baseUrl = '';
  let adminToken = '';

  before(async () => {
    const app = await createApp({ attachFrontend: false, startSchedulers: false });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server!.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const session = await setupInitialOperator('secops.test', 'StrongPass#2026');
    adminToken = session.token;
  });

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (prevRoot === undefined) delete process.env.SECOPS_WORKSPACES_ROOT;
    else process.env.SECOPS_WORKSPACES_ROOT = prevRoot;
    if (prevSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSecret;
    await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  });

  it('serializes 25 concurrent updateJsonFile mutations with zero lost updates', async () => {
    const target = path.join(tmpRoot, '_test', 'concurrent.json');
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        updateJsonFile<number[], number>(target, [], (arr) => ({
          next: [...arr, i],
          result: arr.length + 1,
        }))
      )
    );
    const finalArr = await safeReadJson<number[]>(target, []);
    assert.equal(finalArr.length, 25);
    assert.equal(new Set(finalArr).size, 25);
  });

  it('recovers valid data from .bak snapshot when primary JSON is corrupted', async () => {
    const target = path.join(tmpRoot, '_test', 'backup-recover.json');
    await atomicWriteJson(target, { ok: true, rev: 1 }, { keepBackup: true });
    await atomicWriteJson(target, { ok: true, rev: 2 }, { keepBackup: true });
    // Corrupt the primary file
    await fs.writeFile(target, '{broken json', 'utf-8');
    const recovered = await safeReadJson<{ ok: boolean; rev: number }>(target, { ok: false, rev: 0 });
    assert.equal(recovered.ok, true);
    assert.equal(recovered.rev, 1);
  });

  it('persists revoked tokens and brute-force rate limits across restart reload', async () => {
    const tok = issueSessionToken('secops.test', 'secops-lead', 'SecOps');
    assert.ok(verifySessionToken(tok));
    revokeSessionToken(tok);
    assert.equal(verifySessionToken(tok), null);

    // Exhaust failed attempts for an IP
    for (let i = 0; i < 8; i += 1) {
      await assert.rejects(() =>
        authenticateOperator('secops.test', 'WrongPass!', '203.0.113.42')
      );
    }
    await assert.rejects(
      () => authenticateOperator('secops.test', 'StrongPass#2026', '203.0.113.42'),
      /Trop de tentatives/
    );

    await flushAuthSecurityState();

    // Simulate server restart reloading state from disk
    await initAuthSecurityState(true);
    assert.equal(verifySessionToken(tok), null);
    await assert.rejects(
      () => authenticateOperator('secops.test', 'StrongPass#2026', '203.0.113.42'),
      /Trop de tentatives/
    );
  });

  it('protects /api/events and broadcasts live updates to connected teammates', async () => {
    // 1. Anonymous request rejected
    const unauthRes = await fetch(`${baseUrl}/api/events`);
    assert.equal(unauthRes.status, 401);

    // 2. Connect authenticated SSE stream
    const controller = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events`, {
      headers: {
        Authorization: `Bearer ${adminToken}`,
        Accept: 'text/event-stream',
      },
      signal: controller.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.ok(sseRes.body);

    const reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    let collected = '';

    const readUntil = async (needle: string): Promise<void> => {
      const deadline = Date.now() + 4000;
      while (Date.now() < deadline) {
        if (collected.includes(needle)) return;
        const { value, done } = await reader.read();
        if (done) break;
        collected += decoder.decode(value, { stream: true });
      }
      assert.ok(collected.includes(needle), `Expected SSE stream to include "${needle}", got:\n${collected}`);
    };

    await readUntil('event: connected');
    await readUntil('event: presence:update');

    // 3. Trigger a feedback creation — should broadcast live feedback:updated event
    const fbRes = await fetch(`${baseUrl}/api/feedbacks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        title: 'Test temps réel',
        message: 'Vérification diffusion SSE en direct pour toute l’équipe.',
        category: 'feature',
        priority: 'medium',
      }),
    });
    assert.equal(fbRes.status, 201);

    await readUntil('event: feedback:updated');
    controller.abort();
    await reader.cancel().catch(() => {});
  });
});
