import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  QwenWorkApp,
  ManagedAgentEventStream,
  APIError,
  APIProtocolError,
  StreamError,
} from '../dist/esm/app/index.js';
import { QwenWorkAdmin } from '../dist/esm/admin/index.js';
import { normalizePublicModel } from '../scripts/normalize-openapi.mjs';

const root = 'https://api.example.test';
const base = '/api/openapi/app/v1/managed-agent/v1';
const app = (fetch, extra = {}) =>
  new QwenWorkApp({ baseURL: root, accessToken: 'member', fetch, ...extra });
const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers });
const event = {
  id: 'sevt_question',
  type: 'agent.custom_tool_use',
  processed_at: '2026-11-26T00:00:00Z',
  name: 'AskUserQuestion',
  input: { questions: [{ question: '城市？' }] },
};
const frame = (data) => `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;
const sse = (text) =>
  new Response(text, {
    headers: { 'content-type': 'text/event-stream', 'request-id': 'stream-request' },
  });

test('session protocol entrypoints preserve shared IDs and their distinct HTTP contracts', async () => {
  const requests = [];
  const client = app(async (url, init) => {
    const path = new URL(url).pathname;
    const managed = path.startsWith(base + '/sessions');
    requests.push({ path, method: init.method, body: init.body && JSON.parse(init.body) });
    assert.equal(init.headers.get('authorization'), 'Bearer member');
    assert.equal(init.headers.get('anthropic-version'), managed ? '2026-10-21' : null);
    assert.equal(init.headers.get('anthropic-beta'), managed ? 'managed-agents-2026-04-01' : null);
    return json(managed ? { id: 'shared-session' } : { session_id: 'shared-session' });
  });
  const managed = await client.sessions.create({ agent: 'agent_a' });
  const native = await client.native.sessions.retrieve(managed.id);
  await client.sessions.retrieve(native.session_id);
  await client.native.sessions.create({ agent_id: 'agent_a', initial_prompt: { text: 'hello' } });
  assert.deepEqual(requests, [
    { path: `${base}/sessions`, method: 'POST', body: { agent: 'agent_a' } },
    { path: '/api/openapi/app/v1/sessions/shared-session', method: 'GET', body: undefined },
    { path: `${base}/sessions/shared-session`, method: 'GET', body: undefined },
    {
      path: '/api/openapi/app/v1/sessions',
      method: 'POST',
      body: { agent_id: 'agent_a', initial_prompt: { text: 'hello' } },
    },
  ]);
  assert.equal('managedSessions' in client, false);
});

test('managed session lifecycle uses public IDs, automatic protocol headers and exact wire bodies', async () => {
  const requests = [];
  const client = app(async (url, init) => {
    requests.push({
      path: new URL(url).pathname,
      method: init.method,
      body: init.body && JSON.parse(init.body),
    });
    assert.equal(init.headers.get('authorization'), 'Bearer member');
    assert.equal(init.headers.get('anthropic-version'), '2026-10-21');
    assert.equal(init.headers.get('anthropic-beta'), 'managed-agents-2026-04-01');
    assert.equal(init.headers.get('idempotency-key'), null);
    return json({ id: 'session_1', type: 'session', agent: { id: 'agent_a/b', version: 3 } }, 200, {
      'request-id': 'managed-request',
    });
  });
  await client.agents.retrieve('agent_a/b', { version: 3 });
  assert.equal('managedAgents' in client, false);
  const body = {
    agent: { type: 'agent', id: 'agent_a/b', version: 3 },
    initial_events: [{ type: 'user.message', content: [{ type: 'text', text: '开始' }] }],
  };
  const result = await client.sessions.create(body).withResponse();
  assert.equal(result.requestId, 'managed-request');
  await client.sessions.retrieve(result.data.id);
  await client.sessions.update(result.data.id, {
    title: 'title',
    metadata: { added: 'v', removed: null },
  });
  const answer = {
    events: [
      {
        type: 'user.custom_tool_result',
        custom_tool_use_id: event.id,
        content: [{ type: 'text', text: JSON.stringify({ answers: ['北京'] }) }],
        is_error: false,
      },
    ],
  };
  await client.sessions.events.send(result.data.id, answer);
  await client.sessions.events.send(result.data.id, {
    events: [{ type: 'user.interrupt' }],
  });
  await client.sessions.delete(result.data.id);
  assert.deepEqual(
    requests.map(({ method, path }) => [method, path]),
    [
      ['GET', `${base}/agents/agent_a%2Fb`],
      ['POST', `${base}/sessions`],
      ['GET', `${base}/sessions/session_1`],
      ['POST', `${base}/sessions/session_1`],
      ['POST', `${base}/sessions/session_1/events`],
      ['POST', `${base}/sessions/session_1/events`],
      ['DELETE', `${base}/sessions/session_1`],
    ],
  );
  assert.deepEqual(requests[1].body, body);
  assert.deepEqual(requests[3].body.metadata, { added: 'v', removed: null });
  assert.deepEqual(requests[4].body, answer);
});

test('managed writes without a key do not replay transient failures or lost responses', async () => {
  for (const failure of ['response', 'network']) {
    for (const invoke of [
      (c) => c.sessions.create({ agent: 'agent_a' }),
      (c) => c.sessions.events.send('s', { events: [{ type: 'user.interrupt' }] }),
      (c) => c.sessions.update('s', { title: 't' }),
      (c) => c.sessions.delete('s'),
      (c) => c.deployments.run('dep'),
    ]) {
      let attempts = 0;
      const client = app(
        async () => {
          attempts++;
          if (failure === 'network') throw new TypeError('lost response');
          return json({ type: 'error', error: { type: 'overloaded_error' } }, 503);
        },
        { maxRetries: 3 },
      );
      await assert.rejects(invoke(client), APIError);
      assert.equal(attempts, 1);
    }
  }
});

test('keyed managed writes reuse the caller UUID for transient retries only', async () => {
  const options = { idempotencyKey: '5b30fd31-ea14-4ef6-abb0-b0af5a57900b' };
  for (const invoke of [
    (c) => c.sessions.create({ agent: 'agent_a' }, options),
    (c) => c.sessions.events.send('s', { events: [{ type: 'user.interrupt' }] }, options),
    (c) => c.deployments.run('dep', options),
  ]) {
    const keys = [];
    const client = app(async (_, init) => {
      keys.push(init.headers.get('idempotency-key'));
      return keys.length === 1 ? json({}, 503, { 'retry-after': '0' }) : json({}, 409);
    });
    await assert.rejects(invoke(client), (error) => error.status === 409);
    assert.deepEqual(keys, [options.idempotencyKey, options.idempotencyKey]);
  }
});

test('managed error envelopes preserve error.type and request-id diagnostics', async () => {
  const diagnostics = [];
  const client = app(
    async () =>
      json(
        {
          type: 'error',
          error: { type: 'invalid_request_error', message: 'invalid' },
          request_id: 'body-id',
        },
        400,
        { 'request-id': 'header-id' },
      ),
    { onRequest: (d) => diagnostics.push(d) },
  );
  await assert.rejects(client.sessions.create({ agent: 'agent_a' }), (error) => {
    assert.equal(error.code, 'invalid_request_error');
    assert.equal(error.requestId, 'header-id');
    assert.equal(error.body.request_id, 'body-id');
    return true;
  });
  assert.equal(diagnostics[0].requestId, 'header-id');
  const noHeader = app(async () =>
    json({ type: 'error', error: { type: 'invalid_request_error' }, request_id: 'body-id' }, 400),
  );
  await assert.rejects(noHeader.sessions.create({ agent: 'a' }), (e) => e.requestId === 'body-id');
});

test('Agent, session and event iterators preserve opaque cursors and caller filters', async () => {
  for (const resource of ['agents', 'sessions', 'events']) {
    const urls = [];
    const client = app(async (url) => {
      urls.push(new URL(url));
      return json({
        data: [{ id: String(urls.length) }],
        next_page: urls.length === 1 ? 'opaque+/=cursor' : null,
        ...(resource !== 'agents' ? { has_more: urls.length === 1 } : {}),
      });
    });
    const params =
      resource === 'agents'
        ? { limit: 1, created_at_gte: '2026-11-26T00:00:00Z' }
        : resource === 'sessions'
          ? {
              limit: 1,
              agent_id: 'agent_a',
              statuses: ['idle', 'running'],
              'created_at[gte]': '2026-11-26T00:00:00Z',
            }
          : { limit: 1, order: 'asc' };
    const iter =
      resource === 'agents'
        ? client.agents.iterate(params)
        : resource === 'sessions'
          ? client.sessions.iterate(params)
          : client.sessions.events.iterate('s', params);
    assert.deepEqual(
      (await Array.fromAsync(iter)).map((x) => x.id),
      ['1', '2'],
    );
    assert.equal(urls[1].searchParams.get('page'), 'opaque+/=cursor');
    for (const [key, value] of Object.entries(params))
      assert.equal(urls[1].searchParams.get(key), String(value));
  }
});

test('managed has_more=true without a continuation fails instead of truncating results', async () => {
  const client = app(async () => json({ data: [], next_page: null, has_more: true }));
  await assert.rejects(Array.fromAsync(client.sessions.iterate()), APIProtocolError);
});

test('managed SSE preserves id-only batch checkpoints, UTF-8 and unknown future events', async () => {
  const text =
    frame(event) +
    'id: checkpoint_A-1\n: checkpoint\n\n' +
    'event: future.event\ndata: {"future":true}\n\n' +
    'id: checkpoint_B-2\n: checkpoint\n\n';
  const bytes = new TextEncoder().encode(text);
  const client = app(
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            for (const byte of bytes) c.enqueue(new Uint8Array([byte]));
            c.close();
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
  );
  const stream = await client.sessions.events.stream('s');
  assert.ok(stream instanceof ManagedAgentEventStream);
  const frames = await Array.fromAsync(stream);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].kind, 'known');
  assert.deepEqual(frames[0].data, event);
  assert.equal(frames[1].kind, 'unknown');
  assert.equal(stream.lastEventId, 'checkpoint_B-2');
  assert.notEqual(stream.lastEventId, event.id);
});

test('managed SSE reconnect sends opaque Last-Event-ID and respects page precedence', async () => {
  let requests = 0;
  const client = app(async (url, init) => {
    requests++;
    assert.equal(init.headers.get('last-event-id'), 'checkpoint_A-1');
    assert.equal(new URL(url).searchParams.get('page'), 'checkpoint_B-2');
    return sse('');
  });
  const stream = await client.sessions.events.stream(
    's',
    { page: 'checkpoint_B-2' },
    { lastEventId: 'checkpoint_A-1' },
  );
  await Array.fromAsync(stream);
  assert.equal(stream.lastEventId, 'checkpoint_B-2');
  assert.equal(requests, 1);
  await assert.rejects(
    client.sessions.events.stream('s', {}, { lastEventId: 'bad\r\nheader' }),
    TypeError,
  );
  assert.equal(requests, 1);
});

test('managed SSE distinguishes task errors from subscription errors and keeps the last checkpoint', async () => {
  const client = app(async () =>
    sse(
      frame({ ...event, type: 'session.error', error: { type: 'execution_error' } }) +
        'id: safe_checkpoint\n\n' +
        'event: error\ndata: {"type":"error","error":{"type":"api_error"}}\n\n',
    ),
  );
  const stream = await client.sessions.events.stream('s');
  const iterator = stream[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value.event, 'session.error');
  await assert.rejects(
    iterator.next(),
    (e) => e instanceof StreamError && e.code === 'api_error' && e.requestId === 'stream-request',
  );
  assert.equal(stream.lastEventId, 'safe_checkpoint');
});

test('managed SSE rejects malformed known JSON and incomplete EOF without advancing checkpoint', async () => {
  for (const ending of ['event: agent.message\ndata: invalid\n\n', 'id: unsafe_partial']) {
    const stream = await app(async () =>
      sse('id: safe_checkpoint\n\n' + ending),
    ).sessions.events.stream('s');
    await assert.rejects(Array.fromAsync(stream), APIError);
    assert.equal(stream.lastEventId, 'safe_checkpoint');
  }
});

test('managed SSE early break releases the reader without cancelling a server turn', async () => {
  let cancelled = 0,
    requests = 0;
  const client = app(async () => {
    requests++;
    return new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(frame(event)));
        },
        cancel() {
          cancelled++;
        },
      }),
      { headers: { 'content-type': 'text/event-stream' } },
    );
  });
  const stream = await client.sessions.events.stream('s');
  for await (const value of stream) {
    assert.equal(value.data.id, event.id);
    break;
  }
  assert.equal(cancelled, 1);
  assert.equal(requests, 1);
});

test('managed approval writes preserve revision/decision bodies and do not invent publishing', async () => {
  const calls = [];
  const admin = new QwenWorkAdmin({
    baseURL: root,
    apiKey: 'key',
    fetch: async (url, init) => {
      calls.push([new URL(url).pathname, init.method, init.body && JSON.parse(init.body)]);
      return json({});
    },
  });
  await admin.managedAgents.offlineRequests.create(
    'agent_a',
    { expected_published_version: 'v2.0.0', release_notes: 'maintenance' },
    { idempotencyKey: 'offline-key' },
  );
  await admin.managedAgents.rollbackRequests.create(
    'agent_a',
    {
      expected_published_version: 'v2.0.0',
      expected_publish_status: 'published',
      target_published_version: 'v1.0.0',
    },
    { idempotencyKey: 'rollback-key' },
  );
  await admin.managedAgents.releaseRequests.decisions.create('agent_a', 'request/b', {
    decision: 'approved',
  });
  assert.equal(
    calls[2][0],
    '/api/openapi/v1/managed-agents/agent_a/release-requests/request%2Fb/decisions',
  );
  assert.deepEqual(calls[2][2], { decision: 'approved' });
  assert.equal(admin.managedAgents.publish, undefined);
  assert.equal(typeof admin.managedEnvironments.list, 'function');
});

test('managed normalization repairs only documented embeddings and detects an upstream repair', async () => {
  const raw = JSON.parse(await readFile('openapi/managedSessions.json', 'utf8'));
  const normalized = normalizePublicModel(structuredClone(raw), 'managedSessions');
  for (const [path, item] of Object.entries(normalized.paths))
    for (const op of Object.values(item)) {
      assert.ok(op.parameters.some((p) => p.name === 'anthropic-version'));
      assert.ok(op.parameters.some((p) => p.name === 'anthropic-beta'));
      assert.equal(
        op.parameters.some((p) => p.name === 'Idempotency-Key'),
        ['appClaudeCreateSession', 'appClaudeSendEvents', 'appClaudeRunDeployment'].includes(
          op.operationId,
        ),
      );
      if (path.includes('{session_id}'))
        assert.ok(op.parameters.some((p) => p.in === 'path' && p.name === 'session_id'));
    }
  assert.throws(() => normalizePublicModel(normalized, 'managedSessions'), /obsolete/);
  assert.equal(raw.paths[`${base}/sessions/{session_id}`].post.parameters, undefined);
});

test('managed session creation and lifecycle reads retain their distinct status contracts', async () => {
  const spec = JSON.parse(await readFile('openapi/managedSessions.json', 'utf8'));
  const responseSchema = (op) =>
    Object.values(op.responses).find((r) => r.content?.['application/json']).content[
      'application/json'
    ].schema.$ref;
  const sessions = spec.paths[`${base}/sessions`],
    session = spec.paths[`${base}/sessions/{session_id}`];
  assert.equal(responseSchema(sessions.post), '#/components/schemas/Session');
  assert.equal(responseSchema(sessions.get), '#/components/schemas/SessionList');
  assert.equal(responseSchema(session.get), '#/components/schemas/LifecycleSession');
  assert.equal(responseSchema(session.post), '#/components/schemas/LifecycleSession');
  const { Session, LifecycleSession, SessionList } = spec.components.schemas;
  assert.equal(SessionList.properties.data.items.$ref, '#/components/schemas/LifecycleSession');
  assert.deepEqual(Session.properties.status.enum, ['idle', 'running']);
  assert.deepEqual(LifecycleSession.properties.status.enum, [
    'idle',
    'running',
    'rescheduling',
    'terminated',
  ]);
});
