import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

function evaluate(expression, context) {
  // The workflow conditions use only the shared boolean/string expression
  // operators; evaluate the actual checked-in definition for each event.
  return runInNewContext(expression, context, {timeout: 100});
}

for (const platform of ['ios', 'android']) {
  const workflow = await readFile(new URL(`../.github/workflows/energetico-${platform}.yml`, import.meta.url), 'utf8');
  const block = workflow.match(/^concurrency:\s*\n([\s\S]*?)(?=^\S)/m)?.[1];
  assert.ok(block, `${platform} workflow concurrency`);
  const group = block.match(/^  group:\s*(.+)$/m)?.[1].trim();
  const context = (event, ref, inputs = {}, run_id = '123') => ({github: {event_name: event, ref, run_id}, inputs});
  test(platform + ': automated and standalone main workflows share the existing release queue', () => {
    assert.match(block, /^  queue: max$/m);
    const interpolate = input => group.replace(/\$\{\{([\s\S]*?)\}\}/g, (_, value) => String(evaluate(value, input)));
    const running = interpolate(context('push', 'refs/heads/main'));
    assert.equal(running, `energetico-${platform}-refs/heads/main${platform === 'ios' ? '-build' : ''}`);
    assert.equal(interpolate(context('workflow_dispatch', 'refs/heads/main', {distribute: true})), running);
    assert.equal(interpolate(context('push', 'refs/heads/main', {shared_tests_passed: true}, '999')), running);
    assert.notEqual(interpolate(context('pull_request', 'refs/pull/42/merge', {}, '124')),
      interpolate(context('pull_request', 'refs/pull/42/merge', {}, '123')));
    assert.notEqual(interpolate(context('pull_request', 'refs/pull/42/merge')), running);
    if (platform === 'ios') assert.equal(interpolate(context('workflow_dispatch', 'refs/heads/main', {submit_app_store: true})), 'energetico-ios-refs/heads/main-app-store');
  });
}
