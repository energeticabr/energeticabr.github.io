import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workflow = await readFile(new URL('../.github/workflows/energetico-android.yml', import.meta.url), 'utf8');
const coordinator = await readFile(new URL('../.github/workflows/energetico-ci.yml', import.meta.url), 'utf8');

test('the shared and standalone Android paths prepare Chrome before running browser tests', () => {
  for (const path of [workflow, coordinator]) {
    const prepare = path.indexOf('timeout 10s /usr/bin/google-chrome --version');
    assert.ok(prepare >= 0);
    assert.ok(path.indexOf('node scripts/impact-tests.mjs', prepare) > prepare);
  }
});

test('native build jobs compile their web assets after validation without repeating tests', () => {
  for (const id of ['debug-apk', 'play-store-aab']) {
    const job = workflow.split('\n  ' + id + ':\n')[1].split(/\n  [\w-]+:\n/)[0];
    assert.match(job, /pnpm build/);
    assert.doesNotMatch(job, /pnpm test|test-impact\.mjs/);
  }
});
