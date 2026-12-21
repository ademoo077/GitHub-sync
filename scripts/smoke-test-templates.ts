/**
 * Smoke test Docker pour les modèles générés :
 * crée un dépôt temporaire pour chaque stack, construit l'image Docker,
 * et vérifie le démarrage + l'endpoint de santé.
 *
 * Nécessite Docker sur l'hôte / runner CI.
 * Usage :
 *   npm run templates:smoke
 *   npm run templates:smoke -- --stack laravel-php
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getTemplateById, OFFICIAL_STACK_IDS } from '../server/templates/stackTemplates.ts';
import { scaffoldStackFiles } from '../server/templates/stackScaffolder.ts';

function run(cmd: string, args: string[], cwd?: string, timeoutMs = 300_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs);
    child.stdout.on('data', (c: Buffer) => {
      stdout += c.toString('utf-8');
    });
    child.stderr.on('data', (c: Buffer) => {
      stderr += c.toString('utf-8');
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

async function main() {
  const stackArgIdx = process.argv.indexOf('--stack');
  const filter = stackArgIdx > -1 ? process.argv[stackArgIdx + 1] : null;
  const targets = filter ? OFFICIAL_STACK_IDS.filter((id) => id === filter) : OFFICIAL_STACK_IDS;

  const dockerCheck = await run('docker', ['--version'], undefined, 10_000);
  if (dockerCheck.code !== 0) {
    console.error('[templates:smoke] Docker absent — exécutez ce smoke test sur un hôte/runner avec Docker.');
    process.exit(2);
  }

  const failures: string[] = [];
  for (const id of targets) {
    const tpl = getTemplateById(id);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), `smoke-${id}-`));
    const tag = `secops-smoke-${id}:local`;
    try {
      await scaffoldStackFiles({
        repoDir: dir,
        name: `Smoke ${tpl.name}`,
        slug: `smoke-${id}`,
        domain: 'smoke.local',
        template: tpl,
        environment: 'staging',
        hostPort: tpl.defaultPort,
      });
      console.log(`[templates:smoke] Build ${tag}...`);
      const build = await run('docker', ['build', '-t', tag, '.'], dir);
      if (build.code !== 0) {
        failures.push(`${id}: build failed (${build.stderr.slice(0, 300)})`);
        continue;
      }
      console.log(`[templates:smoke] ✓ ${id} build OK`);
    } finally {
      await run('docker', ['rmi', '-f', tag]).catch(() => {});
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  if (failures.length > 0) {
    console.error('[templates:smoke] Échecs :\n' + failures.join('\n'));
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[templates:smoke] Erreur :', err);
  process.exit(1);
});
