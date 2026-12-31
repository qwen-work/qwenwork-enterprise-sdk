import test from 'node:test';
import assert from 'node:assert/strict';
import { QwenWorkAdmin } from '../dist/esm/admin/index.js';
import { QwenWorkApp } from '../dist/esm/app/index.js';
import {
  APIError,
  APIAbortError,
  APITimeoutError,
  APIProtocolError,
  AuthenticationError,
  ConflictError,
} from '../dist/esm/index.js';
const json = (value, status = 200, headers = {}) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'response-id', ...headers },
  });
const app = (fetch, options = {}) =>
  new QwenWorkApp({
    baseURL: 'https://api.example.test',
    accessToken: 'member',
    fetch,
    ...options,
  });

test('optional query parameters preserve earlier body and request option signatures', async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push([
      new URL(url).search,
      init.body && JSON.parse(init.body),
      init.headers.get('x-request-id'),
    ]);
    return json({});
  };
  const admin = new QwenWorkAdmin({ baseURL: 'https://api.example.test', apiKey: 'key', fetch });
  const body = { user_ids: ['user'] };
  await admin.resolvedUserQuotaQueries.create(body);
  await admin.resolvedUserQuotaQueries.create({ body, query: { quota_domain: 'all' } });
  await admin.connectors.update('connector', { description: 'new' });
  await admin.individualQuotaConfigs.retrieve('user', { requestId: 'quota-request' });
  await app(fetch).quota.retrieve({ requestId: 'personal-request' });
  assert.deepEqual(
    calls.slice(0, 3).map((c) => c.slice(0, 2)),
    [
      ['', body],
      ['?quota_domain=all', body],
      ['', { description: 'new' }],
    ],
  );
  assert.deepEqual(calls.slice(3), [
    ['', undefined, 'quota-request'],
    ['', undefined, 'personal-request'],
  ]);
  await assert.rejects(admin.connectors.update('connector', { query: {} }), /body is required/);
});
const admin = (fetch, options = {}) =>
  new QwenWorkAdmin({ baseURL: 'https://api.example.test', apiKey: 'admin', fetch, ...options });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

test('session model discovery preserves one-argument request options and accepts a locale', async () => {
  const seen = [];
  const client = app(async (_url, init) => {
    seen.push([init.headers.get('x-request-id'), init.headers.get('accept-language')]);
    return json({ items: [] });
  });
  await client.native.sessions.modes.list({ requestId: 'legacy-options' });
  await client.native.sessions.modes.list(
    { 'Accept-Language': 'zh-CN' },
    { requestId: 'with-locale' },
  );
  await assert.rejects(
    client.native.sessions.modes.list({ signal: AbortSignal.abort() }),
    APIAbortError,
  );
  assert.deepEqual(seen, [
    ['legacy-options', null],
    ['with-locale', 'zh-CN'],
  ]);
});

test('origin validation and authentication are fail closed', () => {
  for (const baseURL of [
    'http://external.test',
    'https://x.test/path',
    'https://user:secret@x.test',
    'https://x.test/?query=1',
  ])
    assert.throws(() => app(fetch, { baseURL }));
  assert.doesNotThrow(() => app(fetch, { baseURL: 'http://127.0.0.1:1234' }));
  assert.throws(
    () =>
      new QwenWorkApp({
        baseURL: 'https://x.test',
        accessToken: 'a',
        tokenProvider: async () => 'b',
      }),
  );
  assert.throws(
    () => new QwenWorkAdmin({ baseURL: 'https://x.test', apiKey: 'a', accessToken: 'b' }),
  );
});
test('one logical write is shared by await, then and withResponse', async () => {
  let calls = 0;
  const client = app(async () => {
    calls++;
    return json({ id: 'session' });
  });
  const req = client.native.sessions.create({ name: 'test' });
  assert.equal(calls, 0);
  const [a, b, c] = await Promise.all([req, req, req.withResponse()]);
  assert.equal(calls, 1);
  assert.equal(a, b);
  assert.equal(a, c.data);
  assert.equal(c.requestId, 'response-id');
  assert.equal(c.response.bodyUsed, true);
});
test('clients keep credentials separate and suppress cookies and redirects', async () => {
  const seen = [];
  const fetch = async (url, init) => {
    seen.push(init);
    return json({});
  };
  await Promise.all([
    app(fetch).native.sessions.list(),
    app(fetch, { accessToken: 'other' }).native.sessions.list(),
    admin(fetch).users.list(),
  ]);
  assert.deepEqual(seen.map((x) => x.headers.get('authorization')).sort(), [
    'Bearer admin',
    'Bearer member',
    'Bearer other',
  ]);
  for (const x of seen) {
    assert.equal(x.credentials, 'omit');
    assert.equal(x.redirect, 'manual');
    assert.equal(x.headers.get('cookie'), null);
  }
});
test('native managed agent ID and enterprise preflight are passed unchanged', async () => {
  const seen = [];
  const client = app(async (url, init) => {
    seen.push([url, JSON.parse(init.body)]);
    return json({});
  });
  const selection = {
    agent_id: 'agent',
    agent_version: 3,
    expected_bundle_digest: 'sha',
    accepted_optional_digest: 'accepted',
  };
  await client.aiAssets.agents.preflight(selection);
  await client.native.sessions.create({
    initial_prompt: { text: 'task' },
    agent_id: selection.agent_id,
  });
  assert.equal(
    seen[0][0],
    'https://api.example.test/api/openapi/app/v1/ai-assets/agents/preflight',
  );
  assert.deepEqual(seen[0][1], selection);
  assert.equal(seen[1][1].agent_id, selection.agent_id);
  assert.deepEqual(seen[1][1].initial_prompt, { text: 'task' });
});
test('path and query encoding preserve false, arrays, text and null bodies', async () => {
  let last;
  const client = admin(async (url, init) => {
    last = { url, init };
    return json({});
  });
  await client.users.list({ third_party_user_ids: ['a b', 'c'], include_descendants: false });
  const q = new URL(last.url).searchParams;
  assert.equal(q.get('include_descendants'), 'false');
  assert.deepEqual(q.getAll('third_party_user_ids'), ['a b', 'c']);
  await app(async (url, init) => {
    assert.equal(new URL(url).pathname, '/api/openapi/app/v1/sessions/a%2Fb%20%E4%B8%AD');
    return json({});
  }).native.sessions.retrieve('a/b 中');
  await assert.rejects(client.users.list({ page: Number.MAX_SAFE_INTEGER + 1 }), /safe JSON range/);
  await assert.rejects(client.users.list({ unknown_filter: 'x' }), /Unknown query/);
  await assert.rejects(app(fetch).native.sessions.retrieve('..'), /invalid path/);
});
test('required/unsupported idempotency validation happens before fetch', async () => {
  let calls = 0;
  const client = app(async () => {
    calls++;
    return json({});
  });
  await assert.rejects(client.drive.directUploads.create({ path: 'x', size: 1 }), /idempotencyKey/);
  await assert.rejects(
    client.native.sessions.list({}, { idempotencyKey: 'not-supported' }),
    /does not support/,
  );
  assert.equal(calls, 0);
});
test('accepted non-idempotent writes are never replayed after response loss', async () => {
  let accepted = 0;
  const client = app(
    async () => {
      accepted++;
      throw new TypeError('response lost');
    },
    { maxRetries: 8 },
  );
  await assert.rejects(client.native.sessions.create({ name: 'task' }), /connection failed/);
  assert.equal(accepted, 1);
});
test('keyed writes retry with exactly the same key and serialized body', async () => {
  const calls = [];
  const client = app(async (url, init) => {
    calls.push(init);
    if (calls.length === 1) throw new TypeError('lost after accept');
    return json({ session_id: 'u', status: 'pending', upload_mode: 'single' });
  });
  await client.drive.directUploads.create({ path: 'x', size: 3 }, { idempotencyKey: 'fixed-key' });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body, calls[1].body);
  assert.equal(calls[0].headers.get('idempotency-key'), 'fixed-key');
  assert.equal(calls[1].headers.get('idempotency-key'), 'fixed-key');
});
test('authentication and conflicts preserve error detail and never refresh or retry', async () => {
  for (const [status, Ctor] of [
    [401, AuthenticationError],
    [403, APIError],
    [409, ConflictError],
  ]) {
    let providers = 0,
      calls = 0;
    const body = { code: 'owner_code', details: { revision: 'current' } };
    const client = new QwenWorkApp({
      baseURL: 'https://x.test',
      tokenProvider: async () => {
        providers++;
        return 'secret';
      },
      fetch: async () => {
        calls++;
        return json(body, status);
      },
    });
    await assert.rejects(client.native.sessions.list(), (e) => {
      assert.ok(e instanceof Ctor);
      assert.equal(e.status, status);
      assert.equal(e.code, 'owner_code');
      assert.deepEqual(e.body, body);
      assert.equal(e.requestId, 'response-id');
      assert.ok(!e.message.includes('secret'));
      return true;
    });
    assert.equal(calls, 1);
    assert.equal(providers, 1);
  }
});
test('token provider timeout and abort release callers even if provider ignores signal', async () => {
  let calls = 0;
  const client = new QwenWorkApp({
    baseURL: 'https://x.test',
    tokenProvider: () => new Promise(() => {}),
    fetch: async () => {
      calls++;
      return json({});
    },
  });
  await assert.rejects(client.native.sessions.list({}, { timeout: 15 }), APITimeoutError);
  const c = new AbortController();
  const result = client.native.sessions.list({}, { signal: c.signal }).withResponse();
  c.abort();
  await assert.rejects(result, APIAbortError);
  assert.equal(calls, 0);
});
test('provider failures are not retried or transformed into HTTP authentication', async () => {
  let providers = 0;
  const failure = new Error('provider failed');
  const client = new QwenWorkApp({
    baseURL: 'https://x.test',
    tokenProvider: async () => {
      providers++;
      throw failure;
    },
    fetch: async () => {
      throw new Error('must not fetch');
    },
  });
  await assert.rejects(client.native.sessions.list(), (e) => e === failure);
  assert.equal(providers, 1);
});
test('Retry-After never exceeds total budget and abort interrupts backoff', async () => {
  let calls = 0;
  const client = app(async () => {
    calls++;
    return json({}, 429, { 'retry-after': '20' });
  });
  await assert.rejects(client.native.sessions.list({}, { timeout: 40 }), (e) => e.status === 429);
  assert.equal(calls, 1);
  const c = new AbortController();
  const req = app(async () => json({}, 503, { 'retry-after': '2' }))
    .native.sessions.list({}, { signal: c.signal })
    .withResponse();
  setTimeout(() => c.abort(), 20);
  await assert.rejects(req, APIAbortError);
});
test('JSON body consumption shares the total deadline', async () => {
  let cancelled = false;
  const client = app(
    async () =>
      new Response(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
  );
  await assert.rejects(client.native.sessions.list({}, { timeout: 15 }), APITimeoutError);
  assert.equal(cancelled, true);
});
test('malformed successful bodies fail without a second request', async () => {
  for (const response of [
    () => new Response('bad', { headers: { 'content-type': 'application/json' } }),
    () => new Response('<html>'),
  ]) {
    let calls = 0;
    await assert.rejects(
      app(async () => {
        calls++;
        return response();
      }).native.sessions.list(),
      APIProtocolError,
    );
    assert.equal(calls, 1);
  }
});
test('diagnostics contain metadata only and callback exceptions are isolated', async () => {
  const events = [];
  await app(async () => json({ secret: 'body' }), {
    onRequest: (e) => {
      events.push(e);
      throw Error('callback');
    },
  }).native.sessions.retrieve('sensitive-id', { requestId: 'trace' });
  const text = JSON.stringify(events);
  assert.ok(!text.includes('sensitive-id'));
  assert.ok(!text.includes('member'));
  assert.ok(!text.includes('secret'));
  assert.equal(events[0].route, '/api/openapi/app/v1/sessions/{session_id}');
});
test('cursor iteration is lazy, preserves filters and honors has_more', async () => {
  const seen = [];
  const client = app(async (url) => {
    seen.push(new URL(url));
    return json(
      seen.length === 1
        ? { items: [{ id: 1 }], next_cursor: 71, has_more: true }
        : { items: [{ id: 2 }], next_cursor: 0, has_more: false },
    );
  });
  const iterator = client.native.sessions
    .iterate({ name: 'filter', limit: 1 })
    [Symbol.asyncIterator]();
  assert.equal(seen.length, 0);
  assert.equal((await iterator.next()).value.id, 1);
  assert.equal(seen.length, 1);
  assert.equal((await iterator.next()).value.id, 2);
  assert.equal(seen[1].searchParams.get('cursor'), '71');
  assert.equal(seen[1].searchParams.get('name'), 'filter');
  assert.equal((await iterator.next()).done, true);
  assert.equal(seen.length, 2);
});
test('repeated/unsafe cursors stop instead of looping or rounding', async () => {
  let calls = 0;
  const client = app(async () => {
    calls++;
    return json({ items: [], next_cursor: 'same', has_more: true });
  });
  await assert.rejects(async () => {
    for await (const _ of client.native.sessions.iterate()) {
    }
  }, /did not advance/);
  assert.equal(calls, 2);
  await assert.rejects(async () => {
    for await (const _ of app(async () =>
      json({ items: [], next_cursor: 9007199254740992, has_more: true }),
    ).native.sessions.events.iterate('s')) {
    }
  }, /safe JSON range/);
});
test('page and offset pagination honor actual response boundaries', async () => {
  const pages = [];
  const client = admin(async (url) => {
    const p = Number(new URL(url).searchParams.get('page') ?? 1);
    pages.push(p);
    return json({
      items: p === 1 ? [{ id: 'a' }, { id: 'b' }] : [{ id: 'c' }],
      page: p,
      page_size: 2,
      total: 3,
    });
  });
  const all = [];
  for await (const x of client.users.iterate({ page_size: 2 })) all.push(x.id);
  assert.deepEqual(all, ['a', 'b', 'c']);
  assert.deepEqual(pages, [1, 2]);
});
test('abort before the first request never calls fetch', async () => {
  const c = new AbortController();
  c.abort();
  let calls = 0;
  await assert.rejects(
    app(async () => {
      calls++;
      return json({});
    }).native.sessions.list({}, { signal: c.signal }),
    APIAbortError,
  );
  assert.equal(calls, 0);
});
test('nullable/omitted wire fields and partial failure envelopes are preserved', async () => {
  const body = { name: null, optional: undefined };
  let request;
  const client = app(async (url, init) => {
    request = JSON.parse(init.body);
    return json({ success: false, result: { failed: ['image'] }, unknown_added_field: 'kept' });
  });
  const result = await client.native.sessions.update('s', body);
  assert.deepEqual(request, { name: null });
  assert.equal(result.success, false);
  assert.equal(result.unknown_added_field, 'kept');
});
test('non-JSON gateway errors retain body, status and trace', async () => {
  await assert.rejects(
    app(
      async () => new Response('gateway down', { status: 502, headers: { 'x-request-id': 'gw' } }),
    ).native.sessions.list({}, { maxRetries: 0 }),
    (e) => e.status === 502 && e.body === 'gateway down' && e.requestId === 'gw',
  );
});
test('multipart files preserve names, repeated array fields and boundary ownership', async () => {
  const first = new File(['one'], 'first.png', { type: 'image/png' }),
    second = new File(['two'], 'second.jpg', { type: 'image/jpeg' });
  const client = app(async (url, init) => {
    const request = new Request(url, init);
    assert.match(request.headers.get('content-type'), /multipart\/form-data; boundary=/);
    const form = await request.formData();
    assert.equal(form.get('request_id'), 'images-1');
    assert.deepEqual(
      form.getAll('images').map((f) => f.name),
      ['first.png', 'second.jpg'],
    );
    assert.deepEqual(await Promise.all(form.getAll('images').map((f) => f.text())), ['one', 'two']);
    return json({ success: false, result: [] });
  });
  assert.equal(
    (await client.feedback.images.upload({ request_id: 'images-1', images: [first, second] }))
      .success,
    false,
  );
});
test('opaque managed resource pagination and early return do not prefetch', async () => {
  const seen = [];
  const client = app(async (url) => {
    seen.push(new URL(url));
    return json({ data: [{ id: 'a' }], next_page: 'opaque+/=' });
  });
  const iterator = client.aiAssets.agents.iterate({ limit: 1 })[Symbol.asyncIterator]();
  await iterator.next();
  await iterator.next();
  await iterator.return();
  assert.equal(seen.length, 2);
  assert.equal(seen[1].searchParams.get('page'), 'opaque+/=');
});
test('offset pages without totals use response limit and preserve filters', async () => {
  const seen = [];
  const client = app(async (url) => {
    const query = new URL(url).searchParams;
    seen.push(query);
    return json({
      items: seen.length === 1 ? [{ id: 'a' }, { id: 'b' }] : [],
      offset: Number(query.get('offset') ?? 0),
      limit: 2,
    });
  });
  const all = [];
  for await (const item of client.scheduler.tasks.iterate({ status: 'active', limit: 2 }))
    all.push(item.id);
  assert.deepEqual(all, ['a', 'b']);
  assert.equal(seen[1].get('offset'), '2');
  assert.equal(seen[1].get('status'), 'active');
});
test('known contradictory idempotency metadata does not authorize retries', async () => {
  let calls = 0;
  const client = app(async () => {
    calls++;
    throw new TypeError('lost');
  });
  await assert.rejects(
    client.aiAssets.builtinConnectors.installations.create(
      'wecom',
      { 'If-Match': 'revision' },
      { idempotencyKey: 'stable-key' },
    ),
  );
  assert.equal(calls, 1);
});
test('submission iteration respects the caller-selected page mode', async () => {
  const pages = [];
  const client = app(async (url) => {
    const page = Number(new URL(url).searchParams.get('page') ?? 1);
    pages.push(page);
    return json({
      items: page === 1 ? [{ id: 'a' }, { id: 'b' }] : [{ id: 'c' }],
      page,
      page_size: 2,
      total_rows: 3,
      total_pages: 2,
    });
  });
  const items = [];
  for await (const item of client.aiAssets.skillSubmissions.iterate({ page: 1, page_size: 2 }))
    items.push(item.id);
  assert.deepEqual(items, ['a', 'b', 'c']);
  assert.deepEqual(pages, [1, 2]);
});
test('Admin total_items and total_rows pages both expose lazy iterators', async () => {
  for (const [resource, totalKey] of [
    ['adminRoles', 'total_items'],
    ['skills', 'total_rows'],
  ]) {
    let calls = 0;
    const client = admin(async () => {
      calls++;
      return json({ items: [{ id: calls }], page: calls, page_size: 1, [totalKey]: 2 });
    });
    const values = [];
    for await (const item of client[resource].iterate({ page_size: 1 })) values.push(item.id);
    assert.deepEqual(values, [1, 2]);
    assert.equal(calls, 2);
  }
});
