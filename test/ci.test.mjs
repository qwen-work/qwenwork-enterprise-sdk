import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

test('the merge gate rejects failed, skipped, cancelled and absent checks', () => {
  const results = {
    checks: { result: 'success' },
    browser: { result: 'success' },
    integration: { result: 'success' },
  };
  const run = (needs) =>
    spawnSync(process.execPath, ['scripts/ci.mjs', 'required'], {
      env: { SDK_CI_RESULTS: JSON.stringify(needs) },
      encoding: 'utf8',
    });
  assert.equal(run(results).status, 0);
  assert.equal(run({}).status, 1);
  for (const name of Object.keys(results))
    for (const result of ['failure', 'skipped', 'cancelled', undefined])
      assert.equal(run({ ...results, [name]: { result } }).status, 1);
});

async function fixture(t) {
  const base = resolve('.cache/agent-build/tasks/sdk/ci-tests');
  await mkdir(base, { recursive: true });
  const cwd = await mkdtemp(join(base, 'ci-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(join(cwd, 'scripts'));
  await mkdir(join(cwd, 'bin'));
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ private: true, type: 'commonjs' }));
  await cp('scripts/ci.mjs', join(cwd, 'scripts/ci.mjs'));
  await writeFile(
    join(cwd, 'bin/npm'),
    `#!${process.execPath}
const fs = require('node:fs');
require('node:assert/strict').equal(process.env.CI, 'true');
const args = process.argv.slice(2);
fs.appendFileSync('commands.jsonl', JSON.stringify(args) + '\\n');
if (args.includes(process.env.FAIL_SCRIPT)) process.exit(1);
`,
    { mode: 0o755 },
  );
  const run = (mode, env = {}) =>
    spawnSync(process.execPath, ['scripts/ci.mjs', mode], {
      cwd,
      env: { PATH: `${join(cwd, 'bin')}:${process.env.PATH}`, ...env },
      encoding: 'utf8',
    });
  const commands = async () =>
    (await readFile(join(cwd, 'commands.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  return { cwd, run, commands };
}

test('CI installs locked dependencies and stops immediately on a failed test', async (t) => {
  const { run, commands } = await fixture(t);
  const result = run('check', { FAIL_SCRIPT: 'typecheck:current' });
  assert.equal(result.status, 1);
  assert.deepEqual(await commands(), [
    ['ci', '--no-audit', '--no-fund'],
    ['run', 'check'],
    ['run', 'typecheck:current'],
  ]);
});

test('the offline CI suite includes package consumers and both TypeScript compilers', async (t) => {
  const { run, commands } = await fixture(t);
  const result = run('check');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    (await commands()).filter((args) => args[0] === 'run').map((args) => args[1]),
    ['check', 'typecheck:current', 'test:package'],
  );
});

test('preinstalled browsers still run the full browser suite and propagate failures', async (t) => {
  const { cwd, run, commands } = await fixture(t);
  await mkdir(join(cwd, 'node_modules/playwright'), { recursive: true });
  await writeFile(join(cwd, 'node_modules/playwright/package.json'), '{"version":"1.65.1"}');
  const result = run('browser', {
    SDK_CI_BROWSER_IMAGE_VERSION: '1.65.1',
    FAIL_SCRIPT: 'test:browser',
  });
  assert.equal(result.status, 1);
  assert.deepEqual(await commands(), [
    ['ci', '--no-audit', '--no-fund'],
    ['run', 'build'],
    ['run', 'test:package'],
    ['run', 'test:browser'],
  ]);
});

test('CI rejects a browser image that differs from the installed Playwright version', async (t) => {
  const { cwd, run, commands } = await fixture(t);
  await mkdir(join(cwd, 'node_modules/playwright'), { recursive: true });
  await writeFile(join(cwd, 'node_modules/playwright/package.json'), '{"version":"1.65.1"}');
  const result = run('browser', { SDK_CI_BROWSER_IMAGE_VERSION: '1.64.1' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /image 1\.64\.1 does not match installed package 1\.65\.1/);
  assert.deepEqual(await commands(), [['ci', '--no-audit', '--no-fund']]);
});

test('CI integration cannot silently skip missing secrets or load .env.local', async (t) => {
  const { cwd, run } = await fixture(t);
  await writeFile(
    join(cwd, '.env.local'),
    'QWENWORK_OPENAPI_API_KEY=local-key\nQWENWORK_TEST_QID=local-qid\nQWENWORK_BASE_URL=https://local.test\n',
  );
  const configured = {
    QWENWORK_BASE_URL: 'https://mock.test',
    QWENWORK_TEST_QID: 'fixture-qid',
    QWENWORK_OPENAPI_API_KEY: 'fixture-key',
  };
  for (const name of Object.keys(configured)) {
    const result = run('integration', { ...configured, [name]: '' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(name));
    await assert.rejects(readFile(join(cwd, 'commands.jsonl')));
  }
});

test('configured integration builds then runs the full real suite', async (t) => {
  const { run, commands } = await fixture(t);
  const result = run('integration', {
    QWENWORK_BASE_URL: 'https://mock.test',
    QWENWORK_TEST_QID: 'fixture-qid',
    QWENWORK_OPENAPI_API_KEY: 'fixture-key',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await commands(), [
    ['ci', '--no-audit', '--no-fund'],
    ['run', 'build'],
    ['run', 'test:integration'],
  ]);
});
