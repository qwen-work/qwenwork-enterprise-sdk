import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  nextDevVersion,
  parseReleaseTag,
  publishedVersions,
  registry,
  releaseContext,
  repository,
  validateReleaseVersion,
} from '../scripts/release-policy.mjs';

const pipeline = {
  GITHUB_ACTIONS: 'true',
  GITHUB_REPOSITORY: repository,
  GITHUB_EVENT_NAME: 'push',
  GITHUB_REF: 'refs/heads/main',
  GITHUB_REF_PROTECTED: 'true',
  GITHUB_SHA: '1234567890abcdef',
};

const releaseEvent = (tag = 'release/0.1.0') => ({
  action: 'published',
  release: { id: 42, name: tag, tag_name: tag, draft: false, prerelease: tag.includes('-') },
});

test('only protected main pushes in the canonical GitHub repository publish dev', () => {
  assert.equal(releaseContext(pipeline).tag, 'dev');
  for (const override of [
    { GITHUB_ACTIONS: '' },
    { GITHUB_REPOSITORY: 'someone/fork' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_EVENT_NAME: 'pull_request_target' },
    { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { GITHUB_EVENT_NAME: 'schedule' },
    { GITHUB_REF: 'refs/tags/release/1.0.0' },
    { GITHUB_REF: 'refs/heads/develop' },
    { GITHUB_REF_PROTECTED: 'false' },
  ])
    assert.throws(() => releaseContext({ ...pipeline, ...override }));
  assert.throws(() => releaseContext(pipeline, { deleted: true }));
});

test('Release and Git tag names select exact npm versions and dist-tags', () => {
  for (const [version, tag] of [
    ['0.1.0', 'latest'],
    ['0.1.0-beta', 'beta'],
    ['0.1.0-beta1', 'beta1'],
    ['0.1.0-rc', 'rc'],
    ['0.1.0-rc1', 'rc1'],
    ['0.1.0-rc.1', 'rc.1'],
  ]) {
    const ref = `release/${version}`;
    assert.deepEqual(parseReleaseTag(ref), { version, tag });
    const env = { ...pipeline, GITHUB_EVENT_NAME: 'release', GITHUB_REF: `refs/tags/${ref}` };
    assert.deepEqual(releaseContext(env, releaseEvent(ref)), {
      kind: 'release',
      version,
      tag,
      ref: env.GITHUB_REF,
      releaseId: 42,
    });
    validateReleaseVersion(version, tag);
  }
  for (const name of [
    'v0.1.0',
    'release/v0.1.0',
    'release/01.1.0',
    'release/0.1.0-dev.1',
    'release/0.1.0-beta01',
    'release/0.1.0-rc.01',
    'release/0.1.0-unknown',
    'release/0.1.0+build',
    'release/0.1.0-rc\n',
    'release/9007199254740992.0.0',
  ])
    assert.throws(() => parseReleaseTag(name));
});

test('draft, edited, mismatched-name and mismatched-ref Releases are rejected', () => {
  const event = releaseEvent();
  const env = { ...pipeline, GITHUB_EVENT_NAME: 'release', GITHUB_REF: 'refs/tags/release/0.1.0' };
  for (const invalid of [
    {},
    { ...event, action: 'created' },
    { ...event, action: 'edited' },
    { ...event, release: { ...event.release, draft: true } },
    { ...event, release: { ...event.release, name: '0.1.0' } },
    { ...event, release: { ...event.release, name: '' } },
  ])
    assert.throws(() => releaseContext(env, invalid));
  assert.throws(() => releaseContext({ ...env, GITHUB_REF: 'refs/tags/release/0.2.0' }, event));
});

test('dev versions use the source base and avoid already-published timestamps', () => {
  assert.equal(nextDevVersion('1.2.3-dev.0', [], 1234), '1.2.3-dev.1234');
  assert.equal(
    nextDevVersion('1.2.3', ['1.2.3-dev.1234', '1.2.3-dev.1235'], 1234),
    '1.2.3-dev.1236',
  );
  for (const timestamp of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => nextDevVersion('1.2.3', [], timestamp));
  assert.throws(() =>
    nextDevVersion('1.2.3', [`1.2.3-dev.${Number.MAX_SAFE_INTEGER}`], Number.MAX_SAFE_INTEGER),
  );
});

test('release versions must match their dist-tag exactly', () => {
  validateReleaseVersion('1.2.3', 'latest');
  validateReleaseVersion('1.2.3-dev.1234', 'dev');
  for (const [version, tag] of [
    ['1.2.3-dev.1234', 'latest'],
    ['1.2.3', 'dev'],
    ['1.2.3-dev.0', 'dev'],
    ['1.2.3-dev.01', 'dev'],
    ['1.2.3-dev.1234\n', 'dev'],
    ['1.2.3-dev.1-dev.2', 'dev'],
    ['1.2.3-dev.9007199254740992', 'dev'],
    ['1.2.3+metadata', 'latest'],
    ['01.2.3', 'latest'],
    ['1.2.3', 'beta'],
    ['1.2.3-beta1', 'beta'],
    ['1.2.3-rc', 'latest'],
  ])
    assert.throws(() => validateReleaseVersion(version, tag));
});

test('registry metadata is read without credentials or redirect following', async () => {
  const versions = await publishedVersions(async (url, init) => {
    assert.equal(url, `${registry}qwenwork-enterprise-managed-agent-sdk`);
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
async function fixture(t, scenario = 'success', channel = 'dev') {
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
      name: 'qwenwork-enterprise-managed-agent-sdk',
      version: '0.1.0-dev.0',
      publishConfig: { registry, access: 'public' },
      repository: { type: 'git', url: `git+https://github.com/${repository}.git` },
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
      return Response.json({ versions: { [process.env.RELEASE_TEST_SCENARIO === 'duplicate' ? '0.1.0' : '0.0.9']: {} } });
    };
  `,
  );
  await writeFile(
    join(cwd, 'bin/git'),
    `#!${process.execPath}
    const fs = require('node:fs');
    fs.appendFileSync('git-commands.jsonl', JSON.stringify(process.argv.slice(2)) + '\\n');
    if (process.argv[2] === 'rev-parse') console.log(process.env.RELEASE_TEST_SCENARIO === 'wrong-commit' ? 'wrong-commit' : process.env.GITHUB_SHA);
    else if (process.argv[2] === 'ls-remote') {
      const count = fs.existsSync('remote-count') ? Number(fs.readFileSync('remote-count', 'utf8')) : 0;
      fs.writeFileSync('remote-count', String(count + 1));
      const stale = process.env.RELEASE_TEST_SCENARIO === 'stale' || (process.env.RELEASE_TEST_SCENARIO === 'advanced' && count > 0);
      const sha = stale ? 'newer-commit' : process.env.GITHUB_SHA;
      const ref = process.env.GITHUB_REF;
      if (process.env.RELEASE_TEST_SCENARIO === 'annotated') console.log('tag-object\\t' + ref + '\\n' + sha + '\\t' + ref + '^{}');
      else console.log(sha + '\\t' + ref);
    } else if (process.argv[2] === 'fetch') {
      process.exit(0);
    } else if (process.argv[2] === 'merge-base') {
      process.exit(process.env.RELEASE_TEST_SCENARIO === 'off-main' ? 1 : 0);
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
    if (process.env.NPM_TOKEN) {
      assert.ok(config.includes('_authToken=\u0024{NPM_TOKEN}'));
      assert.ok(!config.includes(process.env.NPM_TOKEN));
    } else {
      assert.ok(!config.includes('_authToken'));
      assert.ok(process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
    }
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
    GITHUB_RUN_ID: 'test-pipeline',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_PATH: join(cwd, 'event.json'),
    RELEASE_TEST_SCENARIO: scenario,
    NPM_TOKEN: 'release-test-token',
    QWENWORK_OPENAPI_API_KEY: 'integration-test-credential',
  };
  let event = {};
  if (channel !== 'dev') {
    const tag = `release/0.1.0${channel === 'latest' ? '' : `-${channel}`}`;
    env.GITHUB_EVENT_NAME = 'release';
    env.GITHUB_REF = `refs/tags/${tag}`;
    event = releaseEvent(tag);
  }
  await writeFile(env.GITHUB_EVENT_PATH, JSON.stringify(event));
  const run = (script, overrides = {}) =>
    spawnSync(process.execPath, ['--import', join(cwd, 'metadata.mjs'), `scripts/${script}.mjs`], {
      cwd,
      env: { ...env, ...overrides },
      encoding: 'utf8',
      timeout: 20_000,
    });
  return { cwd, run };
}

for (const tag of ['dev', 'latest', 'beta', 'beta1', 'rc']) {
  test(`publish orchestration for ${tag} uses the exact version/tag and cleans credentials`, async (t) => {
    const { cwd, run } = await fixture(t, 'success', tag);
    const result = run('publish-ci');
    assert.equal(result.status, 0, result.stderr);
    const task = join(cwd, '.cache/agent-build/tasks/npm-release');
    const reportText = await readFile(join(task, 'publish-result.json'), 'utf8');
    const report = JSON.parse(reportText);
    assert.equal(report.tag, tag);
    validateReleaseVersion(report.version, tag);
    if (tag !== 'dev') assert.equal(report.version, `0.1.0${tag === 'latest' ? '' : `-${tag}`}`);
    assert.equal(report.commit, pipeline.GITHUB_SHA);
    assert.equal(report.runId, 'test-pipeline');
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
      '--provenance',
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
  ['stale', /Remote ref changed/, false],
  ['advanced', /Remote ref changed/, false],
  ['wrong-commit', /Checkout does not match/, false],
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

test('direct publish gate rejects local, PR, prerelease/latest and mismatched tag invocations', async (t) => {
  const { cwd, run } = await fixture(t);
  for (const overrides of [
    { GITHUB_ACTIONS: '' },
    { GITHUB_EVENT_NAME: 'pull_request' },
    { npm_config_tag: 'latest' },
  ]) {
    assert.equal(run('release-gate', overrides).status, 1);
  }
  const pkg = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
  pkg.version = '0.1.0-dev.1234';
  await writeFile(join(cwd, 'package.json'), JSON.stringify(pkg));
  assert.equal(run('release-gate', { npm_config_tag: 'latest' }).status, 1);
  assert.equal(run('release-gate', { npm_config_tag: 'dev' }).status, 0);
});

test('OIDC publishing works without a stored npm token', async (t) => {
  const { cwd, run } = await fixture(t);
  const result = run('publish-ci', {
    NPM_TOKEN: '',
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.example.test/token',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'oidc-test-credential',
  });
  assert.equal(result.status, 0, result.stderr);
  await assert.rejects(readFile(join(cwd, '.cache/agent-build/tasks/npm-release/npmrc')));
});

test('missing or malformed publishing credentials fail before invoking npm', async (t) => {
  const { cwd, run } = await fixture(t);
  for (const NPM_TOKEN of ['', ' ', 'token\n']) {
    const result = run('publish-ci', { NPM_TOKEN });
    assert.equal(result.status, 1);
    await assert.rejects(readFile(join(cwd, 'commands.jsonl')));
  }
});

for (const [scenario, pattern] of [
  ['duplicate', /already published/],
  ['off-main', /Command failed/],
]) {
  test(`Release ${scenario} fails without changing or publishing the version`, async (t) => {
    const { cwd, run } = await fixture(t, scenario, 'latest');
    const result = run('publish-ci');
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, pattern);
    await assert.rejects(readFile(join(cwd, 'commands.jsonl')));
  });
}

test('annotated Release tags are compared using the peeled commit', async (t) => {
  const { cwd, run } = await fixture(t, 'annotated', 'rc');
  const result = run('publish-ci');
  assert.equal(result.status, 0, result.stderr);
  const commands = (await readFile(join(cwd, 'git-commands.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map(JSON.parse);
  assert.ok(commands.some((args) => args[0] === 'fetch'));
  assert.ok(commands.some((args) => args[0] === 'merge-base' && args[1] === '--is-ancestor'));
});

test('release gate requires the exact version from the event, not only its channel', async (t) => {
  const { cwd, run } = await fixture(t, 'success', 'rc');
  const pkg = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
  pkg.version = '0.2.0-rc';
  await writeFile(join(cwd, 'package.json'), JSON.stringify(pkg));
  assert.equal(run('release-gate', { npm_config_tag: 'rc' }).status, 1);
  pkg.version = '0.1.0-rc';
  await writeFile(join(cwd, 'package.json'), JSON.stringify(pkg));
  assert.equal(run('release-gate', { npm_config_tag: 'rc' }).status, 0);
});
