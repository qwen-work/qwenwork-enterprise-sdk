import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
process.env.PLAYWRIGHT_BROWSERS_PATH ??= resolve('.cache/ms-playwright');
// Chromium's Unix socket path exceeds Linux's limit under long checkout paths.
const temporaryDirectory =
  process.platform === 'linux'
    ? await mkdtemp('/tmp/qwen-sdk-browser-')
    : resolve('.cache/agent-build/tasks/sdk/browser/tmp');
await mkdir(temporaryDirectory, { recursive: true });
process.env.TMPDIR = temporaryDirectory;
const { chromium, firefox, webkit } = await import('playwright');
const engines = Object.entries({ chromium, firefox, webkit }).filter(
  ([name]) => !process.env.SDK_TEST_BROWSER || process.env.SDK_TEST_BROWSER === name,
);
assert.ok(engines.length, 'Unknown SDK_TEST_BROWSER');
const task = resolve('.cache/agent-build/tasks/sdk/browser');
await mkdir(task, { recursive: true });
// Firefox resolves an app-data directory separately from its temporary profile.
// Keep both in test-owned storage; do not access the user's Firefox data or
// change macOS privacy permissions. See Mozilla bug 2060476.
const firefoxAppData = resolve(task, 'firefox-app-data');
const firefoxLocalData = resolve(task, 'firefox-local-data');
await mkdir(firefoxAppData, { recursive: true });
await mkdir(firefoxLocalData, { recursive: true });
const { consumer } = JSON.parse(
  await readFile('.cache/agent-build/tasks/sdk/package-result.json', 'utf8'),
);
const bundle = await build({
  stdin: {
    contents: "export * from 'qwenwork-enterprise-managed-agent-sdk/app';",
    resolveDir: consumer,
  },
  bundle: true,
  platform: 'browser',
  format: 'esm',
  write: false,
  metafile: true,
  target: 'es2022',
});
for (const name of Object.keys(bundle.metafile.inputs))
  assert.ok(
    !name.includes('/admin/') && !name.startsWith('node:') && !name.endsWith('.json'),
    'App bundle boundary: ' + name,
  );
const adminBundle = await build({
  stdin: {
    contents: "export { QwenWorkAdmin } from 'qwenwork-enterprise-managed-agent-sdk/admin';",
    resolveDir: consumer,
  },
  bundle: true,
  platform: 'browser',
  format: 'esm',
  write: false,
  target: 'es2022',
});
execFileSync(
  'openssl',
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    `${task}/key.pem`,
    '-out',
    `${task}/cert.pem`,
    '-days',
    '1',
    '-subj',
    '/CN=localhost',
  ],
  { stdio: 'pipe' },
);
const requests = [],
  objectRequests = [];
let uiOrigin, objectOrigin;
const cors = (req, res) => {
  res.setHeader('access-control-allow-origin', uiOrigin ?? '*');
  res.setHeader('access-control-allow-methods', 'GET,POST,PUT,OPTIONS');
  res.setHeader(
    'access-control-allow-headers',
    'authorization,content-type,last-event-id,idempotency-key,x-request-id,anthropic-version,anthropic-beta',
  );
  res.setHeader('access-control-expose-headers', 'x-request-id,request-id,retry-after');
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return true;
  }
  return false;
};
const file = {
  file_id: 'f',
  path: '/docs/a.txt',
  size: 3,
  mime_type: 'text/plain',
  is_directory: false,
  metadata: {},
  source: 'upload',
  created_at: '2026-11-17T00:00:00Z',
  modified_at: '2026-11-17T00:00:00Z',
};
const api = createServer(async (req, res) => {
  if (cors(req, res)) return;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  requests.push({
    path: req.url,
    method: req.method,
    headers: req.headers,
    body: Buffer.concat(chunks).toString(),
  });
  const send = (body, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json', 'x-request-id': 'browser-trace' });
    res.end(JSON.stringify(body));
  };
  if (!req.headers.authorization?.startsWith('Bearer ')) return send({ code: 'unauthorized' }, 401);
  if (req.url.includes('/managed-agent/v1/')) {
    if (
      req.headers['anthropic-version'] !== '2026-10-21' ||
      req.headers['anthropic-beta'] !== 'managed-agents-2026-04-01'
    )
      return send({ type: 'error', error: { type: 'invalid_request_error' } }, 400);
    if (req.url.includes('/events/stream')) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        'event: agent.message\ndata: {"id":"sevt_1","type":"agent.message","processed_at":"2026-11-26T00:00:00Z","content":[{"type":"text","text":"中文"}]}\n\nid: opaque_checkpoint-1\n: checkpoint\n\n',
      );
      return;
    }
    const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (new URL(req.url, 'http://mock.test').pathname.endsWith('/agents'))
      return send({ data: [{ id: 'agent_a', type: 'agent', version: 1 }], next_page: null });
    if (body.agent?.version === 999)
      return send({ type: 'error', error: { type: 'invalid_request_error' } }, 409);
    return send({ id: 'mock-managed-session', type: 'session', status: 'running' });
  }
  if (req.url.includes('/events/stream')) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'stream-trace' });
    res.write(
      'event: session_event\nid: 9007199254740993123\ndata: {"sub_type":"prompt_response","raw":{"text":"中文"}}\n\n',
    );
    if (req.url.includes('/wait/')) {
      req.on('close', () => res.end());
      return;
    }
    res.end('event: done\ndata: {"reason":"session_terminated","final_seq_id":1}\n\n');
    return;
  }
  if (new URL(req.url, 'http://mock.test').pathname.endsWith('/shares/share/content')) {
    res.writeHead(302, { location: `${objectOrigin}/redirected` });
    res.end();
    return;
  }
  if (req.url.endsWith('/direct-uploads') && req.method === 'POST')
    return send({
      session_id: 'up',
      status: 'pending',
      upload_mode: 'single',
      upload: {
        url: `${objectOrigin}/put?signature=test`,
        headers: { 'content-type': 'text/plain' },
      },
    });
  if (req.url.endsWith('/direct-uploads/up/complete'))
    return send({ session_id: 'up', status: 'completed', file });
  if (req.url.endsWith('/sessions') && req.method === 'POST') {
    return send({ session_id: 'mock-session', status: 'provisioning' }, 202);
  }
  if (req.url.endsWith('/agents/preflight'))
    return send({
      ready: true,
      agent_version: 1,
      bundle_digest: 'digest',
      dependencies: [],
    });
  send({ items: [{ id: req.headers.authorization }], has_more: false, next_cursor: 0 });
});
const objects = createSecureServer(
  { key: await readFile(`${task}/key.pem`), cert: await readFile(`${task}/cert.pem`) },
  async (req, res) => {
    if (cors(req, res)) return;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    objectRequests.push({
      path: req.url,
      method: req.method,
      headers: req.headers,
      body: Buffer.concat(chunks).toString(),
    });
    res.writeHead(200);
    res.end();
  },
);
const ui = createServer((req, res) => {
  if (req.url === '/app.js' || req.url === '/admin.js') {
    res.writeHead(200, { 'content-type': 'application/javascript' });
    res.end(req.url === '/app.js' ? bundle.outputFiles[0].text : adminBundle.outputFiles[0].text);
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(
    '<!doctype html><html><body>SDK browser mock fixture<script type="module">import * as sdk from "/app.js";window.sdk=sdk;</script></body></html>',
  );
});
const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', r));
const close = (server) =>
  new Promise((r) => {
    server.closeAllConnections();
    server.close(r);
  });
const evidence = [];
try {
  await listen(api);
  await listen(objects);
  await listen(ui);
  const baseURL = `http://127.0.0.1:${api.address().port}`;
  objectOrigin = `https://127.0.0.1:${objects.address().port}`;
  uiOrigin = `http://127.0.0.1:${ui.address().port}`;
  for (const [name, engine] of engines) {
    const browser = await engine.launch(
      name === 'chromium'
        ? { channel: 'chromium' }
        : name === 'firefox'
          ? {
              env: {
                ...process.env,
                MOZ_APP_DATA: firefoxAppData,
                MOZ_LOCAL_APP_DATA: firefoxLocalData,
              },
            }
          : {},
    );
    try {
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      await context.addCookies([{ name: 'must-not-send', value: 'private-cookie', url: baseURL }]);
      const page = await context.newPage();
      await page.goto(uiOrigin);
      await page.waitForFunction(() => !!window.sdk);
      const result = await page.evaluate(
        async ({ baseURL }) => {
          const { QwenWorkApp, APIAbortError, ConflictError } = window.sdk;
          const client = new QwenWorkApp({ baseURL, accessToken: 'user-A' }),
            other = new QwenWorkApp({ baseURL, accessToken: 'user-B' });
          const [a, b] = await Promise.all([
            client.native.sessions.list().withResponse(),
            other.native.sessions.list(),
          ]).catch((error) => {
            throw new Error(
              `List request failed: ${error.name}; ${error.cause?.name}: ${error.cause?.message}`,
            );
          });
          const events = [];
          for await (const frame of await client.native.sessions.events.stream(
            's',
            {},
            { lastEventId: '9007199254740993122' },
          ))
            events.push({ event: frame.event, id: frame.id });
          const ctl = new AbortController(),
            stream = await client.native.sessions.events.stream('wait', {}, { signal: ctl.signal });
          let aborted = false;
          try {
            for await (const frame of stream) ctl.abort();
          } catch (e) {
            aborted = e instanceof APIAbortError;
          }
          const uploaded = await client.drive.uploadFile(
            { file: new Blob(['abc'], { type: 'text/plain' }), path: '/docs/a.txt' },
            { idempotencyKey: 'browser-stable-key' },
          );
          const redirect = await client.drive.shares.content.retrieve('share', {
            disposition: 'attachment',
          });
          const agents = await client.agents.list({ limit: 20 });
          const agent = agents.data[0];
          const managed = await client.sessions.create({
            agent: { type: 'agent', id: agent.id, version: agent.version },
            initial_events: [{ type: 'user.message', content: [{ type: 'text', text: 'task' }] }],
          });
          const managedStream = await client.sessions.events.stream(
            managed.id,
            {},
            { lastEventId: 'previous_checkpoint' },
          );
          const managedEvents = [];
          for await (const frame of managedStream) managedEvents.push(frame);
          let conflict = false;
          try {
            await client.sessions.create({
              agent: { type: 'agent', id: 'agent_a', version: 999 },
            });
          } catch (e) {
            conflict = e instanceof ConflictError;
          }
          const { QwenWorkAdmin } = await import('/admin.js');
          let serverOnly = false;
          try {
            new QwenWorkAdmin({ baseURL, apiKey: 'not-browser' });
          } catch {
            serverOnly = true;
          }
          return {
            first: a.data.items[0].id,
            second: b.items[0].id,
            requestId: a.requestId,
            events,
            aborted,
            uploaded,
            redirectType: redirect.type,
            redirectStatus: redirect.status,
            location: redirect.headers.get('location'),
            managed,
            agents,
            managedEvents,
            managedCheckpoint: managedStream.lastEventId,
            conflict,
            serverOnly,
          };
        },
        { baseURL },
      );
      assert.equal(result.first, 'Bearer user-A');
      assert.equal(result.second, 'Bearer user-B');
      assert.equal(result.requestId, 'browser-trace');
      assert.equal(result.events[0].id, '9007199254740993123');
      assert.equal(result.events[1].event, 'done');
      assert.ok(result.aborted);
      assert.deepEqual(result.uploaded, file);
      assert.equal(result.redirectType, 'opaqueredirect');
      assert.equal(result.redirectStatus, 0);
      assert.equal(result.location, null);
      assert.equal(result.managed.id, 'mock-managed-session');
      assert.equal(result.agents.data[0].id, 'agent_a');
      assert.equal(result.managedEvents[0].kind, 'known');
      assert.equal(result.managedEvents[0].data.content[0].text, '中文');
      assert.equal(result.managedCheckpoint, 'opaque_checkpoint-1');
      assert.ok(result.conflict);
      assert.ok(result.serverOnly);
      evidence.push({ browser: name, version: browser.version(), status: 'PASS' });
      console.log(
        `${name} ${browser.version()}: CORS, identity, SSE, upload, managed mock, redirects PASS`,
      );
      await context.close();
    } finally {
      await browser.close();
    }
  }
  for (const req of requests) assert.equal(req.headers.cookie, undefined);
  assert.equal(objectRequests.length, engines.length);
  for (const req of objectRequests) {
    assert.equal(req.method, 'PUT');
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers['idempotency-key'], undefined);
    assert.equal(req.body, 'abc');
  }
  assert.ok(requests.some((r) => r.headers['last-event-id'] === '9007199254740993122'));
  await writeFile(
    `${task}/result.json`,
    JSON.stringify(
      {
        evidence,
        appBundleBytes: bundle.outputFiles[0].contents.length,
        apiRequests: requests.length,
        objectRequests: objectRequests.length,
        environment: 'local mock; not owner routes or OSS',
      },
      null,
      2,
    ) + '\n',
  );
} finally {
  await Promise.all([close(api), close(objects), close(ui)]);
  if (process.platform === 'linux') await rm(temporaryDirectory, { recursive: true, force: true });
}
