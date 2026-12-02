import { readFile } from 'node:fs/promises';

export const registry = 'https://registry.npmjs.org/';
export const packageName = 'qwenwork-enterprise-managed-agent-sdk';
export const repository = 'qwen-work/qwenwork-enterprise-sdk';

function stableVersion(version) {
  if (
    typeof version !== 'string' ||
    version.trim() !== version ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
  )
    throw new Error('Expected an x.y.z version with nonnegative integer components');
  if (!version.split('.').every((part) => Number.isSafeInteger(Number(part))))
    throw new Error('Version component exceeds the safe integer range');
  return version;
}

export function parseReleaseTag(ref) {
  const match =
    typeof ref === 'string' &&
    /^release\/(\d+\.\d+\.\d+)(?:-((?:beta|rc)(?:\.?(?:0|[1-9]\d*))?))?$/.exec(ref);
  if (!match || match[0] !== ref)
    throw new Error('Expected release/x.y.z, release/x.y.z-beta1 or release/x.y.z-rc');
  stableVersion(match[1]);
  return { version: ref.slice('release/'.length), tag: match[2] ?? 'latest' };
}

export function releaseContext(env, event = {}) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== repository)
    throw new Error(`Publishing requires GitHub Actions in ${repository}`);
  if (env.GITHUB_EVENT_NAME === 'push' && env.GITHUB_REF === 'refs/heads/main') {
    if (env.GITHUB_REF_PROTECTED !== 'true')
      throw new Error('Protect main with required SDK CI checks before publishing');
    if (event.deleted) throw new Error('A deleted branch cannot publish');
    return { kind: 'dev', tag: 'dev', ref: env.GITHUB_REF };
  }
  if (env.GITHUB_EVENT_NAME === 'release') {
    if (event.action !== 'published' || event.release?.draft !== false)
      throw new Error('Only a published GitHub Release can publish');
    const release = event.release;
    const selected = parseReleaseTag(release.tag_name);
    if (release.name !== release.tag_name)
      throw new Error('Release name must exactly match its release/... Git tag');
    if (env.GITHUB_REF !== `refs/tags/${release.tag_name}`)
      throw new Error('Release tag does not match the workflow ref');
    return { kind: 'release', ...selected, ref: env.GITHUB_REF, releaseId: release.id };
  }
  throw new Error('Only a main push or a published GitHub Release can publish');
}

export async function readReleaseContext(env = process.env) {
  const event = env.GITHUB_EVENT_PATH
    ? JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'))
    : {};
  return releaseContext(env, event);
}

export function nextDevVersion(sourceVersion, versions, timestamp = Date.now()) {
  const base = stableVersion(sourceVersion.split(/[+-]/, 1)[0]);
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0)
    throw new Error('Invalid release timestamp');
  const used = new Set(versions);
  while (used.has(`${base}-dev.${timestamp}`)) timestamp++;
  if (!Number.isSafeInteger(timestamp))
    throw new Error('Release timestamp exceeds the safe integer range');
  return `${base}-dev.${timestamp}`;
}

export function validateReleaseVersion(version, tag) {
  if (tag === 'dev') {
    const match = typeof version === 'string' && /^(.+)-dev\.([1-9]\d*)$/.exec(version);
    if (!match || match[0] !== version || !Number.isSafeInteger(Number(match[2])))
      throw new Error('Expected an x.y.z-dev.<Unix millisecond timestamp> version');
    stableVersion(match[1]);
  } else if (parseReleaseTag(`release/${version}`).tag !== tag) {
    throw new Error('The release version does not match the npm dist-tag');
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
