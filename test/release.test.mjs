import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  nextReleaseVersion,
  publishedVersions,
  registry,
  releaseChannel,
  validateReleaseVersion,
} from '../scripts/release-policy.mjs';

const pipeline = {
  GITLAB_CI: 'true',
  CI_PIPELINE_SOURCE: 'push',
  CI_COMMIT_BRANCH: 'develop',
  CI_COMMIT_REF_PROTECTED: 'true',
  CI_COMMIT_SHA: '1234567890abcdef',
};

test('only protected develop/main push pipelines select a publish channel', () => {
  assert.equal(releaseChannel(pipeline), 'dev');
  assert.equal(releaseChannel({ ...pipeline, CI_COMMIT_BRANCH: 'main' }), 'latest');
  for (const override of [
    { GITLAB_CI: '' },
    { CI_PIPELINE_SOURCE: 'merge_request_event' },
    { CI_PIPELINE_SOURCE: 'schedule' },
    { CI_PIPELINE_SOURCE: 'web' },
    { CI_COMMIT_TAG: 'v1.0.0' },
    { CI_COMMIT_BRANCH: 'feature/sdk' },
    { CI_COMMIT_BRANCH: 'toString' },
    { CI_COMMIT_REF_PROTECTED: 'false' },
  ])
    assert.throws(() => releaseChannel({ ...pipeline, ...override }));
});

test('dev versions use the source base and avoid already-published timestamps', () => {
  assert.equal(nextReleaseVersion('1.2.3-dev.0', 'dev', [], 1234), '1.2.3-dev.1234');
  assert.equal(
    nextReleaseVersion('1.2.3', 'dev', ['1.2.3-dev.1234', '1.2.3-dev.1235'], 1234),
    '1.2.3-dev.1236',
  );
  for (const timestamp of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => nextReleaseVersion('1.2.3', 'dev', [], timestamp));
  assert.throws(() =>
    nextReleaseVersion(
      '1.2.3',
      'dev',
      [`1.2.3-dev.${Number.MAX_SAFE_INTEGER}`],
      Number.MAX_SAFE_INTEGER,
    ),
  );
});

test('stable releases use a higher explicit base or increment the highest stable patch', () => {
  assert.equal(nextReleaseVersion('0.1.0-dev.0', 'latest', []), '0.1.0');
  assert.equal(nextReleaseVersion('1.3.0', 'latest', ['1.2.9', '9.0.0-dev.1234']), '1.3.0');
  assert.equal(nextReleaseVersion('1.2.3-dev.0', 'latest', ['1.2.3']), '1.2.4');
  assert.equal(
    nextReleaseVersion('1.2.0', 'latest', ['1.9.99', '1.10.3', '1.10.10', '1.10.9']),
    '1.10.11',
  );
  assert.equal(nextReleaseVersion('1.2.0', 'latest', ['2.0.0', '1.20.0']), '2.0.1');
  assert.throws(() => nextReleaseVersion('1.2.3', 'latest', [`1.2.${Number.MAX_SAFE_INTEGER}`]));
  assert.throws(() => nextReleaseVersion('01.2.3', 'latest', []));
  assert.throws(() => nextReleaseVersion('1.2.3', 'beta', []));
});

test('release versions must match their dist-tag exactly', () => {
  validateReleaseVersion('1.2.3', 'latest');
  validateReleaseVersion('1.2.3-dev.1234', 'dev');
  for (const [version, tag] of [
    ['1.2.3-dev.1234', 'latest'],
    ['1.2.3', 'dev'],
    ['1.2.3-dev.0', 'dev'],
    ['1.2.3-dev.01', 'dev'],
    ['1.2.3-dev.1-dev.2', 'dev'],
    ['1.2.3-dev.9007199254740992', 'dev'],
    ['1.2.3+metadata', 'latest'],
    ['01.2.3', 'latest'],
    ['1.2.3', 'beta'],
  ])
    assert.throws(() => validateReleaseVersion(version, tag));
});

test('registry metadata is read without credentials or redirect following', async () => {
  const versions = await publishedVersions(async (url, init) => {
    assert.equal(url, `${registry}qwenwork-enterprise-sdk`);
    assert.equal(init.redirect, 'error');
    assert.deepEqual(init.headers, { 'cache-control': 'no-cache' });
    assert.ok(init.signal instanceof AbortSignal);
    return Response.json({ versions: { '1.2.3': {}, '1.2.4-dev.1234': {} } });
  });
  assert.deepEqual(versions, ['1.2.3', '1.2.4-dev.1234']);
  assert.deepEqual(await publishedVersions(async () => new Response(null, { status: 404 })), []);
});

test('registry errors never become an empty package history', async () => {
  for (const status of [401, 403, 429, 500])
    await assert.rejects(
      publishedVersions(async () => new Response(null, { status })),
      /metadata lookup failed/,
    );
  for (const body of [null, {}, { versions: [] }, { versions: '1.2.3' }])
    await assert.rejects(
      publishedVersions(async () => Response.json(body)),
      /versions map/,
    );
  await assert.rejects(publishedVersions(async () => new Response('not json')));
  await assert.rejects(
    publishedVersions(async () => {
      throw new Error('network unavailable');
    }),
    /network unavailable/,
  );
});

// Execute the real publish entrypoint in an isolated checkout. Every external command
// and metadata request is replaced; these tests cannot reach git or an npm registry.
async function fixture(t, scenario = 'success', branch = 'develop') {
  const base = resolve('.cache/agent-build/tasks/sdk/release-tests');
  await mkdir(base, { recursive: true });
  const cwd = await mkdtemp(join(base, 'release-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(join(cwd, 'scripts'));
  await mkdir(join(cwd, 'bin'));
  for (const name of ['publish-ci.mjs', 'release-gate.mjs', 'release-policy.mjs'])
    await cp(resolve('scripts', name), join(cwd, 'scripts', name));
  await writeFile(
    join(cwd, 'package.json'),
    JSON.stringify({
      name: 'qwenwork-enterprise-sdk',
      version: '0.1.0-dev.0',
      publishConfig: { registry, access: 'public' },
    }),
  );
  for (const format of ['esm', 'cjs'])
    for (const entry of ['app', 'admin']) {
      const dir = join(cwd, 'dist', format, entry);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'index.js'), '');
    }
  await writeFile(
    join(cwd, 'metadata.mjs'),
    `
    globalThis.fetch = async () => {
      if (process.env.RELEASE_TEST_SCENARIO === 'metadata-error') return new Response(null, { status: 503 });
      return Response.json({ versions: { '0.1.0': {} } });
    };
  `,
  );
  await writeFile(
    join(cwd, 'bin/git'),
    `#!${process.execPath}
    const fs = require('node:fs');
    if (process.argv[2] === 'rev-parse') console.log(process.env.CI_COMMIT_SHA);
    else if (process.argv[2] === 'ls-remote') {
      const count = fs.existsSync('remote-count') ? Number(fs.readFileSync('remote-count', 'utf8')) : 0;
      fs.writeFileSync('remote-count', String(count + 1));
      const stale = process.env.RELEASE_TEST_SCENARIO === 'stale' || (process.env.RELEASE_TEST_SCENARIO === 'advanced' && count > 0);
      console.log((stale ? 'newer-commit' : process.env.CI_COMMIT_SHA) + '\\trefs/heads/' + process.env.CI_COMMIT_BRANCH);
    } else process.exit(71);
  `,
    { mode: 0o755 },
  );
  await writeFile(
    join(cwd, 'bin/npm'),
    `#!${process.execPath}
    const fs = require('node:fs');
    const path = require('node:path');
    const assert = require('node:assert/strict');
    const args = process.argv.slice(2);
    const config = fs.readFileSync(process.env.npm_config_userconfig, 'utf8');
    assert.ok(config.includes('_authToken=\u0024{NPM_TOKEN}'));
    assert.ok(!config.includes(process.env.NPM_TOKEN));
    assert.equal(process.env.QWENWORK_OPENAPI_API_KEY, undefined);
    fs.appendFileSync('commands.jsonl', JSON.stringify(args) + '\\n');
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    if (args[0] === 'version') {
      pkg.version = args[1];
      fs.writeFileSync('package.json', JSON.stringify(pkg));
    } else if (args[0] === 'pack') {
      const filename = pkg.name + '-' + pkg.version + '.tgz';
      fs.writeFileSync(path.join(args[args.indexOf('--pack-destination') + 1], filename), 'fixture tarball');
      console.log(JSON.stringify([{ name: pkg.name, version: pkg.version, filename,
        integrity: 'sha512-fixture', files: [{ path: 'package.json' },
          { path: process.env.RELEASE_TEST_SCENARIO === 'bad-pack' ? '.env' : 'dist/esm/app/index.js' }] }]));
    } else if (args[0] === 'publish') {
      if (process.env.RELEASE_TEST_SCENARIO === 'publish-error') process.exit(19);
    } else process.exit(72);
  `,
    { mode: 0o755 },
  );
  const env = {
    PATH: `${join(cwd, 'bin')}:${process.env.PATH}`,
    ...pipeline,
    CI_COMMIT_BRANCH: branch,
    CI_PIPELINE_ID: 'test-pipeline',
    RELEASE_TEST_SCENARIO: scenario,
    NPM_TOKEN: 'release-test-token',
    QWENWORK_OPENAPI_API_KEY: 'integration-test-credential',
  };
  const run = (script, overrides = {}) =>
    spawnSync(process.execPath, ['--import', join(cwd, 'metadata.mjs'), `scripts/${script}.mjs`], {
      cwd,
      env: { ...env, ...overrides },
      encoding: 'utf8',
      timeout: 20_000,
    });
  return { cwd, run };
}

for (const [branch, tag] of [
  ['develop', 'dev'],
  ['main', 'latest'],
]) {
  test(`publish orchestration for ${branch} uses the right version/tag and cleans credentials`, async (t) => {
    const { cwd, run } = await fixture(t, 'success', branch);
    const result = run('publish-ci');
    assert.equal(result.status, 0, result.stderr);
    const task = join(cwd, '.cache/agent-build/tasks/npm-release');
    const reportText = await readFile(join(task, 'publish-result.json'), 'utf8');
    const report = JSON.parse(reportText);
    assert.equal(report.tag, tag);
    validateReleaseVersion(report.version, tag);
    if (tag === 'latest') assert.equal(report.version, '0.1.1');
    assert.equal(report.commit, pipeline.CI_COMMIT_SHA);
    assert.equal(report.registry, registry);
    const commands = (await readFile(join(cwd, 'commands.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map(JSON.parse);
    assert.deepEqual(
      commands.map((cmd) => cmd[0]),
      ['version', 'pack', 'publish'],
    );
    assert.ok(commands[0].includes('--no-git-tag-version'));
    assert.deepEqual(commands[2], [
      'publish',
      join(task, report.tarball),
      '--registry',
      registry,
      '--tag',
      tag,
      '--access',
      'public',
    ]);
    assert.equal(
      JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')).version,
      report.version,
    );
    assert.ok(!`${result.stdout}${result.stderr}${reportText}`.includes('release-test-token'));
    await assert.rejects(readFile(join(task, 'npmrc')), { code: 'ENOENT' });
  });
}

for (const [scenario, pattern, reachedPublish] of [
  ['metadata-error', /metadata lookup failed/, false],
  ['stale', /Branch has advanced/, false],
  ['advanced', /Branch advanced while preparing/, false],
  ['bad-pack', /Unexpected file/, false],
  ['publish-error', /Command failed/, true],
]) {
  test(`publish fails closed for ${scenario}`, async (t) => {
    const { cwd, run } = await fixture(t, scenario);
    const result = run('publish-ci');
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, pattern);
    const commands = await readFile(join(cwd, 'commands.jsonl'), 'utf8').catch(() => '');
    assert.equal(commands.includes('["publish",'), reachedPublish);
    const task = join(cwd, '.cache/agent-build/tasks/npm-release');
    await assert.rejects(readFile(join(task, 'publish-result.json')), { code: 'ENOENT' });
    await assert.rejects(readFile(join(task, 'npmrc')), { code: 'ENOENT' });
  });
}

test('direct publish gate rejects local, MR, prerelease/latest and mismatched tag invocations', async (t) => {
  const { cwd, run } = await fixture(t);
  for (const overrides of [
    { GITLAB_CI: '' },
    { CI_PIPELINE_SOURCE: 'merge_request_event' },
    { CI_COMMIT_BRANCH: 'main', npm_config_tag: 'latest' },
  ]) {
    assert.equal(run('release-gate', overrides).status, 1);
  }
  const pkg = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
  pkg.version = '0.1.0-dev.1234';
  await writeFile(join(cwd, 'package.json'), JSON.stringify(pkg));
  assert.equal(run('release-gate', { npm_config_tag: 'latest' }).status, 1);
  assert.equal(run('release-gate', { npm_config_tag: 'dev' }).status, 0);
});
