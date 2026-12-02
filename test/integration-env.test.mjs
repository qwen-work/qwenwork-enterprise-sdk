import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { loadIntegrationEnv } from '../scripts/integration-env.mjs';

async function directory(t) {
  const base = resolve('.cache/agent-build/tasks/sdk/integration-env-tests');
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, 'env-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('local configuration accepts quotes/comments, preserves explicit empty values and ignores unrelated variables', async (t) => {
  const root = await directory(t);
  await writeFile(
    join(root, '.env.local'),
    '# fixture only\nQWENWORK_OPENAPI_API_KEY="value # literal"\nQWENWORK_TEST_QID=file-qid\nQWENWORK_BASE_URL=https://file.example.test # comment\nCI=true\nNPM_TOKEN=do-not-import\nNODE_OPTIONS=do-not-import\n',
  );
  const environment = { QWENWORK_TEST_QID: '' };
  await loadIntegrationEnv(root, environment);
  assert.deepEqual(environment, {
    QWENWORK_OPENAPI_API_KEY: 'value # literal',
    QWENWORK_TEST_QID: '',
    QWENWORK_BASE_URL: 'https://file.example.test',
  });
  const exported = {
    QWENWORK_OPENAPI_API_KEY: 'exported-key',
    QWENWORK_TEST_QID: 'exported-qid',
    QWENWORK_BASE_URL: 'https://exported.example.test',
  };
  await loadIntegrationEnv(root, exported);
  assert.deepEqual(exported, {
    QWENWORK_OPENAPI_API_KEY: 'exported-key',
    QWENWORK_TEST_QID: 'exported-qid',
    QWENWORK_BASE_URL: 'https://exported.example.test',
  });
});

test('CI and GITLAB_CI skip file access entirely', async (t) => {
  const root = await directory(t);
  await mkdir(join(root, '.env.local'));
  for (const variable of ['CI', 'GITLAB_CI']) {
    const environment = { [variable]: 'true' };
    await loadIntegrationEnv(root, environment);
    assert.deepEqual(environment, { [variable]: 'true' });
  }
});

test('missing local file leaves environment-only usage intact, other read errors fail', async (t) => {
  const root = await directory(t);
  const environment = { QWENWORK_OPENAPI_API_KEY: 'exported-key' };
  await loadIntegrationEnv(root, environment);
  assert.deepEqual(environment, { QWENWORK_OPENAPI_API_KEY: 'exported-key' });
  await mkdir(join(root, '.env.local'));
  await assert.rejects(loadIntegrationEnv(root, environment), /Unable to read or parse .env.local/);
});
