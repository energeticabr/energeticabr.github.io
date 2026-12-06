import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseNumbers } from '../scripts/release-version.mjs';
import { planTests, recordCiEvidence, releaseTargets } from '../scripts/impact-tests.mjs';

const app = 'apps/energetico-mobile/';
const modulePath = name => app + 'src/' + name;
const mobileTest = name => app + 'tests/' + name + '.test.mjs';
const files = {
  [modulePath('camera-limit.js')]: 'export const max = 20;',
  [modulePath('camera-view.js')]: "export { max } from './camera-limit.js';",
  [modulePath('camera-layout.css')]: '.grid { display: grid }',
  [modulePath('styles.css')]: "@import './camera-layout.css';",
  [mobileTest('camera')]: "import { max } from '../src/camera-view.js';",
  [mobileTest('camera-browser')]: "const html = \"<script type='module'>import '/src/camera-view.js'</script><link href='/src/styles.css'>\";",
  [mobileTest('tax')]: "import '../src/tax.js';",
  [modulePath('tax.js')]: 'export const tax = 1;',
  'tests/portal.test.mjs': "import '../portal/dashboard.js';",
  'tests/portal-style.test.mjs': "const css = readFileSync(path.join(root, 'portal', 'styles', 'admin.css'));",
  'tests/web-app.test.mjs': "const appDir = 'apps/energetico-mobile'; readFileSync(path.join(appDir, 'src', 'camera-limit.js'));",
  'tests/portal-fixture.test.mjs': "import './fixtures/setup.mjs';",
  'tests/fixtures/setup.mjs': "new URL('./portal.json', import.meta.url);",
  'tests/fixtures/portal.json': '{}',
  'portal/dashboard.js': 'export const rows = [];',
  'portal/styles/admin.css': 'body { color: black }',
};

const plan = (changed, options = {}) => planTests({ files: new Map(Object.entries(files)), changed, ...options }).tests;

test('follows direct, indirect, browser and cross-surface dependencies', () => {
  assert.deepEqual(plan([modulePath('camera-limit.js')]), [
    mobileTest('camera-browser'), mobileTest('camera'), 'tests/web-app.test.mjs',
  ]);
  assert.deepEqual(plan([modulePath('camera-layout.css')]), [mobileTest('camera-browser')]);
  assert.deepEqual(plan(['portal/styles/admin.css']), ['tests/portal-style.test.mjs']);
  assert.deepEqual(plan(['tests/fixtures/portal.json']), ['tests/portal-fixture.test.mjs']);
});

test('selects a changed test and falls back for unresolved or deleted code', () => {
  assert.deepEqual(plan([mobileTest('tax')]), [mobileTest('tax')]);
  assert.deepEqual(plan([modulePath('unmapped.js')]), Object.keys(files).filter(file => file.includes('.test.') && file.startsWith(app)).sort());
  assert.deepEqual(plan([modulePath('missing.js')], { removed: [modulePath('missing.js')] }), plan([modulePath('unmapped.js')]));
});

test('reruns shared tests for lockfiles and unknown baselines', () => {
  assert.deepEqual(plan([app + 'pnpm-lock.yaml']), Object.keys(files).filter(file => file.includes('.test.')).sort());
  const ciTests = new Map([
    ['tests/test-impact.test.mjs', ''],
    ['tests/energetico-ci-workflow.test.mjs', ''],
    ['tests/portal.test.mjs', ''],
    ['scripts/impact-tests.mjs', ''],
  ]);
  assert.deepEqual(planTests({ files: ciTests, changed: ['scripts/impact-tests.mjs'] }).tests,
    ['tests/energetico-ci-workflow.test.mjs', 'tests/test-impact.test.mjs']);
  assert.ok(!planTests({ files: ciTests, changed: null }).tests.includes('scripts/impact-tests.mjs'));
  assert.deepEqual(plan(['docs/release.md']), []);
  assert.deepEqual(plan(null, { scope: 'mobile' }), plan([modulePath('unmapped.js')]));
});

test('routes native, web, and shared changes to the appropriate release jobs', () => {
  assert.deepEqual(releaseTargets([app + 'ios/App/App/AppDelegate.swift']), { android: false, ios: true, pages: false });
  assert.deepEqual(releaseTargets([app + 'android/app/build.gradle']), { android: true, ios: false, pages: false });
  assert.deepEqual(releaseTargets([app + 'pwa/index.html']), { android: false, ios: false, pages: true });
  assert.deepEqual(releaseTargets(['portal/dashboard.js']), { android: false, ios: false, pages: true });
  assert.deepEqual(releaseTargets([modulePath('camera-limit.js')]), { android: true, ios: true, pages: true });
  assert.deepEqual(releaseTargets(['.github/workflows/energetico-ci.yml']), { android: true, ios: true, pages: true });
  assert.deepEqual(releaseTargets(['docs/release.md', 'backend-patches/example/workflow.py']), { android: false, ios: false, pages: false });
  assert.deepEqual(releaseTargets(null), { android: true, ios: true, pages: true });
});


test('keeps the newest validated revision and only records actual deliveries', () => {
  const bases = {};
  const job = (name, conclusion, step) => ({ name, conclusion, steps: step ? [step] : [] });
  recordCiEvidence(bases, 'current', [
    job('Validar testes por impacto', 'success'),
    job('Android', 'success', { name: 'Publicar AAB na faixa de teste interno', conclusion: 'skipped' }),
    job('iOS', 'failure', { name: 'Associar build processada ao grupo interno do TestFlight', conclusion: 'failure' }),
    job('Windows e web', 'success', { name: 'Deploy', conclusion: 'success' }),
  ]);
  recordCiEvidence(bases, 'previous', [
    job('Validar testes por impacto', 'success'),
    job('Android', 'failure', { name: 'Publicar AAB na faixa de teste interno', conclusion: 'success' }),
    job('Windows e web', 'success', { name: 'Deploy', conclusion: 'success' }),
  ]);
  assert.deepEqual(bases, { tests: 'current', pages: 'current', android: 'previous' });
});

test('includes template imports and routes production dependencies shared with the portal', () => {
  const deps = new Map([
    ['portal/config.js', 'export const settings = {};'],
    ['assets/logo.png', ''],
    ['portal/styles/admin.css', ''],
    ['admin.html', '<link rel="stylesheet" href="portal/styles/admin.css">'],
    ['portal/readme.js', "export const link = 'https://example.test/admin.html';"],
    [modulePath('report-view.js'), "import '../../../portal/config.js'; const icon = new URL('/assets/logo.png', import.meta.url);"],
    [mobileTest('dynamic-report'), 'await import(' + String.fromCharCode(96) + '../src/' + String.fromCharCode(36) + '{name}-view.js' + String.fromCharCode(96) + ')'],
    [mobileTest('other'), "import '../src/other.js';"],
    [modulePath('other.js'), "import '../../../portal/readme.js';"],
  ]);
  assert.deepEqual(planTests({ files: deps, changed: [modulePath('report-view.js')] }).tests, [mobileTest('dynamic-report')]);
  assert.deepEqual(releaseTargets(['portal/styles/admin.css'], { files: deps }), { android: false, ios: false, pages: true });
  for (const shared of ['portal/config.js', 'assets/logo.png']) {
    assert.deepEqual(releaseTargets([shared], { files: deps }), { android: true, ios: true, pages: true });
  }
});

test('build numbers continue above the legacy store releases and use valid components', () => {
  const epoch = Date.UTC(2026, 11, 6);
  assert.deepEqual(releaseNumbers(epoch), { android: 10_000, ios: '4000.0.1' });
  assert.deepEqual(releaseNumbers(epoch + 3_000_000), { android: 13_000, ios: '4000.1.2' });
  assert.match(releaseNumbers().ios, /^\d{1,4}\.\d{1,2}\.\d{1,2}$/);
  assert.throws(() => releaseNumbers(epoch - 1), /Invalid release timestamp/);
});
