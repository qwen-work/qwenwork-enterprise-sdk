import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

async function execute(t, overrides = {}, args = [], suite = 'smoke', localEnv) {
  const base = resolve('.cache/agent-build/tasks/sdk/integration-runner-tests');
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, 'run-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'tmp'));
  // Run a copied entrypoint so local-mode tests never read the developer's .env.local.
  await mkdir(join(dir, 'scripts'));
  for (const name of [
    'test-integration.mjs',
    'integration-scenarios.mjs',
    'integration-coverage.mjs',
    'integration-env.mjs',
    'integration-managed-agents.mjs',
  ])
    await cp(join('scripts', name), join(dir, 'scripts', name));
  for (const name of ['dist', 'openapi', 'src'])
    await symlink(resolve(name), join(dir, name), 'dir');
  if (localEnv !== undefined) await writeFile(join(dir, '.env.local'), localEnv, { mode: 0o600 });
  const preload = join(dir, 'mock-fetch.mjs');
  // Run the actual integration entrypoint, but replace every fetch before it starts.
  // Only synthetic fixtures are used; this process cannot send API requests.
  await writeFile(
    preload,
    `
    import assert from 'node:assert/strict';
    import { readFile, appendFile } from 'node:fs/promises';
    import { join } from 'node:path';
    const coverage = JSON.parse(await readFile('src/generated/coverage.json', 'utf8'));
    const documents = new Map();
    function sample(schema, document, depth = 0) {
      if (!schema || depth > 8) return null;
      if (schema.$ref) return sample(document.components.schemas[schema.$ref.split('/').at(-1)], document, depth + 1);
      const type = Array.isArray(schema.type) ? schema.type.find(value => value !== 'null') : schema.type;
      if (type === 'object') return Object.fromEntries((schema.required ?? []).map(key => [key, sample(schema.properties[key], document, depth + 1)]));
      if (type === 'array') return [];
      if (type === 'integer' || type === 'number') return 0;
      if (type === 'boolean') return false;
      return schema.enum?.[0] ?? 'fixture';
    }
    globalThis.fetch = async (input, init) => {
      const url = new URL(input);
      assert.equal(url.origin, 'https://integration.example.test');
      const request = { method: init.method, path: url.pathname };
      if (url.pathname.endsWith('/app-user-tokens')) request.qid = JSON.parse(init.body).qid;
      await appendFile(join(process.env.INTEGRATION_TEST_DIR, 'requests.jsonl'), JSON.stringify(request) + '\\n');
      if (new Headers(init.headers).get('authorization')?.endsWith('0'.repeat(40)))
        return Response.json({ code: 'UNAUTHENTICATED', message: 'Invalid fixture key' }, { status: 401 });
      if (request.method + ' ' + request.path === process.env.INTEGRATION_TEST_FAIL_ROUTE)
        return Response.json({ code: 'NOT_FOUND', message: 'sensitive-response-marker' }, { status: 404 });
      assert.ok(init.method === 'GET' || url.pathname.endsWith('/app-user-tokens'), 'Unexpected fixture write');
      const entry = coverage.find(row => row.path === url.pathname && row.method === init.method);
      assert.ok(entry, 'Request must match the checked-in contract');
      if (!documents.has(entry.source)) documents.set(entry.source, JSON.parse(await readFile('openapi/' + entry.source + '.json', 'utf8')));
      const document = documents.get(entry.source);
      const schema = document.paths[entry.path][entry.method.toLowerCase()].responses['200'].content['application/json'].schema;
      let body = sample(schema, document);
      if (entry.resource === 'users.list') {
        const empty = url.searchParams.has('keyword');
        body = { items: empty ? [] : [{ qid: 'fixture-user-' + (url.searchParams.get('page') ?? '1') }], total: empty ? 0 : 2, page: Number(url.searchParams.get('page') ?? 1), page_size: 1 };
      }
      if (entry.resource === 'departments.list')
        body.items = url.searchParams.has('keyword') ? [] : [{ department_id: 'fixture-root', parent_id: null }];
      if (entry.resource === 'appUserTokens.create')
        body = { token_type: 'Bearer', access_token: 'integration-test-user-token', expires_in: 60 };
      return Response.json(body);
    };
  `,
  );
  const env = {
    PATH: process.env.PATH,
    TMPDIR: join(dir, 'tmp'),
    CI: 'true',
    QWENWORK_BASE_URL: 'https://integration.example.test',
    QWENWORK_OPENAPI_API_KEY: 'integration-test-api-key',
    QWENWORK_TEST_QID: 'environment-qid',
    INTEGRATION_TEST_DIR: dir,
    ...overrides,
  };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  const result = spawnSync(
    process.execPath,
    [
      '--test-reporter=tap',
      '--import',
      preload,
      join(dir, 'scripts/test-integration.mjs'),
      ...(suite === 'smoke' ? ['--smoke'] : []),
      '--output',
      join(dir, 'reports'),
      ...args,
    ],
    { cwd: resolve('.'), env, encoding: 'utf8', timeout: 20_000, maxBuffer: 2 * 1024 * 1024 },
  );
  assert.equal(result.error, undefined);
  const runs = await readdir(join(dir, 'reports')).catch(() => []);
  const report = runs.length
    ? JSON.parse(await readFile(join(dir, 'reports', runs[0], 'report.json'), 'utf8'))
    : undefined;
  const trace = await readFile(join(dir, 'requests.jsonl'), 'utf8').catch(() => '');
  const requests = trace.trim() ? trace.trim().split('\n').map(JSON.parse) : [];
  return { ...result, report, requests };
}

test('explicit smoke uses the environment QID and probes managed catalogs without hardcoded skips', async (t) => {
  const result = await execute(t);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.report.summary, { PASS: 18, FAIL: 0, SKIP: 0, NOT_RUN: 2 });
  const skipped = result.report.cases.filter((row) => row.status === 'SKIP');
  assert.deepEqual(
    skipped.map((row) => row.name),
    [],
  );
  assert.match(result.stdout, /# skipped 0/);
  assert.equal(
    result.requests.some((row) =>
      /managed-agents|managed-environments|ai-assets\/(agents|environments)/.test(row.path),
    ),
    true,
  );
  assert.deepEqual(
    result.requests.filter((row) => row.method === 'POST'),
    [{ method: 'POST', path: '/api/openapi/v1/app-user-tokens', qid: 'environment-qid' }],
  );
  for (const value of [
    'integration-test-api-key',
    'integration-test-user-token',
    'environment-qid',
  ])
    assert.ok(!`${result.stdout}${result.stderr}${JSON.stringify(result.report)}`.includes(value));
});

test('full integration is the default and requires QID before any request locally too', async (t) => {
  const result = await execute(t, { CI: undefined, QWENWORK_TEST_QID: undefined }, [], 'full');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Full integration requires QWENWORK_TEST_QID/);
  assert.deepEqual(result.requests, []);
});

test('full suite attempts additional reads and owned writes by default, and retains failures', async (t) => {
  const result = await execute(
    t,
    { INTEGRATION_TEST_FAIL_ROUTE: 'POST /api/openapi/v1/app-user-tokens' },
    [],
    'full',
  );
  assert.equal(result.status, 1);
  assert.equal(result.report.suite, 'full');
  for (const path of [
    '/api/openapi/v1/admin-roles',
    '/api/openapi/v1/client-app-versions',
    '/api/openapi/v1/user-groups',
  ])
    assert.ok(result.requests.some((row) => row.method === 'GET' && row.path === path));
  for (const path of [
    '/api/openapi/v1/departments',
    '/api/openapi/v1/user-groups',
    '/api/openapi/v1/skill-categories',
  ])
    assert.ok(result.requests.some((row) => row.method === 'POST' && row.path === path));
  assert.ok(result.report.summary.FAIL > 0);
  assert.ok(
    result.report.fixtures.every(
      (row) => (row.status === 'PASS' && row.deleted === 0) || row.status === 'NOT_NEEDED',
    ),
  );
  assert.equal(result.report.operationCoverage.length, 341);
  assert.equal(
    Object.values(result.report.operationSummary).reduce((sum, value) => sum + value, 0),
    341,
  );
});

test('explicit --qid overrides the environment without choosing another user', async (t) => {
  const result = await execute(t, {}, ['--qid', 'argument-qid']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.requests.find((row) => row.method === 'POST').qid, 'argument-qid');
});

test('local entrypoint loads .env.local and does not expose its key or QID', async (t) => {
  const result = await execute(
    t,
    {
      CI: undefined,
      QWENWORK_BASE_URL: undefined,
      QWENWORK_OPENAPI_API_KEY: undefined,
      QWENWORK_TEST_QID: undefined,
    },
    [],
    'smoke',
    'QWENWORK_BASE_URL=https://integration.example.test\nQWENWORK_OPENAPI_API_KEY="local-fixture-key"\nQWENWORK_TEST_QID="local-fixture-qid"\n',
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.requests.find((row) => row.method === 'POST').qid, 'local-fixture-qid');
  assert.equal(result.report.mode.startsWith('manual;'), true);
  for (const secret of ['local-fixture-key', 'local-fixture-qid'])
    assert.ok(!`${result.stdout}${result.stderr}${JSON.stringify(result.report)}`.includes(secret));
});

test('CI cannot fill missing credentials from an existing .env.local', async (t) => {
  const result = await execute(
    t,
    { QWENWORK_OPENAPI_API_KEY: undefined },
    [],
    'smoke',
    'QWENWORK_OPENAPI_API_KEY=local-fixture-key\n',
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Provide QWENWORK_OPENAPI_API_KEY/);
  assert.deepEqual(result.requests, []);
});

test('local file cannot override exported settings or explicit CLI arguments', async (t) => {
  const local =
    'QWENWORK_BASE_URL=https://unused.example.test\nQWENWORK_OPENAPI_API_KEY=unused-local-key\nQWENWORK_TEST_QID=unused-local-qid\n';
  const envResult = await execute(t, { CI: undefined }, [], 'smoke', local);
  assert.equal(envResult.status, 0, envResult.stdout + envResult.stderr);
  assert.equal(envResult.requests.find((row) => row.method === 'POST').qid, 'environment-qid');
  const cliResult = await execute(
    t,
    { CI: undefined },
    ['--qid', 'argument-qid', '--base-url', 'https://integration.example.test'],
    'smoke',
    local,
  );
  assert.equal(cliResult.status, 0, cliResult.stdout + cliResult.stderr);
  assert.equal(cliResult.requests.find((row) => row.method === 'POST').qid, 'argument-qid');
});

test('CI requires a configured QID before making requests', async (t) => {
  for (const qid of [undefined, '', '   ']) {
    const result = await execute(t, { QWENWORK_TEST_QID: qid });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /CI integration requires QWENWORK_TEST_QID or --qid/);
    assert.deepEqual(result.requests, []);
    assert.equal(result.report, undefined);
  }
});

test('local runs without a QID retain an explicit NOT_RUN App flow', async (t) => {
  const result = await execute(t, { CI: undefined, QWENWORK_TEST_QID: undefined });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.report.summary, { PASS: 14, FAIL: 0, SKIP: 0, NOT_RUN: 2 });
  assert.equal(result.report.cases.find((row) => row.name === 'app-user-flow').status, 'NOT_RUN');
  assert.ok(result.requests.every((row) => row.method === 'GET'));
});

test('other 404s remain native test failures and do not expose error bodies', async (t) => {
  const result = await execute(t, { INTEGRATION_TEST_FAIL_ROUTE: 'GET /api/openapi/v1/seats' });
  assert.equal(result.status, 1);
  const failed = result.report.cases.filter((row) => row.status === 'FAIL');
  assert.deepEqual(
    failed.map((row) => row.name),
    ['admin.seats.list'],
  );
  assert.equal(failed[0].error.status, 404);
  assert.equal(result.report.summary.SKIP, 0);
  assert.match(result.stdout, /not ok \d+ - admin.seats.list/);
  assert.ok(!`${result.stdout}${result.stderr}`.includes('sensitive-response-marker'));
});

test('--app-flow accepts the environment QID and token failures still block it', async (t) => {
  const result = await execute(
    t,
    { INTEGRATION_TEST_FAIL_ROUTE: 'POST /api/openapi/v1/app-user-tokens' },
    ['--app-flow'],
  );
  assert.equal(result.status, 1);
  assert.equal(
    result.report.cases.find((row) => row.name === 'admin.appUserTokens.create').status,
    'FAIL',
  );
  assert.equal(result.requests.find((row) => row.method === 'POST').qid, 'environment-qid');
  assert.equal(
    result.requests.some((row) => row.path.startsWith('/api/openapi/app/')),
    false,
  );
});

test('native test failures still allow fixture cleanup to run', async (t) => {
  const result = await execute(
    t,
    { INTEGRATION_TEST_FAIL_ROUTE: 'POST /api/openapi/v1/departments' },
    ['--department-crud'],
  );
  assert.equal(result.status, 1);
  assert.equal(result.report.cases.find((row) => row.name === 'department-create').status, 'FAIL');
  assert.equal(
    result.report.cases.find((row) => row.name === 'department-delete-readback').status,
    'PASS',
  );
  assert.equal(result.report.cleanup.status, 'PASS');
  assert.equal(result.report.cleanup.deleted, 0);
});

test('managed-only executes the real runner selection and reports deployment failure without unrelated writes', async (t) => {
  const result = await execute(
    t,
    { INTEGRATION_TEST_FAIL_ROUTE: 'GET /api/openapi/v1/managed-agents/options' },
    ['--managed-only'],
    'managed',
  );
  assert.equal(result.status, 1);
  assert.equal(result.report.suite, 'managed');
  assert.equal(
    result.report.cases.find((c) => c.name === 'admin.managedAgents.options.list').status,
    'FAIL',
  );
  assert.equal(
    result.report.cases.find((c) => c.name === 'admin.managedAgents.create').status,
    'SKIP',
  );
  assert.ok(result.requests.some((r) => r.path.endsWith('/managed-agent/v1/sessions')));
  assert.ok(
    result.requests.every((r) => r.method === 'GET' || r.path.endsWith('/app-user-tokens')),
  );
  assert.ok(
    !`${result.stdout}${result.stderr}${JSON.stringify(result.report)}`.includes(
      'sensitive-response-marker',
    ),
  );
});

test('managed catalog 404 is a test failure rather than a deployment skip', async (t) => {
  const result = await execute(t, {
    INTEGRATION_TEST_FAIL_ROUTE: 'GET /api/openapi/v1/managed-agents',
  });
  assert.equal(result.status, 1);
  assert.equal(
    result.report.cases.find((c) => c.name === 'admin.managedAgents.list').status,
    'FAIL',
  );
  assert.equal(result.report.summary.SKIP, 0);
});
