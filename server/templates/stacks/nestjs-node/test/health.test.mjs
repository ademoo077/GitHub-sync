import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('HealthController exposes /health route and ValidationPipe is strict', () => {
  const healthSrc = fs.readFileSync(new URL('../src/health/health.controller.ts', import.meta.url), 'utf-8');
  const mainSrc = fs.readFileSync(new URL('../src/main.ts', import.meta.url), 'utf-8');
  assert.match(healthSrc, /@Controller\('health'\)/);
  assert.match(mainSrc, /forbidNonWhitelisted:\s*true/);
});
