import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { basename, posix, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const mobileRoot = 'apps/energetico-mobile/';
const coordinator = '.github/workflows/energetico-ci.yml';
const selector = 'scripts/impact-tests.mjs';
const releaseVersion = 'scripts/release-version.mjs';
const validationJob = 'Validar testes por impacto';
const publicationSteps = {
  pages: 'Deploy',
  android: 'Publicar AAB na faixa de teste interno',
  ios: 'Associar build processada ao grupo interno do TestFlight',
};
const root = fileURLToPath(new URL('../', import.meta.url));
const testFilename = /(?:^test(?:[-.].*)?|[._-]test)\.[cm]?[jt]s$/;
const sourceText = /\.(?:[cm]?[jt]sx?|css|html|json|webmanifest|ya?ml|toml|md|py|sh|ps1|swift|java|kt|xml|gradle|sql|patch|plist|properties)$/;
const fileToken = /(?:[\w.@-]+\/)*[\w@.-]+\.[\w-]+/g;
const staticSpecifier = /(?:\bfrom\s*|\bimport\s*|\b(?:import|require)\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

const templateSpecifier = /\b(?:import|require|new\s+URL)\s*\(\s*\x60(\.{1,2}\/[^\x60]*)\x60/g;
const sourceModule = /\.[cm]?[jt]sx?$/;

function isTest(file) {
  return testFilename.test(basename(file)) || /(?:^|\/)test\/[^/]+\.[cm]?[jt]s$/.test(file);
}

function testArea(file) {
  if (file.startsWith(mobileRoot)) return 'mobile';
  if (/^(?:backend-patches|automations)\//.test(file)) return file.split('/').slice(0, 2).join('/');
  return 'web';
}

function nativeArea(file) {
  return file.match(/^apps\/energetico-mobile\/(android|ios)\//)?.[1];
}

function isDocumentation(file) {
  return /(?:\.md$|^docs\/|\/docs\/)/.test(file);
}

function isSharedConfiguration(file) {
  return file === '.gitattributes'
    || /^(?:package\.json|pnpm-(?:lock|workspace)\.yaml|\.npmrc)$/.test(file)
    || /^apps\/energetico-mobile\/(?:package\.json|pnpm-(?:lock|workspace)\.yaml|\.npmrc|vite(?:\.pwa)?\.config\.[cm]?js|capacitor\.config\.json)$/.test(file);
}

function isBundleReference(file, context) {
  if (sourceModule.test(file)) return /\b(?:from|import|require\s*\(|import\s*\(|new\s+URL\s*\()\s*["']?\/?$/i.test(context);
  if (file.endsWith('.css')) return /(?:@import\s+|\burl\(\s*)["']?\/?$/i.test(context);
  return file.endsWith('.html') && /<(?:script|link|img|source)\b[^<>]*\b(?:href|src)\s*=\s*["']?\/?$/i.test(context);
}

function reverseDependencies(files, removed, { bundleOnly = false } = {}) {
  const names = new Map();
  const consumers = new Map();
  for (const file of new Set([...files.keys(), ...removed])) {
    const name = basename(file);
    if (!names.has(name)) names.set(name, []);
    names.get(name).push(file);
    consumers.set(file, new Set());
  }

  for (const [file, content] of files) {
    if (!content || isDocumentation(file) || (bundleOnly && /(?:^|\/)tests?\//.test(file))) continue;
    // Tests also load fixtures through HTML, CSS, Vite URLs, and strings passed
    // to path.join. Prefer resolved paths and keep all matches when ambiguous.
    for (const match of content.matchAll(fileToken)) {
      const reference = match[0];
      const context = content.slice(Math.max(0, match.index - 120), match.index);
      if (bundleOnly && !isBundleReference(file, context)) continue;
      // A navigation link does not make the linking code depend on the
      // contents of the destination page. Fixtures and test file reads do.
      if (reference.endsWith('.html') && !/(?:^|\/)tests?\//.test(file)) {
        if (/https?:\/\/$|<a\b[^<>]*\bhref\s*=\s*["']?$/i.test(context)) continue;
      }
      const candidates = names.get(basename(reference));
      if (!candidates) continue;
      const paths = [
        posix.normalize(posix.join(posix.dirname(file), reference)),
        posix.normalize(reference),
        mobileRoot + reference,
      ];
      const exact = paths.find(path => candidates.includes(path));
      const suffix = candidates.filter(path => path.endsWith('/' + reference));
      for (const dependency of exact ? [exact] : suffix.length ? suffix : candidates) {
        if (dependency !== file) consumers.get(dependency).add(file);
      }
    }

    for (const [, reference] of content.matchAll(templateSpecifier)) {
      const parts = reference.split(/\$\{[^}]*\}/);
      if (parts.length < 2) continue;
      const prefix = posix.normalize(posix.join(posix.dirname(file), parts[0]));
      const pattern = new RegExp("^" + [prefix, ...parts.slice(1)].map(RegExp.escape).join(".*") + "$");
      for (const [dependency, linked] of consumers) {
        if (pattern.test(dependency)) linked.add(file);
      }
    }

    for (const [, reference] of content.matchAll(staticSpecifier)) {
      const base = posix.normalize(posix.join(posix.dirname(file), reference));
      for (const extension of ['', '.js', '.mjs', '.cjs', '.ts', '/index.js', '/index.mjs']) {
        consumers.get(base + extension)?.add(file);
      }
    }
  }
  return consumers;
}

function affectedFiles(paths, consumers) {
  const affected = new Set(paths);
  for (const file of affected) {
    if (isTest(file)) continue;
    for (const consumer of consumers.get(file) ?? []) affected.add(consumer);
  }
  return affected;
}

export function planTests({ files, changed, removed = [], scope = 'all', dependencies }) {
  const tests = [...files.keys()].filter(file => isTest(file) && (scope === 'all' || testArea(file) === scope));
  if (changed === null || changed.some(isSharedConfiguration)) {
    return { tests: tests.sort(), full: true, fallbacks: [] };
  }

  const consumers = dependencies ?? reverseDependencies(files, removed);
  const available = new Set(tests);
  const selected = new Set();
  const fallbacks = new Set();
  for (const path of changed) {
    let covered = false;
    for (const file of affectedFiles([path], consumers)) {
      if (files.has(file) && isTest(file)) {
        covered = true;
        if (available.has(file)) selected.add(file);
      }
    }
    if (/^portal\/(?!vendor\/).+\.(?:html|js|css)$/i.test(path) && available.has('tests/portal-security.test.mjs')) {
      // This test recursively scans the entire first-party portal.
      selected.add('tests/portal-security.test.mjs');
      covered = true;
    }
    const platform = nativeArea(path);
    if (platform) {
      // The native build exercises platform code. Include the JS tests of
      // the bridge and the corresponding native project in the shared job.
      for (const name of [platform + '-native-structure', 'native-ports']) {
        const test = mobileRoot + 'tests/' + name + '.test.mjs';
        if (available.has(test)) selected.add(test);
      }
      covered = true;
    }
    if (path === selector || path === coordinator || path === releaseVersion) {
      for (const test of ['tests/test-impact.test.mjs', 'tests/energetico-ci-workflow.test.mjs']) {
        if (available.has(test)) selected.add(test);
      }
      covered = true;
    }
    if (!covered && !isDocumentation(path) && !path.startsWith('.github/workflows/')) {
      // Without a resolvable link, validate the owning area rather than assume
      // the file is unused (for example, runtime-resolved fixtures or modules).
      fallbacks.add(testArea(path));
    }
  }
  for (const file of tests) {
    if (fallbacks.has(testArea(file))) selected.add(file);
  }
  return { tests: [...selected].sort(), full: selected.size === tests.length, fallbacks: [...fallbacks].sort() };
}

export function releaseTargets(changed, { dependencies, files } = {}) {
  const targets = { android: false, ios: false, pages: false };
  if (changed === null || changed.some(file => file === coordinator || file === selector || file === releaseVersion)) {
    return { android: true, ios: true, pages: true };
  }
  for (const file of changed) {
    if (isDocumentation(file)) continue;
    if (file === '.github/workflows/energetico-android.yml' || file.startsWith(mobileRoot + 'android/')) {
      targets.android = true;
    } else if (file === '.github/workflows/energetico-ios.yml' || file.startsWith(mobileRoot + 'ios/') || /^apps\/energetico-mobile\/tests\/(?:native-share(?:-preview)?|share-activation)\//.test(file)) {
      targets.ios = true;
    } else if (file.startsWith(mobileRoot + 'pwa/') || file === mobileRoot + 'vite.pwa.config.js') {
      targets.pages = true;
    } else if (file.startsWith(mobileRoot) && !file.startsWith(mobileRoot + 'tests/')) {
      targets.android = targets.ios = targets.pages = true;
    } else if (/^(?:portal\/|assets\/|[^/]+\.(?:html|[cm]?js)$|CNAME$|robots\.txt$|sitemap\.xml$|\.nojekyll$|manifest\.webmanifest$|portal-service-worker\.js$|scripts\/preserve-energetico-assets\.mjs$|\.github\/workflows\/pages\.yml$)/.test(file)) {
      targets.pages = true;
    } else if (isSharedConfiguration(file)) {
      targets.android = targets.ios = targets.pages = true;
    }
  }
  const consumers = dependencies ?? (files ? reverseDependencies(files, [], { bundleOnly: true }) : null);
  if (consumers) {
    const shared = changed.filter(file => !file.startsWith(mobileRoot) && !isTest(file));
    for (const file of affectedFiles(shared, consumers)) {
      if (file.startsWith(mobileRoot + 'src/')) targets.android = targets.ios = targets.pages = true;
      if (file.startsWith(mobileRoot + 'pwa/')) targets.pages = true;
    }
  }
  return targets;
}

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function isAncestor(sha) {
  return /^[a-f0-9]{40}$/.test(sha ?? '') && spawnSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], { cwd: root }).status === 0;
}

export function recordCiEvidence(bases, sha, jobs) {
  if (!bases.tests && jobs.some(job => job.name === validationJob && job.conclusion === 'success')) bases.tests = sha;
  for (const [target, stepName] of Object.entries(publicationSteps)) {
    if (!bases[target] && jobs.some(job => job.steps?.some(step => step.name === stepName && step.conclusion === 'success'))) {
      bases[target] = sha;
    }
  }
}

function lastCiBases() {
  const bases = { tests: null, pages: null, android: null, ios: null };
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: currentRun } = process.env;
  if (!repo || !currentRun) return bases;
  const api = path => JSON.parse(execFileSync('gh', ['api', 'repos/' + repo + '/actions/' + path], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  try {
    const { workflow_runs: runs } = api('workflows/energetico-ci.yml/runs?branch=main&event=push&per_page=30');
    for (const run of runs) {
      if (String(run.id) === currentRun || !isAncestor(run.head_sha)) continue;
      const { jobs } = api('runs/' + run.id + '/jobs?filter=all&per_page=100');
      recordCiEvidence(bases, run.head_sha, jobs);
      if (Object.values(bases).every(Boolean)) break;
    }
  } catch {
    console.warn('Could not read all prior CI results. Unknown baselines will be validated again.');
  }
  if (!bases.tests) {
    // During migration, the previous Pages workflow already ran the complete
    // Node suite at a verified main ancestor.
    try {
      const { workflow_runs: runs } = api('workflows/pages.yml/runs?branch=main&event=push&status=success&per_page=10');
      for (const run of runs) {
        if (!isAncestor(run.head_sha)) continue;
        const { jobs } = api('runs/' + run.id + '/jobs?filter=all&per_page=100');
        if (jobs.some(job => job.steps?.some(step => step.name === 'Validate portal' && step.conclusion === 'success'))) {
          bases.tests = run.head_sha;
          recordCiEvidence(bases, run.head_sha, jobs);
          break;
        }
      }
    } catch {
      console.warn('No successful legacy validation could be verified.');
    }
  }
  return bases;
}

function changedFiles(base) {
  if (!base) return null;
  try {
    base = git('rev-parse', '--verify', '--end-of-options', base + '^{commit}').trim();
  } catch {
    return null;
  }
  if (!isAncestor(base)) return null;
  const fields = git('diff', '--name-status', '-z', '--no-renames', base, '--').split('\0');
  const changed = [];
  const removed = [];
  for (let i = 0; i < fields.length - 1; i += 2) {
    changed.push(fields[i + 1]);
    if (fields[i] === 'D') removed.push(fields[i + 1]);
  }
  return { changed, removed };
}

function runTests(tests) {
  let success = true;
  for (const mobile of [false, true]) {
    const cwd = mobile ? fileURLToPath(new URL('../' + mobileRoot, import.meta.url)) : root;
    const area = tests.filter(file => file.startsWith(mobileRoot) === mobile);
    // Keep command lines below the Windows limit, including on full runs.
    for (let offset = 0; offset < area.length; offset += 100) {
      const paths = area.slice(offset, offset + 100).map(file => './' + relative(cwd, root + file));
      const result = spawnSync(process.execPath, ['--test', '--test-concurrency=2', ...paths], { cwd, stdio: 'inherit' });
      if (result.error) throw result.error;
      success = result.status === 0 && success;
    }
  }
  return success;
}

function main() {
  const { values } = parseArgs({ options: {
    base: { type: 'string' },
    'last-validated': { type: 'boolean' },
    'route-from': { type: 'string' },
    scope: { type: 'string', default: 'all' },
    list: { type: 'boolean' },
  } });
  if (!['all', 'mobile'].includes(values.scope)) throw new Error('Scope must be all or mobile.');
  const ciBases = values['last-validated'] ? lastCiBases() : null;
  const base = ciBases ? ciBases.tests : values.base;
  const changes = changedFiles(base);
  const tracked = git('ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean);
  const untracked = git('ls-files', '-z', '--others', '--exclude-standard').split('\0').filter(Boolean);
  const files = new Map([...new Set(tracked)].filter(file => existsSync(root + file)).map(file => [
    file, sourceText.test(file) ? readFileSync(root + file, 'utf8') : '',
  ]));
  const changed = changes ? [...new Set([...changes.changed, ...untracked])] : null;
  const routeChanges = ciBases
    ? Object.fromEntries(Object.keys(publicationSteps).map(target => [target, changedFiles(ciBases[target])]))
    : Object.fromEntries(Object.keys(publicationSteps).map(target => [target, changedFiles(values['route-from'])]));
  const removed = [...new Set([...(changes?.removed ?? []), ...Object.values(routeChanges).flatMap(change => change?.removed ?? [])])];
  const dependencies = reverseDependencies(files, removed);
  const plan = planTests({ files, changed, dependencies, scope: values.scope });
  const bundled = reverseDependencies(files, removed, { bundleOnly: true });
  const routes = Object.fromEntries(Object.entries(routeChanges).map(([target, change]) => [
    target, releaseTargets(change?.changed ?? null, { dependencies: bundled })[target],
  ]));
  const summary = 'Base: ' + (changes ? base : 'full suite')
    + ' | Selected test files: ' + plan.tests.length + (plan.full ? ' (full)' : '')
    + ' | Fallback areas: ' + (plan.fallbacks.join(', ') || 'none');
  console.log(summary);
  if (process.env.GITHUB_OUTPUT) {
    for (const [target, enabled] of Object.entries(routes)) appendFileSync(process.env.GITHUB_OUTPUT, target + '=' + enabled + '\n');
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n\n'
      + plan.tests.map(file => '- ' + file).join('\n') + '\n');
  }
  if (values.list) {
    console.log(plan.tests.join('\n'));
  } else if (!runTests(plan.tests)) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
