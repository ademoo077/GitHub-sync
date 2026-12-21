import fs from 'node:fs/promises';
import path from 'node:path';
import { getDockerfilePreset } from '../dockerService.ts';
import { buildLaravelEnvExample } from './laravelScaffold.ts';
import type { DeployTemplateInfo } from './stackTemplates.ts';
import {
  buildPlatformEnvEntries,
  copyTemplateSnapshot,
  ensureMergedGitignore,
  getPlatformGitignoreAdditions,
  loadTemplateManifest,
  mergeEnvExample,
  writeIfMissing,
} from './templateEngine.ts';

export function buildTemplateEnvExample(opts: {
  name: string;
  slug: string;
  domain: string;
  template: DeployTemplateInfo;
  environment: string;
  containerPort: number;
  hostPort: number;
}): string {
  if (opts.template.id === 'laravel-php') {
    return buildLaravelEnvExample({
      name: opts.name,
      slug: opts.slug,
      domain: opts.domain,
      environment: opts.environment,
      containerPort: opts.containerPort,
      hostPort: opts.hostPort,
    });
  }

  return mergeEnvExample(
    '',
    buildPlatformEnvEntries({
      slug: opts.slug,
      domain: opts.domain,
      template: opts.template,
      environment: opts.environment,
      containerPort: opts.containerPort,
      hostPort: opts.hostPort,
    })
  );
}

function buildReadmeContent(opts: {
  name: string;
  slug: string;
  domain: string;
  template: DeployTemplateInfo;
  manifestSource?: string;
}): string {
  const { name, slug, domain, template, manifestSource } = opts;
  const archList = template.targetArchitectures.join(',');
  const laravelDocsSection =
    template.id === 'laravel-php'
      ? `
## Documentation de l'environnement Laravel

- **Guide complet du projet :** [\`docs/LARAVEL_ENV_GUIDE.md\`](./docs/LARAVEL_ENV_GUIDE.md)
- **Référence Laravel (miroir SPA) :** [https://www.laravel.wiki/](https://www.laravel.wiki/)
- **Démarrage local Artisan :** \`composer install && cp .env.example .env && php artisan key:generate && php artisan migrate --seed && php artisan serve\`
- **Qualité & tests :** \`./vendor/bin/pint --test && php artisan app:health && php artisan test\`
`
      : template.id === 'react-native'
      ? `
## Démarrage mobile (React Native / Expo)

- **Lancer en développement (Expo Go / Simulateur) :** \`cp .env.example .env && npm ci && npx expo start\`
- **Android / iOS :** \`npm run android\` ou \`npm run ios\`
- **Vérification TypeScript & export Web :** \`npm run lint && npm run build\`
`
      : '';

  const sourceLine = manifestSource
    ? `- **Modèle de référence :** \`${manifestSource}\`\n`
    : '';

  return `# ${name}

Projet provisionné automatiquement par **SecOps & Git Sync** (*Cellule Technique de Numérisation · Wilaya d'Alger*).

- **Stack :** ${template.name} (${template.stackLabel})
${sourceLine}- **Image de base vérifiée :** \`${template.runtimeImage}\`
- **Domaine :** \`${domain}\`
- **Port :** \`${template.defaultPort}\` · **Healthcheck :** \`${template.healthPath}\`
- **Architectures cibles :** ${template.targetArchitectures.join(', ')}
${laravelDocsSection}
## Construire l'image à déployer

Ce projet embarque son propre \`Dockerfile\` multi-étapes (exécuté en utilisateur non-root) ainsi que \`docker-bake.hcl\`.

### 1. Build local (architecture courante)
\`\`\`bash
docker build -t ${slug}:v1.0.0 .
\`\`\`

### 2. Build multi-architecture (Docker Buildx / Bake)
\`\`\`bash
docker buildx build --platform ${archList} -t registry.alger.dz/${slug}:v1.0.0 --push .
# Ou via le manifeste docker-bake.hcl généré
docker buildx bake -f docker-bake.hcl
\`\`\`

### 3. Démarrage Docker Compose durci
\`\`\`bash
cp .env.example .env
docker compose up -d --build
\`\`\`
`;
}

function shouldWriteDockerfile(templateId: string): boolean {
  return (
    templateId === 'nestjs-node' ||
    templateId === 'nextjs-node' ||
    templateId === 'python-fastapi' ||
    templateId === 'go-microservice' ||
    templateId === 'java-springboot' ||
    templateId === 'laravel-php' ||
    templateId === 'react-vite' ||
    templateId === 'vue-vite' ||
    templateId === 'angular-spa' ||
    templateId === 'react-native'
  );
}

/**
 * Copie le snapshot officiel du framework (sans écraser les fichiers existants),
 * puis applique la surcouche plateforme (CODEOWNERS, .dockerignore, Dockerfile, README)
 * de manière strictement non destructive.
 */
export async function scaffoldStackFiles(opts: {
  repoDir: string;
  name: string;
  slug: string;
  domain: string;
  template: DeployTemplateInfo;
  environment?: string;
  hostPort?: number;
  overwrite?: boolean;
}): Promise<string[]> {
  const { repoDir, name, slug, domain, template } = opts;
  const created: string[] = [];
  const manifest = await loadTemplateManifest(template.id);

  // 1. Copy official framework snapshot (all dotfiles, .gitkeep, lockfiles preserved)
  if (manifest) {
    const copyResult = await copyTemplateSnapshot(template.id, repoDir, {
      overwrite: Boolean(opts.overwrite),
    });
    created.push(...copyResult.copied);

    // Ensure non-Laravel stacks also get missing platform keys merged cleanly in .env.example
    if (template.id !== 'laravel-php') {
      const envPath = path.join(repoDir, '.env.example');
      const existingEnv = await fs.readFile(envPath, 'utf-8').catch(() => '');
      const mergedEnv = mergeEnvExample(
        existingEnv,
        buildPlatformEnvEntries({
          slug,
          domain,
          template,
          environment: opts.environment || 'local',
          containerPort: template.defaultPort,
          hostPort: opts.hostPort ?? template.defaultPort,
        })
      );
      if (mergedEnv !== existingEnv) {
        await fs.writeFile(envPath, mergedEnv, 'utf-8');
        if (!created.includes('.env.example')) created.push('.env.example');
      }
    }
  } else if (template.id === 'postgres-redis') {
    if (
      await writeIfMissing(
        repoDir,
        'init/01-schema.sql',
        `-- Socle PostgreSQL 18 — ${name}
CREATE TABLE IF NOT EXISTS app_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`
      )
    ) {
      created.push('init/01-schema.sql');
    }
  } else if (template.id === 'wordpress-hardened') {
    if (
      await writeIfMissing(
        repoDir,
        'wp-hardening.php',
        `<?php
// Règles de durcissement WordPress 6.7 / PHP 8.4
define('DISALLOW_FILE_EDIT', true);
define('DISALLOW_FILE_MODS', true);
define('FORCE_SSL_ADMIN', true);
`
      )
    ) {
      created.push('wp-hardening.php');
    }
  }

  // 2. Non-destructive platform overlay (never overwrites a framework file)
  if (
    await writeIfMissing(
      repoDir,
      '.github/CODEOWNERS',
      `# Approbation SecOps obligatoire pour les workflows, Dockerfiles et politiques de sécurité
/.github/ @secops-lead
/Dockerfile @secops-lead
/docker-compose*.yml @secops-lead
/SECURITY.md @secops-lead
* @backend-team
`
    )
  ) {
    created.push('.github/CODEOWNERS');
  }

  if (
    await writeIfMissing(
      repoDir,
      '.dockerignore',
      `.git
.gitignore
.env
.env.*
!.env.example
node_modules
.next
dist
vendor
.venv
__pycache__
.pytest_cache
target
backups
*.log
*.pem
*.key
`
    )
  ) {
    created.push('.dockerignore');
  }

  if (shouldWriteDockerfile(template.id)) {
    const presetKey = template.id === 'nestjs-node' ? 'nestjs' : template.id;
    if (await writeIfMissing(repoDir, 'Dockerfile', getDockerfilePreset(presetKey))) {
      created.push('Dockerfile');
    }
  }

  if (
    await writeIfMissing(
      repoDir,
      'README.md',
      buildReadmeContent({
        name,
        slug,
        domain,
        template,
        manifestSource: manifest?.source,
      })
    )
  ) {
    created.push('README.md');
  }

  // 3. Merge platform .gitignore rules line-by-line (never drops framework rules)
  await ensureMergedGitignore(repoDir, getPlatformGitignoreAdditions(template.id));
  if (!created.includes('.gitignore')) {
    created.push('.gitignore');
  }

  return Array.from(new Set(created));
}
