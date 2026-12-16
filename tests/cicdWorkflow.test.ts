import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  generateCiCdWorkflowYaml,
  generateDependabotYaml,
  PINNED_GITHUB_ACTIONS,
  validateWorkflowYamlContent,
} from '../server/cicdPreviewService.ts';

describe('Phases 1, 4 & 5 — Hardened CI/CD YAML & Dependabot Generation', () => {
  const templates = [
    'nestjs-node',
    'laravel-php',
    'nextjs-node',
    'python-fastapi',
    'go-microservice',
    'java-springboot',
  ] as const;

  it('generates valid CI/CD workflows without forbidden secrets-in-if, accept-new, or || true healthchecks', async () => {
    for (const templateId of templates) {
      const yaml = generateCiCdWorkflowYaml({
        templateId,
        slug: `svc-${templateId}`,
        domain: `svc-${templateId}.alger.dz`,
        port: 4000,
        healthPath: '/health',
        proxyEngine: 'nginx',
        branch: 'main',
      });

      const lines = yaml.split(/\r?\n/);
      // Phase 1 #2: never reference ${{ secrets.* }} inside if:
      const forbiddenIf = lines.filter((line) => /^\s*if:.*secrets\./.test(line));
      assert.deepEqual(forbiddenIf, [], `${templateId}: forbidden secrets.* inside if:`);

      // Phase 1 #3: production healthcheck must never hide failure via || true
      const healthFailLines = lines.filter((l) => /\/health/.test(l) && /\|\|\s*true/.test(l));
      assert.deepEqual(healthFailLines, [], `${templateId}: healthcheck contains || true`);

      // Phase 1 #4: known_hosts secret instead of StrictHostKeyChecking=accept-new
      assert.equal(yaml.includes('StrictHostKeyChecking=accept-new'), false);
      assert.equal(yaml.includes('SSH_KNOWN_HOSTS'), true);
      assert.equal(yaml.includes('StrictHostKeyChecking=yes'), true);

      // Phase 4: CodeQL, Gitleaks, Trivy FS/Image + CycloneDX SBOM present
      assert.equal(yaml.includes(PINNED_GITHUB_ACTIONS.gitleaks), true);
      assert.equal(yaml.includes(PINNED_GITHUB_ACTIONS.trivy), true);
      assert.equal(yaml.includes('cyclonedx'), true);
      assert.equal(yaml.includes('GITLEAKS_LICENSE'), true);

      // Phase 4: Every action uses a 40-char immutable commit SHA pin
      const usesLines = lines
        .map((l) => l.trim())
        .filter((l) => l.startsWith('uses:') || l.startsWith('- uses:'));
      assert.ok(usesLines.length >= 6, `${templateId}: expected pinned GitHub Actions`);
      for (const u of usesLines) {
        assert.match(u, /@[0-9a-f]{40}\b/, `${templateId}: action not SHA-pinned: ${u}`);
      }

      const validation = await validateWorkflowYamlContent(yaml);
      assert.equal(validation.valid, true, `${templateId}: ${validation.errors.join('; ')}`);
    }
  });

  it('generates valid dependabot.yml for docker + ecosystem updates', () => {
    const nestDep = generateDependabotYaml('nestjs-node');
    assert.match(nestDep, /package-ecosystem:\s*"npm"/);
    assert.match(nestDep, /package-ecosystem:\s*"docker"/);
    assert.match(nestDep, /package-ecosystem:\s*"github-actions"/);

    const laravelDep = generateDependabotYaml('laravel-php');
    assert.match(laravelDep, /package-ecosystem:\s*"composer"/);

    const goDep = generateDependabotYaml('go-microservice');
    assert.match(goDep, /package-ecosystem:\s*"gomod"/);
  });
});
