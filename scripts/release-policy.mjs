export const registry = 'https://registry.npmjs.org/';
export const packageName = 'qwenwork-enterprise-sdk';

export function releaseChannel(env) {
  if (env.GITLAB_CI !== 'true' || env.CI_PIPELINE_SOURCE !== 'push' || env.CI_COMMIT_TAG)
    throw new Error('Publishing requires a GitLab branch push pipeline');
  const tag =
    env.CI_COMMIT_BRANCH === 'develop'
      ? 'dev'
      : env.CI_COMMIT_BRANCH === 'main'
        ? 'latest'
        : undefined;
  if (!tag) throw new Error('Only develop and main can publish');
  if (env.CI_COMMIT_REF_PROTECTED !== 'true')
    throw new Error('Protect develop/main before enabling npm publishing');
  return tag;
}

function stableParts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
    throw new Error('Expected an x.y.z version with nonnegative integer components');
  const parts = version.split('.').map(Number);
  if (!parts.every(Number.isSafeInteger))
    throw new Error('Version component exceeds the safe integer range');
  return parts;
}
function compare(left, right) {
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}

export function nextReleaseVersion(sourceVersion, tag, versions, timestamp = Date.now()) {
  if (!['dev', 'latest'].includes(tag)) throw new Error('Unsupported npm dist-tag');
  const base = sourceVersion.split(/[+-]/, 1)[0];
  const baseParts = stableParts(base);
  if (tag === 'dev') {
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0)
      throw new Error('Invalid release timestamp');
    const used = new Set(versions);
    while (used.has(`${base}-dev.${timestamp}`)) timestamp++;
    if (!Number.isSafeInteger(timestamp))
      throw new Error('Release timestamp exceeds the safe integer range');
    return `${base}-dev.${timestamp}`;
  }
  let highest;
  for (const version of versions) {
    if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) continue;
    const parts = stableParts(version);
    if (!highest || compare(parts, highest) > 0) highest = parts;
  }
  if (!highest || compare(baseParts, highest) > 0) return base;
  highest[2]++;
  if (!Number.isSafeInteger(highest[2]))
    throw new Error('Patch version exceeds the safe integer range');
  return highest.join('.');
}

export function validateReleaseVersion(version, tag) {
  if (tag === 'latest') stableParts(version);
  else {
    const match = typeof version === 'string' && /^(.+)-dev\.([1-9]\d*)$/.exec(version);
    if (tag !== 'dev' || !match || !Number.isSafeInteger(Number(match[2])))
      throw new Error('The release version does not match the branch dist-tag');
    stableParts(match[1]);
  }
}

export async function publishedVersions(fetchImpl = fetch) {
  const response = await fetchImpl(`${registry}${packageName}`, {
    redirect: 'error',
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`npm metadata lookup failed (HTTP ${response.status})`);
  const body = await response.json();
  if (!body?.versions || typeof body.versions !== 'object' || Array.isArray(body.versions))
    throw new Error('npm metadata has no versions map');
  return Object.keys(body.versions);
}
