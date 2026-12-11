import { pathToFileURL } from 'node:url';
import { createAppleClient } from './app-store-submission.mjs';

const APP_ID = '6809887853';
const BUNDLE_ID = 'br.com.energetica.energetico';
const GROUP_NAME = 'ENERGETICO Validacao';
const BUILD_NUMBER = process.env.APP_STORE_BUILD || '';
const MARKETING_VERSION = process.env.APP_STORE_VERSION || '';
const MAX_ATTEMPTS = Number(process.env.TESTFLIGHT_MAX_ATTEMPTS || 40);
const POLL_MS = Number(process.env.TESTFLIGHT_POLL_MS || 30_000);

const attr = value => value?.attributes || {};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function list(client, path) {
  const result = [];
  const seen = new Set();
  while (path) {
    if (seen.has(path) || seen.size >= 30) throw new Error('Unexpected Apple pagination.');
    seen.add(path);
    const page = await client.request('GET', path);
    result.push(...(page.data || []));
    path = page.links?.next;
  }
  return result;
}

export async function readNextTestFlightBuild(client, version) {
  if (!/^\d+(?:\.\d+){0,2}$/.test(version)) throw new Error('Invalid iOS marketing version.');
  const filter = new URLSearchParams({ 'filter[app]': APP_ID, 'filter[platform]': 'IOS', 'filter[version]': version });
  const trains = await list(client, `/v1/preReleaseVersions?${filter}`);
  if (trains.length > 1 || trains.some(train => !train.id || attr(train).version !== version || attr(train).platform !== 'IOS')) {
    throw new Error('App Store Connect returned an unexpected iOS version.');
  }
  const builds = trains.length
    ? await list(client, `/v1/preReleaseVersions/${encodeURIComponent(trains[0].id)}/builds?limit=200&fields[builds]=version`)
    : [];
  const versions = builds.map(build => attr(build).version);
  if (versions.some(value => typeof value !== 'string' || !/^\d+(?:\.\d+){0,2}$/.test(value))) {
    throw new Error('App Store Connect returned an invalid build number.');
  }
  const highest = versions.sort(new Intl.Collator('en', { numeric: true }).compare).at(-1) ?? null;
  const major = highest ? BigInt(highest.split('.')[0]) : 0n;
  return { highest, build: String((major < 4000n ? 4000n : major) + 1n) };
}

export function chooseLatestBuild(builds, buildNumber = BUILD_NUMBER) {
  return builds
    .filter(build => attr(build).expired !== true && (!buildNumber || String(attr(build).version) === String(buildNumber)))
    .sort((a, b) => String(attr(b).uploadedDate || '').localeCompare(String(attr(a).uploadedDate || '')))[0];
}

export function chooseInternalGroup(groups, name = GROUP_NAME) {
  return groups.find(group => attr(group).name === name && (attr(group).isInternal === true || attr(group).isInternalGroup === true))
    || groups.find(group => attr(group).name === name);
}

async function findLatestBuild(client, { buildNumber, version }) {
  const filters = new URLSearchParams({ 'filter[app]': APP_ID, sort: '-uploadedDate' });
  if (buildNumber) filters.set('filter[version]', buildNumber);
  if (version) {
    filters.set('filter[preReleaseVersion.platform]', 'IOS');
    filters.set('filter[preReleaseVersion.version]', version);
  }
  const builds = await list(client, `/v1/builds?${filters}`);
  return chooseLatestBuild(builds, buildNumber);
}

async function waitForComplete(client, selectors) {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const build = await findLatestBuild(client, selectors);
    if (!build) {
      console.log(`Build ${selectors.buildNumber || 'mais recente'} ainda não apareceu na Apple; tentativa ${attempt}/${MAX_ATTEMPTS}.`);
      if (attempt < MAX_ATTEMPTS) await sleep(POLL_MS);
      continue;
    }
    const state = attr(build).processingState || 'UNKNOWN';
    console.log(`Build ${attr(build).version} (${build.id}) em ${state}; tentativa ${attempt}/${MAX_ATTEMPTS}.`);
    if (['FAILED', 'INVALID'].includes(state)) throw new Error(`A Apple marcou a build como ${state}; verifique os detalhes no App Store Connect.`);
    if (state !== 'VALID') {
      if (attempt < MAX_ATTEMPTS) await sleep(POLL_MS);
      continue;
    }
    let internalState = 'PROCESSING';
    try {
      const betaDetail = await client.request('GET', `/v1/builds/${build.id}/buildBetaDetail`);
      internalState = attr(betaDetail.data).internalBuildState || 'UNKNOWN';
    } catch (error) {
      if (!/HTTP 404\./.test(error.message)) throw error;
    }
    console.log(`Build ${attr(build).version} disponível para beta interna em ${internalState}.`);
    if (['READY_FOR_BETA_TESTING', 'IN_BETA_TESTING'].includes(internalState)) return build;
    if (['PROCESSING_EXCEPTION', 'MISSING_EXPORT_COMPLIANCE', 'IN_EXPORT_COMPLIANCE_REVIEW', 'EXPIRED'].includes(internalState)) {
      throw new Error(`A Apple marcou a disponibilidade interna da build como ${internalState}; verifique o App Store Connect.`);
    }
    if (attempt < MAX_ATTEMPTS) await sleep(POLL_MS);
  }
  throw new Error('A build permaneceu em processamento dentro do limite automático; nenhuma associação foi feita.');
}

async function buildHasGroup(client, build, group) {
  const response = await client.request('GET', `/v1/builds/${build.id}?include=betaGroups`);
  const relationship = response.data?.relationships?.betaGroups;
  if (response.data?.id !== build.id || !Array.isArray(relationship?.data)) {
    throw new Error('A Apple não confirmou o relacionamento da build consultada.');
  }
  if (relationship.data.some(item => item.type === 'betaGroups' && item.id === group.id)) return true;
  const paging = relationship.meta?.paging || {};
  const hasNextCursor = paging.nextCursor != null && String(paging.nextCursor).length > 0;
  if (relationship.links?.next || hasNextCursor || Number(paging.total) > relationship.data.length) {
    throw new Error('A lista de grupos da build está incompleta; nenhuma associação foi confirmada.');
  }
  return false;
}

export async function attachLatestTestFlightBuild(client, { buildNumber = BUILD_NUMBER, version = MARKETING_VERSION } = {}) {
  const build = await waitForComplete(client, { buildNumber, version });
  const groups = await list(client, `/v1/betaGroups?filter[app]=${APP_ID}`);
  const group = chooseInternalGroup(groups);
  if (!group) throw new Error(`Grupo interno ${GROUP_NAME} não encontrado; nenhuma associação foi feita.`);
  if (attr(group).hasAccessToAllBuilds === true) {
    return { status: 'AUTO_INCLUDED', build: attr(build).version, buildId: build.id, group: attr(group).name };
  }
  if (await buildHasGroup(client, build, group)) {
    return { status: 'ALREADY_ATTACHED', build: attr(build).version, buildId: build.id, group: attr(group).name };
  }
  try {
    await client.request('POST', `/v1/betaGroups/${group.id}/relationships/builds`, {
      data: [{ type: 'builds', id: build.id }],
    });
  } catch (error) {
    // App Store Connect sometimes completes this write but lets the HTTP
    // response exceed the client timeout. Verify the resulting relationship
    // before reporting a false failure or attempting a duplicate write.
    if (!/timeout|timed out|aborted/i.test(String(error?.message || error))) throw error;
    if (await buildHasGroup(client, build, group)) {
      return {
        status: 'ATTACHED_AFTER_TIMEOUT',
        build: attr(build).version,
        buildId: build.id,
        group: attr(group).name,
      };
    }
    throw error;
  }
  if (!(await buildHasGroup(client, build, group))) {
    throw new Error('A associação da build ao grupo não foi confirmada pela Apple.');
  }
  return { status: 'ATTACHED', build: attr(build).version, buildId: build.id, group: attr(group).name };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const client = createAppleClient();
    if (process.argv[2] === 'next-build') {
      const version = process.argv[3];
      const { highest, build } = await readNextTestFlightBuild(client, version);
      console.error(`Maior build da versão ${version} no App Store Connect: ${highest ?? 'nenhuma'}.`);
      console.log(`build=${build}`);
      console.log(`version=${version}`);
    } else {
      console.log(JSON.stringify(await attachLatestTestFlightBuild(client)));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
