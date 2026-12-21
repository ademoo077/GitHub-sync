import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { applyNonDestructiveStackAndOverlay, createRepository } from '../server/repositoryFactory.ts';
import {
  getScaffoldDiff,
  repairScaffoldViaPr,
  ScaffoldRepairForbiddenError,
} from '../server/scaffoldRepairService.ts';
import { getTemplateById, OFFICIAL_STACK_IDS } from '../server/templates/stackTemplates.ts';
import {
  getStackSnapshotDir,
  loadTemplateManifest,
  mergeEnvExample,
  mergeGitignore,
} from '../server/templates/templateEngine.ts';

const execFileAsync = promisify(execFile);

describe('Phase 1 — Official Snapshots, Non-Destructive Overlay & Scaffold Repair', () => {
  it('ships valid manifests and complete files (including dotfiles and .gitkeep) for all 10 official stacks', async () => {
    assert.equal(OFFICIAL_STACK_IDS.length, 10);

    for (const id of OFFICIAL_STACK_IDS) {
      const manifest = await loadTemplateManifest(id);
      assert.ok(manifest, `Manifest missing for stack ${id}`);
      assert.equal(manifest.id, id);
      assert.ok(manifest.source.length > 0);
      assert.ok(manifest.version.length > 0);
      assert.ok(manifest.files.length > 0);

      const dir = getStackSnapshotDir(id);
      for (const rel of manifest.files) {
        assert.ok(!rel.startsWith('vendor/'), `Forbidden vendor/ file in ${id}: ${rel}`);
        assert.ok(!rel.startsWith('node_modules/'), `Forbidden node_modules/ file in ${id}: ${rel}`);
        assert.notEqual(rel, '.env', `Forbidden .env file in ${id}`);
        const stat = await fs.lstat(path.join(dir, rel));
        assert.ok(stat.isFile(), `Missing snapshot file ${id}/${rel}`);
      }

      assert.ok(manifest.files.includes('.env.example'), `${id} must include .env.example`);
      assert.ok(manifest.files.includes('.gitignore'), `${id} must include .gitignore`);
    }

    // Verify Laravel official specifics
    const laravelDir = getStackSnapshotDir('laravel-php');
    const composer = await fs.readFile(path.join(laravelDir, 'composer.json'), 'utf-8');
    assert.match(composer, /"minimum-stability":\s*"stable"/);
    assert.doesNotMatch(composer, /"minimum_stability"/);

    const dbCfg = await fs.readFile(path.join(laravelDir, 'config/database.php'), 'utf-8');
    assert.match(dbCfg, /env\('DB_DATABASE'/);
    assert.match(dbCfg, /env\('DB_USERNAME'/);
    assert.ok(await fs.stat(path.join(laravelDir, 'public/.htaccess')).then(() => true));
    assert.ok(await fs.stat(path.join(laravelDir, 'storage/logs/.gitignore')).then(() => true));
    assert.ok(await fs.stat(path.join(laravelDir, 'bootstrap/cache/.gitignore')).then(() => true));
    assert.ok(await fs.stat(path.join(laravelDir, 'app/Models/User.php')).then(() => true));
    assert.ok(await fs.stat(path.join(laravelDir, 'vite.config.js')).then(() => true));
    assert.ok(await fs.stat(path.join(laravelDir, 'tests/TestCase.php')).then(() => true));
  });

  it('merges .env.example without duplicating active keys or inserting real secrets', () => {
    const official = `APP_NAME=Laravel
APP_ENV=local
APP_KEY=
DB_CONNECTION=sqlite
`;
    const merged = mergeEnvExample(official, [
      { key: 'APP_ENV', value: 'production' },
      { key: 'APP_DOMAIN', value: 'alger.local' },
      { key: 'HOST_PORT', value: '8000' },
      { key: 'DB_PASSWORD', value: '' },
      { key: 'APP_DOMAIN', value: 'duplicate.local' },
    ]);

    assert.ok(merged.startsWith(official), 'Official .env.example prefix must be preserved');
    assert.equal((merged.match(/^APP_ENV=/gm) || []).length, 1);
    assert.match(merged, /^APP_ENV=local$/m, 'Existing active APP_ENV must not be overwritten');
    assert.equal((merged.match(/^APP_DOMAIN=/gm) || []).length, 1);
    assert.match(merged, /^APP_DOMAIN=alger\.local$/m);
    assert.match(merged, /^DB_PASSWORD=$/m);
  });

  it('merges .gitignore line-by-line without removing existing framework rules', () => {
    const existing = `/vendor\n/public/build\n.env\n`;
    const merged = mergeGitignore(existing, ['.env', '.env.*', '!.env.example', '/vendor', 'backups/']);
    const lines = merged.trim().split('\n');

    assert.equal(lines.filter((l) => l === '.env').length, 1);
    assert.equal(lines.filter((l) => l === '/vendor').length, 1);
    assert.ok(lines.includes('/public/build'));
    assert.ok(lines.includes('.env.*'));
    assert.ok(lines.includes('!.env.example'));
    assert.ok(lines.includes('backups/'));
  });

  it('applies platform overlay strictly without overwriting existing framework files', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'secops-overlay-'));
    try {
      const customPkg = '{"name":"custom-keep-me"}\n';
      const customCompose = 'services:\n  custom: {}\n';
      await fs.writeFile(path.join(tmpDir, 'package.json'), customPkg, 'utf-8');
      await fs.writeFile(path.join(tmpDir, 'docker-compose.yml'), customCompose, 'utf-8');

      await applyNonDestructiveStackAndOverlay({
        repoDir: tmpDir,
        name: 'Overlay Test',
        slug: 'overlay-test',
        domain: 'overlay.local',
        template: getTemplateById('react-vite'),
        environment: 'local',
        branch: 'main',
        proxyEngine: 'nginx',
        containerPort: 8080,
        hostPort: 8080,
        healthPath: '/health',
        composeYaml: 'services:\n  overwrite: {}\n',
        proxyConfigFilename: 'nginx.conf',
        proxyConfigContent: 'server {}\n',
      });

      assert.equal(await fs.readFile(path.join(tmpDir, 'package.json'), 'utf-8'), customPkg);
      assert.equal(
        await fs.readFile(path.join(tmpDir, 'docker-compose.yml'), 'utf-8'),
        customCompose
      );
      assert.ok(await fs.stat(path.join(tmpDir, 'vite.config.ts')).then(() => true));
      assert.ok(await fs.stat(path.join(tmpDir, 'Dockerfile')).then(() => true));
      assert.ok(await fs.stat(path.join(tmpDir, 'SECURITY.md')).then(() => true));
      assert.ok(await fs.stat(path.join(tmpDir, 'public/.gitkeep')).then(() => true));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('creates a full Laravel sandbox repo with dotfiles tracked and repairs missing files without overwriting', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'secops-p1-ws-'));
    const prevWs = process.env.SECOPS_WORKSPACES_ROOT;
    const prevData = process.env.SECOPS_DATA_DIR;
    process.env.SECOPS_WORKSPACES_ROOT = tmpRoot;
    process.env.SECOPS_DATA_DIR = path.join(tmpRoot, '_data');

    try {
      const created = await createRepository({
        name: 'Test Laravel Official',
        mode: 'sandbox',
        templateId: 'laravel-php',
      });
      const repoId = created.repo.id;
      const repoDir = created.repo.absoluteWorkspacePath!;

      assert.equal(created.repo.templateId, 'laravel-php');

      const { stdout: trackedOut } = await execFileAsync('git', ['ls-files'], { cwd: repoDir });
      const tracked = new Set(trackedOut.trim().split('\n'));
      assert.ok(tracked.has('.env.example'), '.env.example must be tracked in git');
      assert.ok(tracked.has('.editorconfig'), '.editorconfig must be tracked in git');
      assert.ok(tracked.has('.gitattributes'), '.gitattributes must be tracked in git');
      assert.ok(tracked.has('public/.htaccess'), 'public/.htaccess must be tracked in git');
      assert.ok(tracked.has('storage/logs/.gitignore'), 'storage/logs/.gitignore must be tracked');

      // Simulate an incomplete existing repo by deleting 2 files and customizing README/artisan
      await fs.rm(path.join(repoDir, 'vite.config.js'));
      await fs.rm(path.join(repoDir, 'app/Models/User.php'));
      const customMarker = '// CUSTOM USER MODIFICATION\n';
      const origArtisan = await fs.readFile(path.join(repoDir, 'artisan'), 'utf-8');
      await fs.writeFile(path.join(repoDir, 'artisan'), origArtisan + customMarker, 'utf-8');
      await execFileAsync('git', ['add', '-A'], { cwd: repoDir });
      await execFileAsync('git', ['commit', '-m', 'test: remove 2 files and edit artisan'], {
        cwd: repoDir,
      });

      const diff = await getScaffoldDiff(repoId);
      assert.equal(diff.templateId, 'laravel-php');
      assert.deepEqual(diff.missingFiles, ['app/Models/User.php', 'vite.config.js']);

      // Server-side RBAC: frontend-dev must be rejected on backend repo
      await assert.rejects(
        () =>
          repairScaffoldViaPr(repoId, {
            actor: 'frontend-dev',
            actorRole: 'frontend-dev',
          }),
        ScaffoldRepairForbiddenError
      );

      // backend-dev creates repair branch cleanly without overwriting artisan
      const repair = await repairScaffoldViaPr(repoId, {
        actor: 'backend-dev',
        actorRole: 'backend-dev',
      });
      assert.equal(repair.ok, true);
      assert.match(repair.branch, /^chore\/repair-scaffolding-/);
      assert.deepEqual(repair.addedFiles.sort(), ['app/Models/User.php', 'vite.config.js']);

      // Original branch (develop, default since Phase 2) stays untouched until PR merge
      const { stdout: headBranch } = await execFileAsync(
        'git',
        ['rev-parse', '--abbrev-ref', 'HEAD'],
        { cwd: repoDir }
      );
      assert.equal(headBranch.trim(), 'develop');

      // Verify customized artisan on repair branch was NOT overwritten
      const { stdout: repairArtisan } = await execFileAsync(
        'git',
        ['show', `${repair.branch}:artisan`],
        { cwd: repoDir }
      );
      assert.ok(repairArtisan.includes(customMarker), 'Existing file must never be overwritten');
      const { stdout: repairVite } = await execFileAsync(
        'git',
        ['show', `${repair.branch}:vite.config.js`],
        { cwd: repoDir }
      );
      assert.ok(repairVite.length > 0);
    } finally {
      if (prevWs === undefined) delete process.env.SECOPS_WORKSPACES_ROOT;
      else process.env.SECOPS_WORKSPACES_ROOT = prevWs;
      if (prevData === undefined) delete process.env.SECOPS_DATA_DIR;
      else process.env.SECOPS_DATA_DIR = prevData;
      await fs.rm(tmpRoot, { recursive: true, force: true });
    }
  });
});
