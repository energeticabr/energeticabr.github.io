import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const epoch = Date.UTC(2026, 11, 6);

export function releaseNumbers(now = Date.now()) {
  const seconds = Math.floor((now - epoch) / 1000);
  if (!Number.isSafeInteger(seconds) || seconds < 0) throw new Error('Invalid release timestamp.');
  // The reusable workflows have a new run counter. Start above the legacy
  // builds and use time at the start of each serialized store build instead.
  const android = 10_000 + seconds;
  const appleSlot = Math.floor(seconds / 30);
  const appleMajor = 4_000 + Math.floor(appleSlot / 9_900);
  if (android > 2_100_000_000 || appleMajor > 9_999) throw new Error('Release number exhausted.');
  const ios = [appleMajor, Math.floor(appleSlot / 99) % 100, appleSlot % 99 + 1].join('.');
  return { android, ios };
}

function currentRevision() {
  if (process.env.GITHUB_REF !== 'refs/heads/main') return true;
  const main = execFileSync('git', ['ls-remote', 'origin', 'refs/heads/main'], { encoding: 'utf8' }).split(/\s+/)[0];
  if (!/^[a-f0-9]{40}$/.test(main)) throw new Error('Could not verify the current main revision.');
  const current = main === process.env.GITHUB_SHA;
  if (!current) console.error('A newer main revision will handle this publication.');
  return current;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2];
  if (command === 'check') {
    console.log('current=' + currentRevision());
  } else if (command === 'android' || command === 'ios') {
    console.log('build=' + releaseNumbers()[command]);
  } else {
    throw new Error('Specify check, android, or ios.');
  }
}
