import { execFileSync } from 'node:child_process';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import {
  nextDevVersion,
  packageName,
  publishedVersions,
  registry,
  readReleaseContext,
  repository,
  validateReleaseVersion,
} from './release-policy.mjs';

const context = await readReleaseContext();
const { tag } = context;
const token = process.env.NPM_TOKEN;
if (token && (!token.trim() || /[\r\n]/.test(token)))
  throw new Error('NPM_TOKEN must be nonempty and contain no newlines');
if (
  !token &&
  (!process.env.ACTIONS_ID_TOKEN_REQUEST_URL || !process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN)
)
  throw new Error('Configure npm trusted publishing (id-token: write) or the NPM_TOKEN secret');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const commit = git('rev-parse', 'HEAD');
if (commit !== process.env.GITHUB_SHA)
  throw new Error('Checkout does not match the pipeline commit');

const verifyRef = () => {
  const refs = new Map(
    git('ls-remote', '--exit-code', 'origin', context.ref, `${context.ref}^{}`)
      .split('\n')
      .map((line) => {
        const [sha, ref] = line.split(/\s+/);
        return [ref, sha];
      }),
  );
  if ((refs.get(`${context.ref}^{}`) ?? refs.get(context.ref)) !== commit)
    throw new Error('Remote ref changed; refusing to publish a stale commit');
};
verifyRef();
if (context.kind === 'release') {
  git('fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main');
  git('merge-base', '--is-ancestor', commit, 'refs/remotes/origin/main');
}
for (const path of [
  'dist/esm/admin/index.js',
  'dist/esm/app/index.js',
  'dist/cjs/admin/index.js',
  'dist/cjs/app/index.js',
])
  await access(path); // Supplied by the successful test job, not rebuilt in this job.

const pkg = JSON.parse(await readFile('package.json', 'utf8'));
if (
  pkg.name !== packageName ||
  pkg.publishConfig?.registry !== registry ||
  pkg.publishConfig?.access !== 'public' ||
  pkg.repository?.url !== `git+https://github.com/${repository}.git`
)
  throw new Error('Unexpected package name or publish destination');
const versions = await publishedVersions();
const version = context.version ?? nextDevVersion(pkg.version, versions);
if (versions.includes(version))
  throw new Error(`Version ${version} is already published; create a Release with a new version`);
validateReleaseVersion(version, tag);
const task = resolve('.cache/agent-build/tasks/npm-release');
await mkdir(task, { recursive: true });
const config = join(task, 'npmrc');
const childEnv = { ...process.env, npm_config_userconfig: config, npm_config_tag: tag };
delete childEnv.QWENWORK_OPENAPI_API_KEY;
const npm = (args, json = false) =>
  execFileSync('npm', args, {
    env: childEnv,
    encoding: 'utf8',
    stdio: json ? 'pipe' : 'inherit',
  });

try {
  // Only the environment variable reference is written; the token stays in memory.
  await writeFile(
    config,
    `registry=${registry}\n${token ? '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n' : ''}`,
    { mode: 0o600 },
  );
  npm(['version', version, '--no-git-tag-version', '--allow-same-version', '--ignore-scripts']);
  execFileSync(process.execPath, ['scripts/release-gate.mjs'], { env: childEnv, stdio: 'inherit' });
  const packed = JSON.parse(npm(['pack', '--json', '--pack-destination', task], true))[0];
  if (
    packed.name !== packageName ||
    packed.version !== version ||
    packed.filename !== `${packageName}-${version}.tgz`
  )
    throw new Error('Packed package does not match the selected release');
  for (const file of packed.files) {
    if (
      !/^(dist\/|README(?:\.zh-CN)?\.md$|LICENSE$|THIRD_PARTY_NOTICES\.md$|package\.json$)/.test(
        file.path,
      )
    )
      throw new Error('Unexpected file in the release tarball');
  }
  verifyRef();
  npm([
    'publish',
    join(task, packed.filename),
    '--registry',
    registry,
    '--tag',
    tag,
    '--access',
    'public',
    '--provenance',
  ]);
  await writeFile(
    join(task, 'publish-result.json'),
    JSON.stringify(
      {
        package: packageName,
        version,
        tag,
        registry,
        commit,
        runId: process.env.GITHUB_RUN_ID,
        runAttempt: process.env.GITHUB_RUN_ATTEMPT,
        ref: context.ref,
        releaseId: context.releaseId,
        tarball: packed.filename,
        integrity: packed.integrity,
      },
      null,
      2,
    ) + '\n',
  );
} finally {
  await rm(config, { force: true });
}
