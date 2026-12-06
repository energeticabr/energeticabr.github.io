import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL('../.github/workflows/' + name + '.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const ci = read('energetico-ci');

test('each automatic publication depends on the same validated checkout', () => {
  assert.match(ci, /name: Validar testes por impacto/);
  assert.match(ci, /fetch-depth: 0/);
  assert.match(ci, /--last-validated/);
  assert.match(ci, /github\.event\.pull_request\.base\.sha/);
  for (const [job, workflow] of Object.entries({ pages: 'pages', android: 'energetico-android', ios: 'energetico-ios' })) {
    const block = ci.split('\n  ' + job + ':\n')[1]?.split(/\n  [\w-]+:\n/)[0] ?? '';
    assert.match(block, /needs: validate/);
    assert.ok(block.includes('needs.validate.outputs.' + job));
    assert.ok(block.includes('uses: ./.github/workflows/' + workflow + '.yml'));
    assert.match(block, /shared_tests_passed: true/);
    assert.match(read(workflow), /workflow_call:/);
    assert.match(read(workflow), /if: \$\{\{ !inputs\.shared_tests_passed \}\}/);
  }
});

test('native checks remain in the platform jobs and the web suite is executed once', () => {
  assert.match(read('energetico-android'), /connectedDebugAndroidTest/);
  assert.match(read('energetico-ios'), /verify-native-share\.mjs/);
  assert.match(read('energetico-ios'), /xcodebuild/);
  for (const workflow of ['pages', 'energetico-android', 'energetico-ios']) {
    assert.doesNotMatch(read(workflow), /\b(?:pnpm test|node --test --test-concurrency)/);
  }
});

test('manual publication reuses the last successful validation when its revision is an ancestor', () => {
  for (const workflow of ['pages', 'energetico-android', 'energetico-ios']) {
    const source = read(workflow);
    assert.match(source, /actions: read/);
    assert.match(source, /fetch-depth: 0/);
    assert.match(source, /GH_TOKEN: \$\{\{ github\.token \}\}/);
    assert.match(source, /node scripts\/impact-tests\.mjs (?:--scope mobile )?--last-validated/);
  }
});
