import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('Next.js API health route exposes GET /api/health', () => {
  const src = fs.readFileSync(new URL('../src/app/api/health/route.ts', import.meta.url), 'utf-8');
  assert.match(src, /export async function GET/);
});
