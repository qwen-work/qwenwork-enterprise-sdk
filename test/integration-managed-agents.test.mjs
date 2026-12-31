import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { managedAgentChecks, isManagedOperation } from '../scripts/integration-managed-agents.mjs';
import { operationCoverage } from '../scripts/integration-coverage.mjs';

const operations = JSON.parse(
  await readFile(new URL('../src/generated/coverage.json', import.meta.url)),
);
const failure = (status, code) =>
  Object.assign(new Error('synthetic API failure'), { status, code });

// Stateful synthetic SDK surface: models commits before lost acknowledgements,
// fixed versions, metadata patches and cleanup. No .env loader or network client.
function harness(fault = {}) {
  const report = { cases: [], fixtures: [] };
  let requests = [];
  const calls = [];
  const agents = new Map([
    ['unrelated-agent', { id: 'unrelated-agent', name: 'existing', metadata: {} }],
  ]);
  const policies = new Map([
    ['unrelated-policy', { id: 'unrelated-policy', name: 'existing', description: 'existing' }],
  ]);
  const sessions = new Map();
  const native = new Map();
  const events = new Map();
  const versions = [];
  const releases = [];
  const auth = {
    state_available: true,
    can_authorize: true,
    user_enabled: false,
    connected: false,
    auth_type: 'key',
    auth_revision: 'r1',
    operation_pending: false,
    cleanup_pending: false,
  };
  const attempts = new Map();
  let nextId = 0;
  let lostCount = 0;
  const clone = (v) => structuredClone(v);
  const call =
    (source, resource, fn) =>
    (...args) => {
      const execute = async () => {
        const op = operations.find((o) => o.source === source && o.resource === resource);
        calls.push({ resource, args: clone(args) });
        const request = { operation: op.operationId, status: 200 };
        requests.push(request);
        try {
          if (fault.route === resource && (!fault.once || lostCount++ === 0))
            throw Object.assign(failure(fault.status ?? 503, fault.code), { body: fault.body });
          const data = await fn(...args);
          if (fault.lost === resource && (!fault.once || lostCount++ === 0)) throw failure(503);
          return data;
        } catch (error) {
          request.status = error.status ?? 500;
          throw error;
        }
      };
      const pending = execute();
      pending.withResponse = async () => ({
        data: await pending,
        response: { status: 200 },
        requestId: 'mock-request',
      });
      return pending;
    };
  const iterator = (fn) =>
    async function* (...args) {
      for (const item of await fn(...args)) yield clone(item);
    };
  const get = (map, id) => {
    if (!map.has(id)) throw failure(404);
    return clone(map.get(id));
  };
  const event = (id, type, extra = {}) => ({
    id: `sevt_${++nextId}`,
    type,
    processed_at: new Date().toISOString(),
    ...extra,
  });
  const admin = { managedAgents: {}, managedAgentPolicies: {}, managedAgentReleaseRequests: {} };
  const a = admin.managedAgents;
  a.options = {
    list: call('admin', 'managedAgents.options.list', () => ({ models: [{ id: 'qwen-flash' }] })),
  };
  a.list = call('admin', 'managedAgents.list', () => ({
    data: [...agents.values()],
    next_page: null,
  }));
  a.iterate = iterator(async () => (await a.list()).data);
  a.create = call('admin', 'managedAgents.create', (body) => {
    const value = { ...clone(body), id: 'agent_owned', version: 1, model: { id: body.model } };
    agents.set(value.id, value);
    versions.push(clone(value));
    return clone(value);
  });
  a.retrieve = call('admin', 'managedAgents.retrieve', (id, params) =>
    params?.version ? clone(versions.find((v) => v.version === params.version)) : get(agents, id),
  );
  a.update = call('admin', 'managedAgents.update', (id, body) => {
    const value = get(agents, id);
    if (body.version !== value.version) throw failure(409);
    const updated = { ...value, ...body, version: value.version + 1 };
    agents.set(id, updated);
    versions.push(clone(updated));
    return updated;
  });
  a.archive = call('admin', 'managedAgents.archive', (id) => {
    const v = get(agents, id);
    v.archived_at = 'now';
    agents.set(id, v);
    return v;
  });
  a.versions = { list: call('admin', 'managedAgents.versions.list', () => ({ data: versions })) };
  a.versions.iterate = iterator(async () => (await a.versions.list()).data);
  const p = admin.managedAgentPolicies;
  const keys = new Map();
  p.list = call('admin', 'managedAgentPolicies.list', () => ({ items: [...policies.values()] }));
  p.create = call('admin', 'managedAgentPolicies.create', (body, opts) => {
    assert.equal(body.status, 'disabled');
    if (keys.has(opts.idempotencyKey)) {
      if (JSON.stringify(keys.get(opts.idempotencyKey)) !== JSON.stringify(body))
        throw failure(409);
      return get(policies, 'policy_owned');
    }
    keys.set(opts.idempotencyKey, clone(body));
    policies.set('policy_owned', { ...clone(body), id: 'policy_owned' });
    return get(policies, 'policy_owned');
  });
  p.update = call('admin', 'managedAgentPolicies.update', (id, body) => {
    policies.set(id, { ...clone(body), id });
    return get(policies, id);
  });
  p.delete = call('admin', 'managedAgentPolicies.delete', (id) => {
    assert.equal(id, 'policy_owned');
    policies.delete(id);
  });
  admin.managedAgentReleaseRequests.list = call(
    'admin',
    'managedAgentReleaseRequests.list',
    () => ({ items: clone(releases) }),
  );
  admin.managedAgentReleaseRequests.iterate = iterator(
    async () => (await admin.managedAgentReleaseRequests.list()).items,
  );
  for (const kind of ['offline', 'rollback'])
    a[`${kind}Requests`] = {
      create: call('admin', `managedAgents.${kind}Requests.create`, (id, body, opts) => {
        if (id === 'agent_owned') throw failure(409, 'managed_agent_state_conflict');
        const existing = releases.find((r) => r.key === opts.idempotencyKey);
        if (existing) return clone(existing);
        const value = {
          agent_id: id,
          request_id: `request-${releases.length}`,
          request_status: 'pending_approval',
          kind,
          ...body,
          key: opts.idempotencyKey,
        };
        releases.push(value);
        return clone(value);
      }),
    };
  a.releaseRequests = {
    decisions: {
      create: call('admin', 'managedAgents.releaseRequests.decisions.create', (id, rid, body) => {
        const r = releases.find((r) => r.agent_id === id && r.request_id === rid);
        if (!r) throw failure(404, 'managed_agent_state_conflict');
        assert.equal(body.decision, 'rejected');
        r.request_status = body.decision;
        return clone(r);
      }),
    },
  };

  const app = {
    agents: {},
    sessions: {},
    aiAssets: {
      agents: {},
      connectors: { connection: {} },
      agentAuthorizations: { versions: { connectors: {} } },
    },
    native: { sessions: {} },
  };
  app.agents.list = call('assets', 'agents.list', () => ({
    data: [...agents.values()],
    next_page: fault.nextPage,
  }));
  app.agents.retrieve = call('assets', 'agents.retrieve', (id, params) =>
    clone(versions.find((v) => v.id === id && v.version === params?.version) ?? get(agents, id)),
  );
  for (const resource of ['list', 'retrieve', 'preflight'])
    app.aiAssets.agents[resource] = call('assets', `aiAssets.agents.${resource}`, () => ({
      data: [],
      ready: true,
    }));
  const s = app.sessions;
  s.list = call('managedSessions', 'sessions.list', () => ({
    data: [...sessions.values()],
  }));
  s.iterate = iterator(async () => (await s.list()).data);
  s.create = call('managedSessions', 'sessions.create', (body) => {
    const id = `session_${++nextId}`;
    const reference = typeof body.agent === 'string' ? { id: body.agent } : body.agent;
    const agent =
      versions.find((v) => v.id === reference.id && v.version === reference.version) ??
      get(agents, reference.id);
    if (agent.id === 'agent_owned') {
      const policy = get(policies, 'policy_owned');
      assert.equal(policy.status, 'enabled');
      assert.equal(policy.subject_scope, 'selected');
      assert.equal(policy.resource_scope, 'selected');
      assert.deepEqual(policy.subjects, [{ subject_type: 'user', subject_id: ctx.qid }]);
      assert.deepEqual(policy.resource_ids, [agent.id]);
      assert.deepEqual(policy.surfaces, ['qwenwork_web']);
    }
    const value = {
      id,
      type: 'session',
      status: body.initial_events ? 'running' : 'idle',
      title: body.title,
      metadata: clone(body.metadata),
      agent: clone(agent),
    };
    sessions.set(id, value);
    events.set(
      id,
      body.initial_events
        ? [
            event(id, 'agent.custom_tool_use', {
              name: 'AskUserQuestion',
              input: { questions: [{ options: [{ label: 'Beijing' }] }] },
            }),
          ]
        : [],
    );
    return clone(value);
  });
  s.retrieve = call('managedSessions', 'sessions.retrieve', (id) => get(sessions, id));
  s.update = call('managedSessions', 'sessions.update', (id, body) => {
    const v = get(sessions, id);
    v.title = body.title;
    for (const [key, value] of Object.entries(body.metadata))
      if (value === null) delete v.metadata[key];
      else v.metadata[key] = value;
    sessions.set(id, v);
    return clone(v);
  });
  s.delete = call('managedSessions', 'sessions.delete', (id) => {
    sessions.delete(id);
    return { id, type: 'session_deleted' };
  });
  s.events = {};
  s.events.list = call('managedSessions', 'sessions.events.list', (id) => ({
    data: clone(events.get(id)),
  }));
  s.events.iterate = iterator(async (id) => (await s.events.list(id)).data);
  s.events.send = call('managedSessions', 'sessions.events.send', (id, body) => {
    const incoming = body.events[0];
    if (incoming.type === 'user.custom_tool_result') {
      assert.equal(incoming.custom_tool_use_id, events.get(id)[0].id);
      assert.deepEqual(JSON.parse(incoming.content[0].text), { answers: ['Beijing'] });
    }
    events.get(id).push(event(id, incoming.type));
    if (incoming.type !== 'user.interrupt') events.get(id).push(event(id, 'agent.message'));
    events.get(id).push(event(id, 'session.status_idle'));
    sessions.get(id).status = 'idle';
    return { data: clone(events.get(id)) };
  });
  s.events.stream = call('managedSessions', 'sessions.events.stream', (id, query, options) => ({
    lastEventId: options.lastEventId,
    close: async () => {},
    async *[Symbol.asyncIterator]() {
      if (!options.lastEventId)
        for (const e of events.get(id)) yield { event: e.type, data: clone(e) };
      this.lastEventId = 'opaque-checkpoint';
    },
  }));
  app.native.sessions.modes = {
    list: call('sessions', 'native.sessions.modes.list', () => ({
      items: [{ mode: 'qwen-flash' }],
    })),
  };
  app.native.sessions.create = call('sessions', 'native.sessions.create', (body) => {
    const value = { ...body, session_id: 'native_owned', first_turn_id: 'native_turn' };
    native.set(value.session_id, value);
    return clone(value);
  });
  app.native.sessions.list = call('sessions', 'native.sessions.list', () => ({
    items: [...native.values()],
  }));
  app.native.sessions.iterate = iterator(async () => (await app.native.sessions.list()).items);
  app.native.sessions.turns = {
    retrieve: call('sessions', 'native.sessions.turns.retrieve', (id, turn_id) => {
      assert.equal(get(native, id).first_turn_id, turn_id);
      return {
        session_id: id,
        turn_id,
        status: 'completed',
        ended_at: new Date().toISOString(),
        final_message: 'SDK_NATIVE_OK',
      };
    }),
  };
  app.native.sessions.delete = call('sessions', 'native.sessions.delete', (id) => {
    native.delete(id);
  });
  const c = app.aiAssets.agentAuthorizations.versions.connectors;
  const prefix = 'aiAssets.agentAuthorizations.versions.connectors';
  const requireBinding = (id) => {
    if (id === 'agent_owned') throw failure(404, 'managed_manifest_invalid');
  };
  c.connection = {
    retrieve: call('assets', `${prefix}.connection.retrieve`, (id) => {
      requireBinding(id);
      return clone(auth);
    }),
  };
  c.connectSessions = {
    create: call('assets', `${prefix}.connectSessions.create`, (...args) => {
      requireBinding(args[0]);
      const key = args.at(-1).idempotencyKey;
      if (attempts.has(key)) return clone(attempts.get(key));
      auth.attempt_id = `attempt_${++nextId}`;
      const value = { attempt_id: auth.attempt_id, auth_revision: auth.auth_revision };
      attempts.set(key, clone(value));
      return value;
    }),
  };
  c.authorizationAttempts = {
    complete: call('assets', `${prefix}.authorizationAttempts.complete`, (...args) => {
      requireBinding(args[0]);
      auth.connected = true;
      auth.authorized_attempt_id = args[4];
      delete auth.attempt_id;
      return clone(auth);
    }),
    delete: call('assets', `${prefix}.authorizationAttempts.delete`, (...args) => {
      if (args[0] === 'agent_owned') throw failure(412, 'connector_authorization_conflict');
      assert.equal(args[4], auth.attempt_id);
      delete auth.attempt_id;
      return clone(auth);
    }),
  };
  app.aiAssets.connectors.connection.retrieve = call(
    'assets',
    'aiAssets.connectors.connection.retrieve',
    () => clone(auth),
  );
  app.aiAssets.connectors.connection.delete = call(
    'assets',
    'aiAssets.connectors.connection.delete',
    () => {
      auth.connected = false;
      delete auth.authorized_attempt_id;
      return clone(auth);
    },
  );
  const ctx = {
    runId: 'mock-run',
    qid: 'test-employee',
    operations,
    report,
    persist: async () => {},
    run: async (name, execute, opts = {}) => {
      requests = [];
      const record = { name, status: opts.skip ? 'SKIP' : 'PASS', reason: opts.skip };
      let value;
      if (!opts.skip)
        try {
          value = await execute(record);
        } catch (e) {
          record.status = 'FAIL';
          record.error = { type: e.name, status: e.status, message: e.message };
        }
      record.requests = requests;
      report.cases.push(record);
      return value;
    },
    checkResponse: async (source, resource, result) => {
      assert.ok(operations.some((o) => o.source === source && o.resource === resource));
      return result.data;
    },
    read: (source, resource, request) =>
      ctx.run(`${source}.${resource}`, async (record) =>
        ctx.checkResponse(source, resource, await request().withResponse(), record),
      ),
  };
  return { ctx, admin, app, report, calls, agents, policies, sessions, native, releases, auth };
}

test('managed integration flow covers core operations, pins versions, answers questions and cleans all owned resources', async () => {
  const h = harness();
  await managedAgentChecks(h.ctx, h.admin, h.app);
  assert.deepEqual(
    h.report.cases.filter((c) => c.status === 'FAIL'),
    [],
  );
  assert.ok(h.report.fixtures.every((f) => f.status === 'PASS'));
  assert.equal(h.sessions.size, 0);
  assert.equal(h.native.size, 0);
  assert.ok(h.agents.get('agent_owned').archived_at);
  assert.equal(h.agents.get('unrelated-agent').archived_at, undefined);
  assert.deepEqual([...h.policies.keys()], ['unrelated-policy']);
  assert.deepEqual(
    h.calls
      .filter((c) =>
        ['sessions.create', 'sessions.delete', 'native.sessions.create'].includes(c.resource),
      )
      .map((c) => c.resource),
    [
      'native.sessions.create',
      'sessions.create',
      'sessions.delete',
      'sessions.create',
      'sessions.delete',
      'sessions.create',
      'sessions.delete',
    ],
  );
  const coverage = operationCoverage(operations.filter(isManagedOperation), h.report.cases);
  assert.equal(coverage.length, 62);
  assert.equal(coverage.filter((c) => c.status === 'NOT_RUN').length, 30);
  assert.equal(coverage.find((c) => c.resource === 'deployments.run').status, 'NOT_RUN');
  assert.equal(coverage.filter((c) => c.status === 'PASS').length, 25);
  assert.equal(coverage.filter((c) => c.status === 'NEGATIVE_ONLY').length, 7);
  assert.ok(
    h.calls
      .filter((c) => c.resource === 'sessions.create')
      .every((c) => !c.args[1]?.idempotencyKey),
  );
});

test('managed deployment errors remain failures; dependent cases skip without manufacturing fixture writes', async () => {
  const h = harness({ route: 'managedAgents.options.list', status: 404 });
  await managedAgentChecks(h.ctx, h.admin, h.app);
  assert.equal(
    h.report.cases.find((c) => c.name === 'admin.managedAgents.options.list').status,
    'FAIL',
  );
  assert.equal(h.report.cases.find((c) => c.name === 'admin.managedAgents.create').status, 'SKIP');
  assert.ok(!h.calls.some((c) => c.resource.endsWith('.create')));
  assert.equal(h.report.fixtures[0].status, 'NOT_NEEDED');
});

test('App sessions can use a visible test Agent independently of Admin, preserving other sessions', async () => {
  const h = harness({ route: 'managedAgents.options.list', status: 403 });
  const shared = { id: 'agent_shared', version: 3, name: 'SDK test', metadata: {} };
  const existing = {
    id: 'session_existing',
    agent: shared,
    metadata: { sdk_integration_run: 'other-run' },
  };
  h.agents.set(shared.id, shared);
  h.sessions.set(existing.id, existing);
  await managedAgentChecks(h.ctx, h.admin, h.app);
  assert.deepEqual(
    h.report.cases.filter((c) => c.status === 'FAIL').map((c) => c.name),
    ['admin.managedAgents.options.list'],
  );
  assert.equal(h.report.cases.find((c) => c.name === 'managed-native-agent-id').status, 'PASS');
  assert.deepEqual([...h.sessions.values()], [existing]);
  assert.equal(h.report.fixtures.find((f) => f.kind === 'managed-sessions').deleted, 3);
  assert.deepEqual(h.agents.get(shared.id), shared);
  assert.ok(
    !h.calls.some((c) =>
      ['managedAgents.update', 'managedAgents.archive', 'managedAgentPolicies.create'].includes(
        c.resource,
      ),
    ),
  );
});

test('published App fixture is selected before the temporary allowlist and isolated from Admin writes', async () => {
  const h = harness({ nextPage: 'page-two' });
  const shared = {
    id: 'agent_published',
    name: 'SDK test',
    model: { id: 'qwen-flash' },
    version: 3,
    publish_status: 'published',
    owner_user_id: 'test-owner',
    metadata: {},
  };
  for (const [id, overrides] of Object.entries({
    unmarked: { name: 'unrelated' },
    archived: { archived_at: 'yesterday' },
    transient: { metadata: { sdk_integration_run: 'another-run' } },
    custom: { system: 'custom prompt' },
    connector: { connectors: [{}] },
    private: { ma_personal_skills: [{}] },
    disabled: { model: { id: 'unavailable' } },
    draft: { publish_status: 'draft' },
    unbound: { owner_user_id: undefined },
  }))
    h.agents.set(id, { ...shared, id, ...overrides });
  h.app.agents.iterate = async function* ({ page }) {
    assert.equal(page, 'page-two');
    assert.ok(!h.policies.has('policy_owned'));
    h.agents.set(shared.id, structuredClone(shared));
    yield shared;
  };
  await managedAgentChecks(h.ctx, h.admin, h.app);
  assert.deepEqual(
    h.report.cases.filter((c) => c.status === 'FAIL'),
    [],
  );
  const calls = (resource) => h.calls.filter((c) => c.resource === resource);
  assert.deepEqual(calls('managedAgentPolicies.create')[0].args[0].resource_ids, ['agent_owned']);
  assert.ok(
    h.calls.indexOf(calls('managedAgentPolicies.delete')[0]) <
      h.calls.indexOf(calls('native.sessions.create')[0]),
  );
  assert.equal(calls('native.sessions.create')[0].args[0].agent_id, shared.id);
  assert.deepEqual(
    calls('sessions.create').map((c) => c.args[0].agent),
    Array(3).fill({ type: 'agent', id: shared.id, version: shared.version }),
  );
  assert.deepEqual(h.agents.get(shared.id), shared);
  assert.ok(h.agents.get('agent_owned').archived_at);
  assert.ok(h.report.fixtures.every((f) => f.status === 'PASS'));
});

test('invalid explicit App fixture or failed allowlist removal prevents all session writes', async () => {
  for (const invalid of [true, false]) {
    const h = harness(invalid ? {} : { route: 'managedAgentPolicies.delete' });
    const shared = { id: 'explicit', version: 3, connectors: invalid ? [{}] : [] };
    h.agents.set(shared.id, shared);
    await managedAgentChecks(h.ctx, h.admin, h.app, {
      app: { agent_id: shared.id, agent_version: shared.version },
    });
    assert.deepEqual(
      h.report.cases.filter((c) => c.status === 'FAIL').map((c) => c.name),
      [invalid ? 'managed-app-agent-selection' : 'admin.managedAgentPolicies.delete'],
    );
    assert.ok(!h.calls.some((c) => c.resource.endsWith('sessions.create')));
    assert.ok(h.agents.get('agent_owned').archived_at);
    assert.deepEqual(h.agents.get(shared.id), shared);
  }
});

test('lost Agent, policy and session create acknowledgements recover only exact owned resources', async () => {
  for (const resource of [
    'managedAgents.create',
    'managedAgentPolicies.create',
    'sessions.create',
    'native.sessions.create',
  ]) {
    const h = harness({ lost: resource });
    await managedAgentChecks(h.ctx, h.admin, h.app);
    assert.ok(h.report.cases.some((c) => c.status === 'FAIL'));
    assert.ok(
      h.report.fixtures.every((f) => f.status === 'PASS'),
      resource,
    );
    assert.equal(h.sessions.size, 0);
    assert.equal(h.native.size, 0);
    assert.ok(h.agents.get('agent_owned').archived_at);
    assert.equal(h.agents.get('unrelated-agent').archived_at, undefined);
    assert.deepEqual([...h.policies.keys()], ['unrelated-policy']);
  }
});

test('failed session cleanup remains pending and still archives the owned Agent', async () => {
  const h = harness({ route: 'sessions.delete' });
  await managedAgentChecks(h.ctx, h.admin, h.app);
  assert.equal(h.report.fixtures.find((f) => f.kind === 'managed-sessions').status, 'PENDING');
  assert.equal(
    h.report.cases.find((c) => c.name === 'managed-owned-session-cleanup').status,
    'FAIL',
  );
  assert.ok(h.agents.get('agent_owned').archived_at);
});

test('a confirmed prompt refusal can be retried, a lost acknowledgement cannot', async () => {
  for (const [fault, expectedSends] of [
    [
      {
        route: 'sessions.events.send',
        once: true,
        body: {
          error: { message: 'runtime recovery is not confirmed; this prompt was not dispatched' },
        },
      },
      2,
    ],
    [{ lost: 'sessions.events.send', once: true }, 1],
  ]) {
    const h = harness(fault);
    await managedAgentChecks(h.ctx, h.admin, h.app, { model: 'qwen-flash' });
    const sends = h.calls.filter(
      (c) => c.resource === 'sessions.events.send' && c.args[1].events[0].type === 'user.message',
    );
    assert.equal(sends.length, expectedSends);
    const sent = h.report.cases.find((c) => c.name === 'managedSessions.sessions.events.send');
    assert.equal(sent.status, fault.lost ? 'FAIL' : 'PASS');
    assert.equal(
      h.report.cases.find((c) => c.name === 'managed-event-pagination-and-reconnect').status,
      fault.lost ? 'SKIP' : 'PASS',
    );
  }
});

test('native Agent creation retries the confirmed user start lock and preserves other conflicts', async () => {
  for (const [message, attempts] of [
    ['Already handling session start request for this user', 2],
    ['Another operation conflicts', 1],
  ]) {
    const h = harness({
      route: 'native.sessions.create',
      once: true,
      status: 409,
      code: 'CONCURRENT_OPERATION',
      body: { message },
    });
    await managedAgentChecks(h.ctx, h.admin, h.app);
    assert.equal(h.calls.filter((c) => c.resource === 'native.sessions.create').length, attempts);
    assert.equal(
      h.report.cases.find((c) => c.name === 'managed-native-agent-id').status,
      attempts === 2 ? 'PASS' : 'FAIL',
    );
    assert.equal(h.native.size, 0);
  }
});

test('a pending sandbox release is retried and the fixture records verified deletion', async () => {
  const h = harness({
    route: 'sessions.delete',
    once: true,
    status: 503,
    body: { error: { message: 'Sandbox release is not confirmed; retry deletion later' } },
  });
  await managedAgentChecks(h.ctx, h.admin, h.app);
  assert.equal(h.calls.filter((c) => c.resource === 'sessions.delete').length, 4);
  assert.deepEqual(
    h.report.cases.filter((c) => c.status === 'FAIL'),
    [],
  );
  assert.equal(h.report.fixtures.find((f) => f.kind === 'managed-sessions').deleted, 3);
});

test('an accepted first turn can appear after creation and compatibility start locks can be retried', async () => {
  const turn = harness({
    route: 'native.sessions.turns.retrieve',
    once: true,
    status: 404,
    code: 'NOT_FOUND',
  });
  await managedAgentChecks(turn.ctx, turn.admin, turn.app);
  assert.equal(turn.calls.filter((c) => c.resource === 'native.sessions.turns.retrieve').length, 2);
  assert.equal(
    turn.report.cases.find((c) => c.name === 'managed-native-turn-completed').status,
    'PASS',
  );
  const locked = harness({
    route: 'sessions.create',
    once: true,
    status: 400,
    code: 'invalid_request_error',
    body: { error: { message: 'Already handling session start request for this user' } },
  });
  await managedAgentChecks(locked.ctx, locked.admin, locked.app);
  assert.equal(locked.calls.filter((c) => c.resource === 'sessions.create').length, 4);
  assert.deepEqual(
    locked.report.cases.filter((c) => c.status === 'FAIL'),
    [],
  );
  assert.equal(locked.sessions.size, 0);
});

test('explicit governance and connector fixtures exercise the remaining seven operations and clean their work', async () => {
  const h = harness();
  h.agents.set('agent_governed', {
    id: 'agent_governed',
    metadata: { sdk_integration_fixture: 'true' },
  });
  for (const version of ['v1.0', 'v2.0'])
    h.releases.push({ kind: 'publish', request_status: 'approved', display_version: version });
  await managedAgentChecks(h.ctx, h.admin, h.app, {
    governance: {
      agent_id: 'agent_governed',
      expected_published_version: 'v2.0',
      target_published_version: 'v1.0',
    },
    connector: {
      agent_id: 'agent_connector',
      agent_version: 1,
      origin: 'org',
      connector_id: 'connector-test',
      disposable: true,
      api_key: 'test-only-secret',
    },
  });
  assert.deepEqual(
    h.report.cases.filter((c) => c.status === 'FAIL'),
    [],
  );
  assert.ok(h.report.fixtures.every((f) => f.status === 'PASS'));
  assert.equal(h.releases.length, 4);
  assert.ok(
    h.releases
      .filter((r) => r.release_notes === 'mock-run')
      .every((r) => r.request_status === 'rejected'),
  );
  assert.equal(h.auth.connected, false);
  assert.equal(h.auth.attempt_id, undefined);
  assert.ok(!JSON.stringify(h.report).includes('test-only-secret'));
  const coverage = operationCoverage(operations.filter(isManagedOperation), h.report.cases);
  assert.equal(coverage.filter((o) => o.status === 'PASS').length, 32);
  assert.equal(coverage.filter((o) => o.status === 'NOT_RUN').length, 30);
});

test('governance fixture guard refuses unmarked existing Agents', async () => {
  const h = harness();
  await managedAgentChecks(h.ctx, h.admin, h.app, { governance: { agent_id: 'unrelated-agent' } });
  assert.equal(h.report.cases.find((c) => c.name === 'managed-governance-fixture').status, 'FAIL');
  assert.equal(h.releases.length, 0);
});

test('lost release and connector acknowledgements retain failures while recovering owned pending work', async () => {
  for (const resource of [
    'managedAgents.offlineRequests.create',
    'aiAssets.agentAuthorizations.versions.connectors.connectSessions.create',
    'aiAssets.agentAuthorizations.versions.connectors.authorizationAttempts.complete',
  ]) {
    const h = harness({ lost: resource, once: true });
    h.agents.set('agent_governed', {
      id: 'agent_governed',
      metadata: { sdk_integration_fixture: 'true' },
    });
    for (const version of ['v1.0', 'v2.0'])
      h.releases.push({ kind: 'publish', request_status: 'approved', display_version: version });
    await managedAgentChecks(h.ctx, h.admin, h.app, {
      governance: {
        agent_id: 'agent_governed',
        expected_published_version: 'v2.0',
        target_published_version: 'v1.0',
      },
      connector: {
        agent_id: 'agent_connector',
        agent_version: 1,
        origin: 'org',
        connector_id: 'connector-test',
        disposable: true,
        api_key: 'test-only-secret',
      },
    });
    assert.ok(
      h.report.cases.some((c) => c.status === 'FAIL'),
      resource,
    );
    assert.ok(
      h.report.fixtures.every((f) => f.status === 'PASS'),
      resource,
    );
    assert.ok(
      h.releases
        .filter((r) => r.release_notes === 'mock-run')
        .every((r) => r.request_status === 'rejected'),
    );
    assert.equal(h.auth.connected, false);
    assert.equal(h.auth.attempt_id, undefined);
  }
});

test('connector fixture guard refuses an existing connection before attempting any authorization write', async () => {
  const h = harness();
  h.auth.connected = true;
  h.auth.authorized_attempt_id = 'someone-else';
  await managedAgentChecks(h.ctx, h.admin, h.app, {
    connector: {
      agent_id: 'agent_connector',
      agent_version: 1,
      origin: 'org',
      connector_id: 'connector-test',
      disposable: true,
      api_key: 'test-only-secret',
    },
  });
  assert.equal(h.auth.connected, true);
  assert.ok(
    !h.calls.some(
      (c) =>
        (c.resource.includes('connectSessions.create') && c.args[0] === 'agent_connector') ||
        c.resource === 'aiAssets.connectors.connection.delete',
    ),
  );
  assert.equal(
    h.report.fixtures.find((f) => f.kind === 'managed-connector-attempt').status,
    'NOT_NEEDED',
  );
  assert.ok(h.report.cases.some((c) => c.status === 'FAIL'));
});
