import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { generateCiCdWorkflowYaml } from '../server/cicdPreviewService.ts';
import { completeBranchSetup } from '../server/gitService.ts';
import { applyRepoBranchProtection, setGithubDefaultBranch } from '../server/githubClient.ts';
import { createRepository } from '../server/repositoryFactory.ts';

const execFileAsync = promisify(execFile);

describe('Phase 2 — Branches main/develop, CI/CD Routing, Free-Plan Protection & Resume', () => {
  it('creates both main (prod) and develop (staging, default) from the exact same initial commit', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'secops-p2-ws-'));
    const prevWs = process.env.SECOPS_WORKSPACES_ROOT;
    const prevData = process.env.SECOPS_DATA_DIR;
    process.env.SECOPS_WORKSPACES_ROOT = tmpRoot;
    process.env.SECOPS_DATA_DIR = path.join(tmpRoot, '_data');

    try {
      const created = await createRepository({
        name: 'Phase 2 Branches Test',
        mode: 'sandbox',
        templateId: 'react-vite',
      });
      const repoDir = created.repo.absoluteWorkspacePath!;

      assert.equal(created.repo.branch, 'develop');
      assert.equal(created.currentBranch, 'develop');
      assert.ok(created.branches.includes('main'));
      assert.ok(created.branches.includes('develop'));
      assert.equal(created.repo.branchSetup?.defaultBranch, 'develop');
      assert.equal(created.repo.branchSetup?.mainPushed, true);
      assert.equal(created.repo.branchSetup?.developPushed, true);
      assert.equal(created.repo.branchSetup?.pendingSteps.length, 0);

      const { stdout: mainSha } = await execFileAsync('git', ['rev-parse', 'main'], { cwd: repoDir });
      const { stdout: devSha } = await execFileAsync('git', ['rev-parse', 'develop'], { cwd: repoDir });
      assert.equal(mainSha.trim(), devSha.trim(), 'main and develop must share the same initial commit');

      // Resuming on an already-configured repo is idempotent
      const resumed = await completeBranchSetup(created.repo.id);
      assert.equal(resumed.repo.branch, 'develop');
      assert.equal(resumed.repo.branchSetup?.pendingSteps.length, 0);
    } finally {
      if (prevWs === undefined) delete process.env.SECOPS_WORKSPACES_ROOT;
      else process.env.SECOPS_WORKSPACES_ROOT = prevWs;
      if (prevData === undefined) delete process.env.SECOPS_DATA_DIR;
      else process.env.SECOPS_DATA_DIR = prevData;
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });

  it('routes CI/CD triggers and deploy jobs strictly between develop (staging) and main (production)', () => {
    const yaml = generateCiCdWorkflowYaml({
      slug: 'portail-citoyen',
      templateId: 'laravel-php',
      domain: 'citoyen.alger.dz',
      port: 8000,
      healthPath: '/api/health',
      proxyEngine: 'nginx',
      branch: 'develop',
    });

    assert.match(yaml, /push:\s*\n\s*branches:\s*\n\s*-\s*"main"\s*\n\s*-\s*"develop"/);
    assert.match(yaml, /pull_request:\s*\n\s*branches:\s*\n\s*-\s*"main"\s*\n\s*-\s*"develop"/);
    assert.match(yaml, /deploy-staging:[\s\S]*if:\s*github\.event_name == 'push' && github\.ref == 'refs\/heads\/develop'/);
    assert.match(yaml, /deploy-production:[\s\S]*if:\s*github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
    assert.match(yaml, /name:\s*staging/);
    assert.match(yaml, /name:\s*production/);
    assert.doesNotMatch(yaml, /if:[^\n]*secrets\./);
  });

  it('handles free GitHub plan branch protection restrictions (403/422) gracefully with a warning', async () => {
    const fake403Fetch = async () =>
      new Response(JSON.stringify({ message: 'Upgrade to GitHub Pro or make this repository public to enable this feature.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });

    const prot403 = await applyRepoBranchProtection({
      ownerRepo: 'wilaya/private-repo',
      branch: 'main',
      token: 'ghp_test',
      fetchImpl: fake403Fetch as unknown as typeof fetch,
    });
    assert.equal(prot403.applied, false);
    assert.ok(prot403.warning && prot403.warning.includes('403'));

    const fake422Fetch = async () =>
      new Response(JSON.stringify({ message: 'Validation Failed' }), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      });
    const prot422 = await applyRepoBranchProtection({
      ownerRepo: 'wilaya/private-repo',
      branch: 'main',
      token: 'ghp_test',
      fetchImpl: fake422Fetch as unknown as typeof fetch,
    });
    assert.equal(prot422.applied, false);
    assert.ok(prot422.warning && prot422.warning.includes('422'));

    const defOkFetch = async () =>
      new Response(JSON.stringify({ default_branch: 'develop' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    const defRes = await setGithubDefaultBranch({
      ownerRepo: 'wilaya/private-repo',
      branch: 'develop',
      token: 'ghp_test',
      fetchImpl: defOkFetch as unknown as typeof fetch,
    });
    assert.equal(defRes.applied, true);
  });
});
