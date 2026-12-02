import { execFileSync } from 'node:child_process';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import {
  nextReleaseVersion,
  packageName,
  publishedVersions,
  registry,
  releaseChannel,
  validateReleaseVersion,
} from './release-policy.mjs';

const tag = releaseChannel(process.env);
if (!process.env.NPM_TOKEN?.trim() || /[\r\n]/.test(process.env.NPM_TOKEN))
  throw new Error('NPM_TOKEN must be provided by a masked, protected GitLab CI variable');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const commit = git('rev-parse', 'HEAD');
if (commit !== process.env.CI_COMMIT_SHA)
  throw new Error('Checkout does not match the pipeline commit');

// Do not let a slower, superseded pipeline move a dist-tag back to older code.
const remoteHead = () =>
  git('ls-remote', '--exit-code', 'origin', `refs/heads/${process.env.CI_COMMIT_BRANCH}`).split(
    /\s+/,
  )[0];
if (remoteHead() !== commit)
  throw new Error('Branch has advanced; publish from its newer pipeline');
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
  pkg.publishConfig?.access !== 'public'
)
  throw new Error('Unexpected package name or publish destination');
const version = nextReleaseVersion(pkg.version, tag, await publishedVersions());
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
    `registry=${registry}\n//registry.npmjs.org/:_authToken=\${NPM_TOKEN}\n`,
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
  if (remoteHead() !== commit) throw new Error('Branch advanced while preparing the tarball');
  npm([
    'publish',
    join(task, packed.filename),
    '--registry',
    registry,
    '--tag',
    tag,
    '--access',
    'public',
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
        pipelineId: process.env.CI_PIPELINE_ID,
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
