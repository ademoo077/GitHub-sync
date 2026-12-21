/**
 * Rafraîchit les modèles officiels stockés dans server/templates/stacks/<id>/
 * en exécutant les générateurs officiels dans des conteneurs Docker aux versions épinglées.
 *
 * Usage :
 *   npm run templates:refresh                  # Tous les 9 stacks
 *   npm run templates:refresh -- --stack laravel-php
 *   npm run templates:refresh -- --dry-run     # Affiche les commandes sans exécuter Docker
 *   npm run templates:refresh -- --check-docker
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEFAULT_OUT_DIR = path.join(ROOT_DIR, 'server', 'templates', 'stacks');

export interface StackGeneratorSpec {
  id: string;
  name: string;
  kind: 'backend' | 'frontend';
  source: string;
  version: string;
  dockerImage: string;
  generatorCommand: string;
  dockerScript: string;
}

export interface TemplateManifest {
  id: string;
  name: string;
  kind: 'backend' | 'frontend';
  source: string;
  version: string;
  dockerImage: string;
  generatorCommand: string;
  generatedAt: string;
  generationMode: 'official-docker' | 'offline-snapshot';
  needsDockerRefresh: boolean;
  excludedPatterns: string[];
  files: string[];
}

export const EXCLUDED_DIR_NAMES = new Set([
  '.git',
  'node_modules',
  'vendor',
  '.venv',
  '__pycache__',
  '.pytest_cache',
  'target',
  'dist',
  '.next',
  '.angular',
]);

export const EXCLUDED_FILE_NAMES = new Set(['.env', 'manifest.json']);

export const STACK_GENERATOR_SPECS: StackGeneratorSpec[] = [
  {
    id: 'laravel-php',
    name: 'Laravel 13.44 / PHP 8.5',
    kind: 'backend',
    source: 'composer create-project laravel/laravel',
    version: '13.44.1',
    dockerImage: 'composer:2.8.6',
    generatorCommand:
      'composer create-project laravel/laravel:^13.0 /out --prefer-dist --no-interaction --no-scripts --no-plugins --ignore-platform-reqs',
    dockerScript: `set -euo pipefail
composer create-project laravel/laravel:^13.0 /tmp/app --prefer-dist --no-interaction --no-scripts --no-plugins --ignore-platform-reqs
cp -a /tmp/app/. /out/`,
  },
  {
    id: 'nestjs-node',
    name: 'NestJS 12.7 / API TypeScript',
    kind: 'backend',
    source: '@nestjs/cli new',
    version: '12.7.3',
    dockerImage: 'node:26.15.1-alpine',
    generatorCommand:
      'npx --yes @nestjs/cli@12.7.3 new app --package-manager npm --skip-git --skip-install --strict',
    dockerScript: `set -euo pipefail
cd /tmp
npx --yes @nestjs/cli@12.7.3 new app --package-manager npm --skip-git --skip-install --strict
cp -a /tmp/app/. /out/`,
  },
  {
    id: 'python-fastapi',
    name: 'Python 3.15 / FastAPI 0.168',
    kind: 'backend',
    source: 'FastAPI Official Docs — Bigger Applications',
    version: '0.168.0',
    dockerImage: 'python:3.15.3-slim',
    generatorCommand: 'python3 (generate FastAPI Bigger Applications official layout + requirements lock)',
    dockerScript: `set -euo pipefail
mkdir -p /out/app/routers /out/app/core /out/tests
touch /out/app/__init__.py /out/app/routers/__init__.py /out/app/core/__init__.py /out/tests/.gitkeep
cat > /out/requirements.txt <<'EOF'
fastapi==0.168.0
uvicorn[standard]>=0.35.0
pydantic>=2.11.0
pydantic-settings>=2.9.0
httpx>=0.28.1
pytest>=8.3.5
ruff>=0.11.0
EOF`,
  },
  {
    id: 'java-springboot',
    name: 'Java 25 LTS / Spring Boot 4.2.1',
    kind: 'backend',
    source: 'Spring Initializr (start.spring.io)',
    version: '4.2.1',
    dockerImage: 'eclipse-temurin:25.0.1-jdk-alpine',
    generatorCommand:
      'curl -fsSL "https://start.spring.io/starter.zip?type=maven-project&language=java&bootVersion=4.2.1&javaVersion=25&groupId=dz.wilaya&artifactId=app&dependencies=web,actuator,validation" -o /tmp/app.zip && unzip -q /tmp/app.zip -d /out',
    dockerScript: `set -euo pipefail
apk add --no-cache curl unzip >/dev/null
curl -fsSL "https://start.spring.io/starter.zip?type=maven-project&language=java&bootVersion=4.2.1&javaVersion=25&groupId=dz.wilaya&artifactId=app&dependencies=web,actuator,validation" -o /tmp/app.zip
unzip -q /tmp/app.zip -d /out`,
  },
  {
    id: 'go-microservice',
    name: 'Go 1.27 Microservice',
    kind: 'backend',
    source: 'go mod init + layout cmd/ & internal/',
    version: '1.27.5',
    dockerImage: 'golang:1.27.5-alpine',
    generatorCommand: 'go mod init example.com/app (avec structure cmd/server et internal/)',
    dockerScript: `set -euo pipefail
mkdir -p /out/cmd/server /out/internal/config /out/internal/health
cd /out
go mod init example.com/app`,
  },
  {
    id: 'nextjs-node',
    name: 'Next.js 16.5 / React 19.3',
    kind: 'frontend',
    source: 'create-next-app',
    version: '16.5.3',
    dockerImage: 'node:26.15.1-alpine',
    generatorCommand:
      'npx --yes create-next-app@16.5.3 app --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --disable-git --skip-install',
    dockerScript: `set -euo pipefail
cd /tmp
npx --yes create-next-app@16.5.3 app --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --disable-git --skip-install
cp -a /tmp/app/. /out/`,
  },
  {
    id: 'react-vite',
    name: 'React 19.3 / Vite TypeScript',
    kind: 'frontend',
    source: 'create-vite (react-ts)',
    version: '19.3.1',
    dockerImage: 'node:26.15.1-alpine',
    generatorCommand: 'npx --yes create-vite@latest app --template react-ts',
    dockerScript: `set -euo pipefail
cd /tmp
npx --yes create-vite@latest app --template react-ts
cp -a /tmp/app/. /out/`,
  },
  {
    id: 'vue-vite',
    name: 'Vue 3.5 / Vite TypeScript',
    kind: 'frontend',
    source: 'create-vue',
    version: '3.5.47',
    dockerImage: 'node:26.15.1-alpine',
    generatorCommand: 'npx --yes create-vue@latest app --ts --default',
    dockerScript: `set -euo pipefail
cd /tmp
npx --yes create-vue@latest app --ts --default
cp -a /tmp/app/. /out/`,
  },
  {
    id: 'angular-spa',
    name: 'Angular 21 SPA',
    kind: 'frontend',
    source: '@angular/cli new',
    version: '21.0.0',
    dockerImage: 'node:26.15.1-alpine',
    generatorCommand:
      'npx --yes @angular/cli@21 new app --routing --style=css --skip-git --skip-install --defaults',
    dockerScript: `set -euo pipefail
cd /tmp
npx --yes @angular/cli@21 new app --routing --style=css --skip-git --skip-install --defaults
cp -a /tmp/app/. /out/`,
  },
];

function execCommand(cmd: string, args: string[], timeoutMs = 180_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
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

async function collectFilesRecursively(baseDir: string, currentDir = baseDir): Promise<string[]> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });
  const results: string[] = [];
  for (const entry of entries) {
    const full = path.join(currentDir, entry.name);
    const rel = path.relative(baseDir, full).replace(/\\/g, '/');
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (EXCLUDED_DIR_NAMES.has(entry.name)) continue;
      results.push(...(await collectFilesRecursively(baseDir, full)));
    } else if (entry.isFile()) {
      if (EXCLUDED_FILE_NAMES.has(entry.name)) continue;
      results.push(rel);
    }
  }
  return results.sort();
}

async function copyFilteredTree(srcDir: string, dstDir: string): Promise<string[]> {
  await fs.rm(dstDir, { recursive: true, force: true });
  await fs.mkdir(dstDir, { recursive: true });
  const files = await collectFilesRecursively(srcDir);
  for (const rel of files) {
    const src = path.join(srcDir, rel);
    const dst = path.join(dstDir, rel);
    await fs.mkdir(path.dirname(dst), { recursive: true });
    await fs.copyFile(src, dst);
  }
  return files;
}

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  let stack: string | null = null;
  let outDir = DEFAULT_OUT_DIR;
  let dryRun = false;
  let checkDockerOnly = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--stack' && args[i + 1]) {
      stack = args[++i];
    } else if (args[i] === '--out' && args[i + 1]) {
      outDir = path.resolve(args[++i]);
    } else if (args[i] === '--dry-run') {
      dryRun = true;
    } else if (args[i] === '--check-docker') {
      checkDockerOnly = true;
    }
  }
  return { stack, outDir, dryRun, checkDockerOnly };
}

async function refreshStackWithDocker(spec: StackGeneratorSpec, outDir: string): Promise<void> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), `tpl-${spec.id}-`));
  try {
    console.log(`[refresh-templates] Génération officielle de ${spec.id} (${spec.dockerImage})...`);
    const shellBin = spec.dockerImage.includes('slim') ? 'bash' : 'sh';
    const res = await execCommand('docker', [
      'run',
      '--rm',
      '-v',
      `${tmpDir}:/out`,
      spec.dockerImage,
      shellBin,
      '-c',
      spec.dockerScript,
    ]);
    if (res.code !== 0) {
      throw new Error(`Échec Docker pour ${spec.id} (code ${res.code}): ${res.stderr.slice(0, 600)}`);
    }

    const targetDir = path.join(outDir, spec.id);
    const files = await copyFilteredTree(tmpDir, targetDir);
    const manifest: TemplateManifest = {
      id: spec.id,
      name: spec.name,
      kind: spec.kind,
      source: spec.source,
      version: spec.version,
      dockerImage: spec.dockerImage,
      generatorCommand: spec.generatorCommand,
      generatedAt: new Date().toISOString(),
      generationMode: 'official-docker',
      needsDockerRefresh: false,
      excludedPatterns: [...Array.from(EXCLUDED_DIR_NAMES), ...Array.from(EXCLUDED_FILE_NAMES)],
      files,
    };
    await fs.writeFile(path.join(targetDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
    console.log(`[refresh-templates] ✓ ${spec.id}: ${files.length} fichiers enregistrés dans ${targetDir}`);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function main() {
  const opts = parseArgs(process.argv);
  const specs = opts.stack
    ? STACK_GENERATOR_SPECS.filter((s) => s.id === opts.stack)
    : STACK_GENERATOR_SPECS;

  if (specs.length === 0) {
    console.error(`[refresh-templates] Stack inconnu : ${opts.stack}`);
    process.exit(1);
  }

  if (opts.dryRun) {
    for (const s of specs) {
      console.log(`- ${s.id} (${s.version}) via ${s.dockerImage}`);
      console.log(`  source: ${s.source}`);
      console.log(`  cmd: ${s.generatorCommand}`);
    }
    return;
  }

  const dockerCheck = await execCommand('docker', ['--version'], 10_000);
  if (dockerCheck.code !== 0) {
    console.error(
      '[refresh-templates] Docker n’est pas disponible sur cet hôte. Exécutez ce script sur une machine ou un runner CI équipé de Docker.'
    );
    process.exit(2);
  }

  if (opts.checkDockerOnly) {
    console.log(`[refresh-templates] Docker détecté : ${dockerCheck.stdout.trim()}`);
    return;
  }

  for (const spec of specs) {
    await refreshStackWithDocker(spec, opts.outDir);
  }
}

if (process.argv[1] === __filename) {
  main().catch((err) => {
    console.error('[refresh-templates] Erreur :', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
