import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  clearGithubAppConfig,
  clearGlobalPat,
  getGithubAppSecrets,
  getGlobalPat,
  saveGithubAppConfig,
  saveGlobalPat,
} from '../server/githubAuthStore.ts';
import {
  createGithubAppJwt,
  evaluateClassicPatCapabilities,
  evaluateGithubAppCapabilities,
  GithubApiError,
  githubRequest,
  sanitizeSecretText,
} from '../server/githubClient.ts';

describe('Phase 2 — GitHub Client, Masking, JWT & Encrypted Vault Store', () => {
  const tempRoots: string[] = [];

  after(async () => {
    delete process.env.SECOPS_WORKSPACES_ROOT;
    for (const dir of tempRoots) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('masks tokens, bearer/basic auth headers, PEM keys and URL credentials in error strings', () => {
    const fakePat = 'ghp_TestSecretToken1234567890abcd';
    const b64 = Buffer.from(`x-access-token:${fakePat}`, 'utf-8').toString('base64');
    const rawError = `Command failed: git -c AUTHORIZATION: basic ${b64} push https://x-access-token:${fakePat}@github.com/org/repo.git`;

    const clean = sanitizeSecretText(rawError, fakePat);
    assert.equal(clean.includes(fakePat), false);
    assert.equal(clean.includes(b64), false);
    assert.match(clean, /\*\*\*MASKED\*\*\*/);

    const pemSample =
      'Error with key -----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEAtest\n-----END RSA PRIVATE KEY-----';
    const cleanPem = sanitizeSecretText(pemSample);
    assert.equal(cleanPem.includes('MIIEowIBAAKCAQEAtest'), false);
    assert.match(cleanPem, /\*\*\*MASKED_PEM\*\*\*/);
  });

  it('detects missing workflow capability on classic PATs and verifies GitHub App permissions', () => {
    const withoutWorkflow = evaluateClassicPatCapabilities(['repo', 'admin:repo_hook']);
    const wfCap = withoutWorkflow.find((c) => c.capability === 'workflows');
    assert.ok(wfCap);
    assert.equal(wfCap.status, 'missing');

    const withWorkflow = evaluateClassicPatCapabilities(['repo', 'workflow', 'admin:repo_hook']);
    assert.equal(withWorkflow.every((c) => c.status === 'granted'), true);

    const appCaps = evaluateGithubAppCapabilities({
      administration: 'write',
      contents: 'write',
      workflows: 'write',
      secrets: 'write',
      webhooks: 'write',
    });
    assert.equal(appCaps.length, 5);
    assert.equal(appCaps.every((c) => c.status === 'granted'), true);
  });

  it('creates a valid RS256 GitHub App JWT verifiable with the matching public key', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const jwt = createGithubAppJwt('987654', privateKey, 1700000000);
    const parts = jwt.split('.');
    assert.equal(parts.length, 3);

    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf-8')) as {
      alg: string;
      typ: string;
    };
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf-8')) as {
      iss: string;
      iat: number;
      exp: number;
    };

    assert.equal(header.alg, 'RS256');
    assert.equal(payload.iss, '987654');
    assert.equal(payload.exp - payload.iat, 600);

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    verifier.end();
    assert.equal(verifier.verify(publicKey, parts[2], 'base64url'), true);
  });

  it('retries transient 502 responses and returns clear French error messages on 401/403/404/422', async () => {
    let attempts = 0;
    const retryFetch: typeof fetch = async () => {
      attempts += 1;
      if (attempts === 1) {
        return new Response(JSON.stringify({ message: 'Bad Gateway' }), { status: 502 });
      }
      return new Response(JSON.stringify({ login: 'secops-bot' }), {
        status: 200,
        headers: { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4999' },
      });
    };

    const ok = await githubRequest<{ login: string }>('/user', {
      token: 'ghp_RetryTestToken123456',
      fetchImpl: retryFetch,
      retryDelayBaseMs: 1,
      maxRetries: 2,
    });
    assert.equal(attempts, 2);
    assert.equal(ok.data.login, 'secops-bot');

    for (const status of [401, 403, 404, 422] as const) {
      await assert.rejects(
        () =>
          githubRequest('/user/repos', {
            method: 'POST',
            token: 'ghp_FailTestToken123456',
            maxRetries: 0,
            fetchImpl: async () =>
              new Response(JSON.stringify({ message: `Err ${status}` }), { status }),
          }),
        (err: unknown) => {
          assert.ok(err instanceof GithubApiError);
          assert.equal(err.status, status);
          assert.equal(err.message.includes('ghp_FailTestToken123456'), false);
          return true;
        }
      );
    }
  });

  it('persists GitHub App PEM and global PAT encrypted with AES-256-GCM on disk', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'secops-ghstore-'));
    tempRoots.push(tmpRoot);
    process.env.SECOPS_WORKSPACES_ROOT = tmpRoot;
    process.env.VAULT_MASTER_KEY = 'unit-test-master-key-for-aes-256-gcm';

    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    await saveGithubAppConfig({
      appId: '112233',
      installationId: '445566',
      privateKeyPem: privateKey,
      webhookSecret: 'whsec_test_secret_1234',
      appSlug: 'wilaya-secops-app',
      accountLogin: 'wilaya-org',
    });

    await saveGlobalPat('github_pat_unitTestStoredPat999999');

    const storedRaw = await fs.readFile(
      path.join(tmpRoot, '_vault', '.github-creds.json'),
      'utf-8'
    );
    assert.equal(storedRaw.includes('BEGIN PRIVATE KEY'), false);
    assert.equal(storedRaw.includes('github_pat_unitTestStoredPat999999'), false);
    assert.equal(storedRaw.includes('whsec_test_secret_1234'), false);

    const appSecrets = await getGithubAppSecrets();
    assert.ok(appSecrets);
    assert.equal(appSecrets.appId, '112233');
    assert.equal(appSecrets.installationId, '445566');
    assert.equal(appSecrets.privateKeyPem, privateKey.trim());
    assert.equal(appSecrets.webhookSecret, 'whsec_test_secret_1234');

    const restoredPat = await getGlobalPat();
    assert.equal(restoredPat, 'github_pat_unitTestStoredPat999999');

    await clearGlobalPat();
    await clearGithubAppConfig();
    assert.equal(await getGlobalPat(), undefined);
    assert.equal(await getGithubAppSecrets(), null);
  });
});
