import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import {
  QwenWorkAdmin,
  AuthenticationError,
  ConflictError,
  NotFoundError,
} from '../dist/esm/admin/index.js';
import { QwenWorkApp } from '../dist/esm/app/index.js';
import { operationCoverage, checkTopLevel } from './integration-coverage.mjs';
import { loadIntegrationEnv } from './integration-env.mjs';
import { managedAgentChecks } from './integration-managed-agents.mjs';
import {
  expandedReads,
  adminFixtures,
  schedulerFixture,
  sessionChecks,
  driveFixture,
} from './integration-scenarios.mjs';

// Full integration suite by default; --smoke explicitly selects the smaller read-only suite.
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
  return value;
};
for (let i = 0; i < args.length; i++) {
  if (['--base-url', '--qid', '--output', '--managed-fixtures'].includes(args[i])) i++;
  else if (
    !['--key-stdin', '--department-crud', '--app-flow', '--smoke', '--managed-only'].includes(
      args[i],
    )
  )
    throw new Error('Unknown integration test argument');
}
const root = resolve(import.meta.dirname, '..');
await loadIntegrationEnv(root);
const baseURL = option('--base-url') ?? process.env.QWENWORK_BASE_URL;
if (!baseURL) throw new Error('An explicit --base-url or QWENWORK_BASE_URL is required');
const target = new URL(baseURL);
if (target.protocol !== 'https:' || target.origin !== baseURL)
  throw new Error('The integration test requires an explicit HTTPS origin');
const qid = (option('--qid') ?? process.env.QWENWORK_TEST_QID)?.trim();
const full = !flag('--smoke');
const managedOnly = flag('--managed-only');
if (managedOnly && ['--smoke', '--department-crud', '--app-flow'].some(flag))
  throw new Error('--managed-only cannot be combined with other suite selectors');
let managedFixtures = {};
if (option('--managed-fixtures')) {
  try {
    managedFixtures = JSON.parse(await readFile(resolve(option('--managed-fixtures')), 'utf8'));
    if (!managedFixtures || typeof managedFixtures !== 'object' || Array.isArray(managedFixtures))
      throw new Error();
  } catch {
    throw new Error('Unable to read or parse --managed-fixtures JSON');
  }
}
if (process.env.CI && !qid) throw new Error('CI integration requires QWENWORK_TEST_QID or --qid');
if (full && !qid)
  throw new Error(
    'Full integration requires QWENWORK_TEST_QID or --qid; use --smoke for Admin-only reads',
  );
if (flag('--app-flow') && !qid) throw new Error('--app-flow requires QWENWORK_TEST_QID or --qid');
let apiKey = process.env.QWENWORK_OPENAPI_API_KEY;
delete process.env.QWENWORK_OPENAPI_API_KEY;
if (flag('--key-stdin')) {
  const input = createInterface({ input: process.stdin, terminal: false });
  apiKey = await new Promise((resolve, reject) => {
    input.once('line', resolve);
    input.once('close', () => reject(new Error('API key input closed')));
  });
  input.close();
}
if (!apiKey) throw new Error('Provide QWENWORK_OPENAPI_API_KEY or --key-stdin');

const runId = `integration-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
const output = resolve(
  option('--output') ?? `${root}/.cache/agent-build/tasks/sdk-integration`,
  runId,
);
await mkdir(output, { recursive: true, mode: 0o700 });
const manifest = JSON.parse(await readFile(`${root}/openapi/manifest.json`, 'utf8'));
const coverage = JSON.parse(await readFile(`${root}/src/generated/coverage.json`, 'utf8'));
const schemas = new Map();
const report = {
  runId,
  startedAt: new Date().toISOString(),
  baseURL,
  sdkCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  sdkWorkingTreeModified: !!execFileSync('git', ['status', '--porcelain'], {
    cwd: root,
    encoding: 'utf8',
  }).trim(),
  runnerSha256: createHash('sha256')
    .update(await readFile(import.meta.filename))
    .update(await readFile(`${root}/scripts/integration-scenarios.mjs`))
    .update(await readFile(`${root}/scripts/integration-coverage.mjs`))
    .update(await readFile(`${root}/scripts/integration-env.mjs`))
    .update(await readFile(`${root}/scripts/integration-managed-agents.mjs`))
    .digest('hex'),
  contractSource: {
    repository: manifest.sourceRepository,
    commit: manifest.sourceCommit,
  },
  deployedVersion: 'unknown',
  node: process.version,
  mode: `${process.env.CI ? 'ci' : 'manual'}; single worker; maxRetries=0`,
  suite: managedOnly ? 'managed' : full ? 'full' : 'smoke',
  cases: [],
  fixtures: [],
  cleanup: { status: 'NOT_NEEDED' },
  objectRequests: [],
};
let diagnostics = [];
const config = {
  baseURL,
  timeout: 20_000,
  maxRetries: 0,
  onRequest: (event) => diagnostics.push(event),
  fetch: async (input, init) => {
    const isObjectRequest = new URL(input).origin !== baseURL;
    if (isObjectRequest) {
      const headers = new Headers(init?.headers);
      assert.ok(
        !headers.has('authorization') && !headers.has('cookie'),
        'Object storage must not receive business credentials',
      );
      assert.equal(init?.credentials, 'omit', 'Object storage request must omit cookies');
      assert.equal(init?.redirect, 'manual', 'Object storage request must not follow redirects');
    }
    const response = await fetch(input, init);
    if (isObjectRequest)
      report.objectRequests.push({
        method: init?.method ?? 'GET',
        status: response.status,
        businessCredentials: false,
      });
    return response;
  },
};
const admin = new QwenWorkAdmin({ ...config, apiKey });
apiKey = undefined;

function safeError(error) {
  // Report only fixed public failure messages from the session service. Arbitrary
  // response text can include user data and must not enter the integration report.
  const message = error?.body?.error?.message ?? error?.body?.message;
  const reason = new Map([
    ['Model access denied', 'model_access_denied'],
    ['Already handling session start request for this user', 'session_start_in_progress'],
    [
      'runtime recovery is not confirmed; this prompt was not dispatched',
      'sandbox_recovery_not_confirmed',
    ],
    ['Sandbox release is not confirmed; retry deletion later', 'sandbox_release_not_confirmed'],
    ['Managed preparation not confirmed', 'managed_preparation_not_confirmed'],
    ['Managed execution identity denied', 'execution_identity_denied'],
    [
      'Managed tool policy or environment is unsupported',
      'managed_tool_policy_or_environment_unsupported',
    ],
    [
      'Managed configuration is unavailable or access was revoked',
      'managed_configuration_unavailable',
    ],
  ]).get(message);
  const causes = [];
  for (let cause = error?.cause; cause && causes.length < 5; cause = cause.cause) {
    causes.push({
      type: cause.constructor?.name,
      code: cause.code,
      status: cause.status,
      requestId: cause.requestId,
    });
  }
  return {
    type: error?.constructor?.name,
    reason,
    status: error?.status,
    code:
      typeof error?.code === 'string' && /^[a-zA-Z0-9_.:-]{1,120}$/.test(error.code)
        ? error.code
        : undefined,
    requestId: error?.requestId,
    assertion: error?.code === 'ERR_ASSERTION' ? error.message.split('\n')[0] : undefined,
    causes,
  };
}
async function persist() {
  await writeFile(`${output}/report.json`, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
}
async function documentFor(source) {
  if (!schemas.has(source))
    schemas.set(source, JSON.parse(await readFile(`${root}/openapi/${source}.json`, 'utf8')));
  return schemas.get(source);
}
async function run(name, execute, options = {}) {
  diagnostics = [];
  const start = Date.now();
  let value;
  const record = {
    name,
    status: options.skip ? 'SKIP' : 'PASS',
    ...(options.skip ? { reason: options.skip } : {}),
  };
  await test(name, options, async () => {
    try {
      value = await execute(record);
    } catch (error) {
      record.status = 'FAIL';
      record.error = safeError(error);
      // Native reporters must not print the original API error's response body or credentials.
      throw new Error('Integration check failed; see the sanitized case record');
    }
  });
  record.durationMs = Date.now() - start;
  record.requests = diagnostics;
  report.cases.push(record);
  await persist();
  console.log(JSON.stringify(record));
  return value;
}
function hold(name, reason) {
  report.cases.push({ name, status: 'NOT_RUN', reason });
}
// Validate the selected response's required top-level fields and primitive types.
// Full schema and all-route coverage remain separate release gates.
async function checkResponse(source, resource, result, record) {
  const operation = coverage.find(
    (entry) => entry.source === source && entry.resource === resource,
  );
  assert.ok(operation, 'Operation must exist in the fixed SDK contract');
  const document = await documentFor(source);
  const response =
    document.paths[operation.path][operation.method.toLowerCase()].responses[
      result.response.status
    ];
  assert.ok(response, 'HTTP success status must be declared in the fixed contract');
  checkTopLevel(document, response.content?.['application/json']?.schema, result.data);
  record.httpStatus = result.response.status;
  record.requestId = result.requestId;
  const items = Array.isArray(result.data)
    ? result.data
    : (result.data?.items ?? result.data?.data);
  if (Array.isArray(items)) record.itemCount = items.length;
  return result.data;
}

const context = {
  qid,
  run,
  read,
  hold,
  checkResponse,
  report,
  persist,
  runId,
  documentFor,
  operations: coverage,
};
async function read(source, resource, request, options) {
  return run(
    `${source}.${resource}`,
    async (record) => {
      // Skipped tests must not even construct an SDK request.
      const pending = typeof request === 'function' ? request() : request;
      return checkResponse(source, resource, await pending.withResponse(), record);
    },
    options,
  );
}

const organization = await read('admin', 'organization.retrieve', admin.organization.retrieve());
if (organization && managedOnly) {
  const issued = await read('admin', 'appUserTokens.create', () =>
    admin.appUserTokens.create({ qid }),
  );
  const app = issued ? new QwenWorkApp({ ...config, accessToken: issued.access_token }) : undefined;
  await managedAgentChecks(context, admin, app, managedFixtures);
} else if (organization) {
  const users = await read('admin', 'users.list', admin.users.list({ page: 1, page_size: 1 }));
  const departments = await read(
    'admin',
    'departments.list',
    admin.departments.list({ page: 1, page_size: 100 }),
  );
  for (const [resource, params] of [
    ['seats.list'],
    ['quotaBalance.retrieve'],
    ['models.system.list'],
    ['models.custom.list', { page: 1, page_size: 2 }],
    ['skills.list', { page: 1, page_size: 2 }],
    ['connectors.list', { page: 1, page_size: 2 }],
    ['expertSuites.list', { page: 1, page_size: 2 }],
  ]) {
    const method = resource.split('.').reduce((object, key) => object[key], admin);
    await read('admin', resource, params ? method(params) : method());
  }
  if (!full)
    await read('admin', 'managedAgents.list', () => admin.managedAgents.list({ limit: 2 }));
  if (users)
    await run('admin.users.iterate', async (record) => {
      const items = [];
      for await (const user of admin.users.iterate({ page_size: 1 })) {
        assert.ok(typeof user.qid === 'string', 'Every yielded user must have a QID');
        items.push(user.qid);
        if (items.length === Math.min(2, users.total)) break;
      }
      assert.equal(
        items.length,
        Math.min(2, users.total),
        'Iterator must consume the expected number of users',
      );
      assert.equal(new Set(items).size, items.length, 'Iterator must not repeat users');
      record.itemCount = items.length;
    });
  await read('admin', 'users.list', admin.users.list({ keyword: runId, page: 1, page_size: 1 }));
  await run('invalid-key-is-401', async () => {
    const invalid = new QwenWorkAdmin({
      ...config,
      apiKey: `qwk_${'0'.repeat(20)}.${'0'.repeat(40)}`,
    });
    await assert.rejects(
      invalid.organization.retrieve(),
      (error) => error instanceof AuthenticationError && error.status === 401,
    );
    assert.equal(diagnostics.length, 1, 'Authentication failure must not retry');
  });

  if (full) await expandedReads({ ...context, departments }, admin, 'admin');

  if (full || flag('--department-crud')) {
    const parent = departments?.items?.find((entry) => entry.parent_id === null);
    if (!parent)
      await run('department-root-required', async () => {
        assert.fail('An accessible root department is required');
      });
    else {
      const fixture = {
        name: `sdk-test-${randomUUID()}`,
        parent_id: parent.department_id,
        external_id: runId,
      };
      const key = randomUUID();
      let id;
      report.cleanup = { status: 'PENDING', fixtureName: fixture.name, externalId: runId };
      await persist();
      try {
        const created = await run('department-create', async (record) => {
          const result = await admin.departments
            .create(fixture, { idempotencyKey: key })
            .withResponse();
          id = result.data.department_id;
          report.cleanup.departmentId = id;
          await persist();
          assert.equal(result.data.name, fixture.name, 'Created department name must match');
          return checkResponse('admin', 'departments.create', result, record);
        });
        if (created) {
          await run('department-idempotent-replay', async () => {
            const replay = await admin.departments.create(fixture, { idempotencyKey: key });
            assert.equal(
              replay.department_id,
              id,
              'Same key and payload must return the same resource',
            );
          });
          await run('department-idempotency-conflict', async () => {
            await assert.rejects(
              admin.departments.create(
                { ...fixture, name: `${fixture.name}-conflict` },
                { idempotencyKey: key },
              ),
              (error) => error instanceof ConflictError && error.status === 409,
            );
            assert.equal(diagnostics.length, 1, 'Business conflict must not retry');
          });
          await run('department-update-readback', async () => {
            const name = `${fixture.name}-updated`;
            await admin.departments.update(id, { name }, { idempotencyKey: randomUUID() });
            const page = await admin.departments.list({ keyword: name, page_size: 10 });
            assert.ok(
              page.items?.some((entry) => entry.department_id === id && entry.name === name),
              'Updated fixture must be readable',
            );
          });
        }
      } finally {
        await run('department-delete-readback', async () => {
          // Recover a create whose response was lost; delete only this run's exact fixture.
          const page = await admin.departments.list({ keyword: fixture.name, page_size: 100 });
          const owned = (page.items ?? []).filter(
            (entry) =>
              entry.external_id === runId &&
              entry.parent_id === fixture.parent_id &&
              [fixture.name, `${fixture.name}-updated`, `${fixture.name}-conflict`].includes(
                entry.name,
              ),
          );
          if (id)
            assert.ok(
              owned.some((entry) => entry.department_id === id),
              'Known fixture must be identified before deletion',
            );
          for (const entry of owned)
            await admin.departments.delete(entry.department_id, { idempotencyKey: randomUUID() });
          const after = await admin.departments.list({ keyword: fixture.name, page_size: 100 });
          assert.ok(
            !(after.items ?? []).some((entry) => entry.external_id === runId),
            'All owned test departments must be removed',
          );
          report.cleanup.status = 'PASS';
          report.cleanup.deleted = owned.length;
        });
      }
    }
  } else
    hold(
      'department-crud',
      'Enable explicitly with --department-crud to create and clean one isolated fixture',
    );

  if (full) await adminFixtures(context, admin);

  let managedApp;
  if (qid) {
    const issued = await read('admin', 'appUserTokens.create', admin.appUserTokens.create({ qid }));
    if (issued) {
      const app = new QwenWorkApp({ ...config, accessToken: issued.access_token });
      managedApp = app;
      await read('sessions', 'native.sessions.list', app.native.sessions.list({ limit: 2 }));
      if (!full)
        await read('assets', 'aiAssets.agents.list', () => app.aiAssets.agents.list({ limit: 2 }));
      await read('drive', 'drive.quota.retrieve', app.drive.quota.retrieve());
      if (full) {
        await expandedReads(context, app, 'app');
        await schedulerFixture(context, app);
        await driveFixture(context, app);
      }
      if (full || flag('--app-flow')) await appFlow(app);
      else
        hold(
          'app-file-session-flow',
          'Enable --app-flow for an isolated file and one short session, with cleanup',
        );
    }
  } else
    hold(
      'app-user-flow',
      'Provide QWENWORK_TEST_QID or --qid for an explicitly selected authorized test user',
    );
  if (full) await managedAgentChecks(context, admin, managedApp, managedFixtures);
} else
  hold(
    'remaining-smoke-cases',
    'Authenticated organization read failed; no fixture writes attempted',
  );

report.finishedAt = new Date().toISOString();
report.operationCoverage = operationCoverage(coverage, report.cases);
report.operationSummary = Object.fromEntries(
  ['PASS', 'FAIL', 'NEGATIVE_ONLY', 'SKIP', 'NOT_RUN'].map((status) => [
    status,
    report.operationCoverage.filter((entry) => entry.status === status).length,
  ]),
);
report.summary = Object.fromEntries(
  ['PASS', 'FAIL', 'SKIP', 'NOT_RUN'].map((status) => [
    status,
    report.cases.filter((entry) => entry.status === status).length,
  ]),
);
await persist();
console.log(
  JSON.stringify({
    report: `${output}/report.json`,
    ...report.summary,
    cleanup: report.cleanup.status,
    operations: report.operationSummary,
  }),
);
if (
  report.summary.FAIL ||
  report.cleanup.status === 'PENDING' ||
  report.appCleanup?.status === 'PENDING' ||
  report.fixtures.some((fixture) => fixture.status === 'PENDING')
)
  process.exitCode = 1;

async function appFlow(app) {
  const path = `/sdk-integration-${randomUUID()}.txt`;
  const marker = `SDK_OK_${randomUUID().replaceAll('-', '')}`;
  const content = `${marker}\n`;
  const file = new Blob([content], { type: 'text/plain' });
  // Renames share a stricter 50-character limit; reserve room for the test suffix.
  const name = `sdk-${randomUUID()}`;
  const uploadKey = randomUUID();
  let uploaded;
  let uploadSessionId;
  let sessionId;
  let turnId;
  let resumeId;
  report.appCleanup = {
    status: 'PENDING',
    path,
    sessionName: name,
    uploadIdempotencyKey: uploadKey,
  };
  await persist();
  try {
    uploaded = await run('app-upload-single-file', async (record) => {
      let result;
      try {
        result = await app.drive.uploadFile(
          { file, path },
          { idempotencyKey: uploadKey, timeout: 60_000 },
        );
      } catch (error) {
        uploadSessionId = error.uploadSessionId;
        report.appCleanup.uploadSessionId = uploadSessionId;
        throw error;
      }
      report.appCleanup.fileId = result.file_id;
      await persist();
      assert.ok(
        typeof result.file_id === 'string' && result.file_id,
        'Upload must return a file ID',
      );
      assert.equal(result.size, file.size, 'Uploaded size must equal the input byte count');
      record.bytes = result.size;
      return result;
    });
    if (uploaded) {
      await read('drive', 'drive.files.head', app.drive.files.head({ file_id: uploaded.file_id }));
      await run('app-file-readback-bytes', async (record) => {
        const response = await app.drive.files
          .retrieve({ file_id: uploaded.file_id })
          .withResponse();
        const stored = await checkResponse('drive', 'drive.files.retrieve', response, record);
        assert.equal(stored.file_id, uploaded.file_id, 'File identity must be stable');
        assert.equal(stored.size, file.size, 'File metadata must preserve byte size');
        assert.ok(
          stored.presigned_url,
          'File retrieval must provide a download URL for byte validation',
        );
        assert.equal(
          new URL(stored.presigned_url).protocol,
          'https:',
          'Object download must use HTTPS',
        );
        const bytesResponse = await config.fetch(stored.presigned_url, {
          method: 'GET',
          credentials: 'omit',
          redirect: 'manual',
          signal: AbortSignal.timeout(20_000),
        });
        assert.equal(bytesResponse.status, 200, 'Object download must succeed');
        assert.ok(
          (await bytesResponse.text()) === content,
          'Downloaded bytes must equal the original file',
        );
        record.bytes = file.size;
      });
    } else
      hold(
        'app-file-readback-bytes',
        'Upload did not complete; a text-only session is tested independently',
      );
    const created = await run('app-create-session', async (record) => {
      const result = await app.native.sessions
        .create({
          name,
          ttl_seconds: 180,
          initial_prompt: uploaded
            ? {
                text: '这是 SDK 联调测试。读取附带文本文件，只回复其中以 SDK_OK_ 开头的完整字符串，不进行其他操作。',
                files: [{ path: uploaded.path }],
              }
            : { text: `这是 SDK 联调测试，不调用工具，仅回复字符串 ${marker}` },
        })
        .withResponse();
      sessionId = result.data.session_id;
      turnId = result.data.first_turn_id;
      report.appCleanup.sessionId = sessionId;
      await persist();
      assert.ok(sessionId && turnId, 'Created session must include session and first-turn IDs');
      return checkResponse('sessions', 'native.sessions.create', result, record);
    });
    if (created) {
      await run('app-session-sse-roundtrip', async (record) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 120_000);
        let stream;
        let lastBoundary;
        let completed = false;
        let frames = 0;
        const events = new Set();
        try {
          stream = await app.native.sessions.events.stream(
            sessionId,
            { cursor: 0, include_status: true },
            { signal: controller.signal, idleTimeout: 60_000 },
          );
          for await (const frame of stream) {
            frames++;
            events.add(frame.event);
            if (frame.id !== undefined) {
              assert.equal(typeof frame.id, 'string', 'SSE resume IDs must remain strings');
              lastBoundary = frame.id;
            }
            if (frame.event === 'session_event' && frame.data?.sub_type === 'prompt_response') {
              record.completionMatchesInitialTurn = frame.data.turn_id === turnId;
              completed = true;
              break;
            }
            if (frame.event === 'session_status' && frame.data?.status === 'terminated') break;
          }
          assert.ok(completed, 'The initial prompt must finish through the SSE stream');
          record.frameCount = frames;
          record.eventTypes = [...events];
          record.hasResumeBoundary = lastBoundary !== undefined;
          resumeId = lastBoundary;
        } finally {
          clearTimeout(timer);
          await stream?.close();
        }
      });
      await run('app-turn-readback', async (record) => {
        // Keep terminal/result assertions while allowing the turn view to settle.
        const until = Date.now() + 15_000;
        let result;
        do {
          result = await app.native.sessions.turns.retrieve(sessionId, turnId).withResponse();
          record.statusValue = result.data.status;
          record.ended = !!result.data.ended_at;
          record.hasFinalMessage = !!result.data.final_message;
          if (result.data.ended_at && result.data.final_message) break;
          if (Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 500));
        } while (Date.now() < until);
        const turn = await checkResponse(
          'sessions',
          'native.sessions.turns.retrieve',
          result,
          record,
        );
        assert.ok(!turn.error, 'The turn must not contain an execution error');
        assert.ok(turn.ended_at, 'The initial turn must have ended');
        assert.ok(turn.final_message?.includes(marker), 'The result must contain the test marker');
        record.statusValue = turn.status;
      });
      if (resumeId !== undefined)
        await run('app-sse-explicit-resume', async (record) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 20_000);
          let stream;
          try {
            stream = await app.native.sessions.events.stream(
              sessionId,
              { include_status: true },
              { lastEventId: resumeId, signal: controller.signal },
            );
            let received = false;
            for await (const frame of stream) {
              if (frame.event === 'session_event' && frame.id !== undefined)
                assert.ok(
                  BigInt(frame.id) > BigInt(resumeId),
                  'Resume must not redeliver the acknowledged boundary',
                );
              record.firstEvent = frame.event;
              received = true;
              break;
            }
            assert.ok(received, 'Resumed subscription must produce a frame');
          } finally {
            clearTimeout(timer);
            await stream?.close();
          }
        });
      await read(
        'sessions',
        'native.sessions.turns.list',
        app.native.sessions.turns.list(sessionId, { limit: 2 }),
      );
      if (full) await sessionChecks(context, app, sessionId, name);
    }
  } finally {
    await run('app-cleanup-session-and-file', async () => {
      const failures = [];
      // The name was journaled before create, so a lost response can be recovered.
      try {
        const sessions = await app.native.sessions.list({ name, limit: 100 });
        const owned = sessions.items.filter((entry) =>
          [name, `${name}-renamed`].includes(entry.name),
        );
        for (const entry of owned) await app.native.sessions.delete(entry.session_id);
        const remaining = await app.native.sessions.list({ name, limit: 100 });
        assert.ok(
          !remaining.items.some((entry) => [name, `${name}-renamed`].includes(entry.name)),
          'Test sessions must be removed',
        );
        report.appCleanup.sessionsDeleted = owned.length;
      } catch (error) {
        failures.push(error);
      }
      try {
        if (uploadSessionId) await app.drive.directUploads.delete(uploadSessionId);
        const query = uploaded ? { file_id: uploaded.file_id } : { path };
        try {
          await app.drive.files.delete(query);
        } catch (error) {
          if (!(error instanceof NotFoundError)) throw error;
        }
        await assert.rejects(
          app.drive.files.head(query),
          (error) => error instanceof NotFoundError && error.status === 404,
        );
        report.appCleanup.fileRemoved = true;
      } catch (error) {
        failures.push(error);
      }
      if (failures.length) throw failures[0];
      report.appCleanup.status = 'PASS';
    });
  }
}
