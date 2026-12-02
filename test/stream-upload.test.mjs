import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QwenWorkApp,
  APIAbortError,
  APITimeoutError,
  APIProtocolError,
  StreamError,
  UploadError,
} from '../dist/esm/app/index.js';
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const app = (fetch) =>
  new QwenWorkApp({ baseURL: 'https://api.example.test', accessToken: 'private-token', fetch });
const done = 'event: done\ndata: {"reason":"session_terminated","final_seq_id":1}\n\n';
function sse(text, { open = false, chunkSize = 1, onCancel = () => {} } = {}) {
  const bytes = new TextEncoder().encode(text);
  let offset = 0;
  return new Response(
    new ReadableStream({
      pull(c) {
        if (offset < bytes.length) {
          c.enqueue(bytes.slice(offset, offset + chunkSize));
          offset += chunkSize;
        } else if (!open) c.close();
      },
      cancel: onCancel,
    }),
    {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'x-request-id': 'stream-trace',
      },
    },
  );
}
test('SSE parses split UTF-8, CRLF, comments, multiline data, unknown events and lossless ids', async () => {
  const source =
    ': heart beat\r\nevent: future_event\r\nid: 900719925474099312345\r\nretry: 2000\r\ndata: {"text":\r\ndata: "中文"}\r\n\r\n' +
    done;
  const stream = await app(async () => sse(source)).native.sessions.events.stream('s');
  const frames = [];
  for await (const e of stream) frames.push(e);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].kind, 'unknown');
  assert.equal(frames[0].data.text, '中文');
  assert.equal(frames[0].id, '900719925474099312345');
  assert.equal(frames[0].retry, 2000);
  assert.equal(frames[1].event, 'done');
});
test('prompt_response and business execution errors do not end a subscription', async () => {
  const text =
    'event: session_event\ndata: {"type":"result","sub_type":"prompt_response","raw":{"error":"business"}}\n\nevent: session_status\ndata: {"status":"action_required"}\n\n' +
    done;
  const stream = await app(async () => sse(text)).native.sessions.events.stream('s');
  const events = [];
  for await (const e of stream) events.push(e.event);
  assert.deepEqual(events, ['session_event', 'session_status', 'done']);
});
test('SSE EOF is a failure; explicit recovery uses the caller processed id without reconnecting automatically', async () => {
  let calls = 0;
  const ids = [];
  const client = app(async (url, init) => {
    calls++;
    ids.push(init.headers.get('last-event-id'));
    return sse(calls === 1 ? 'event: session_event\nid: 71\ndata: {"seq_ids":[70,71]}\n\n' : done);
  });
  let processed;
  const first = await client.native.sessions.events.stream('s');
  await assert.rejects(async () => {
    for await (const e of first) processed = e.id;
  }, StreamError);
  assert.equal(calls, 1);
  assert.equal(processed, '71');
  for await (const _ of await client.native.sessions.events.stream(
    's',
    {},
    { lastEventId: processed },
  )) {
  }
  assert.deepEqual(ids, [null, '71']);
});
test('SSE subscription errors preserve raw error details', async () => {
  const stream = await app(async () =>
    sse('event: error\ndata: {"code":"resync_required","resume_from":3}\n\n'),
  ).native.sessions.events.stream('s');
  await assert.rejects(
    async () => {
      for await (const _ of stream) {
      }
    },
    (e) => {
      assert.ok(e instanceof StreamError);
      assert.equal(e.code, 'resync_required');
      assert.equal(e.details.resume_from, 3);
      assert.equal(e.requestId, 'stream-trace');
      return true;
    },
  );
});
test('SSE break, close and AbortSignal release the reader without server cancellation', async () => {
  for (const mode of ['break', 'close', 'abort']) {
    let calls = 0,
      cancelled = 0;
    const control = new AbortController();
    const stream = await app(async () => {
      calls++;
      return sse('event: future\ndata: {}\n\n', { open: true, onCancel: () => cancelled++ });
    }).native.sessions.events.stream('s', {}, { signal: control.signal });
    if (mode === 'break') {
      for await (const _ of stream) break;
    }
    if (mode === 'close') await stream.close();
    if (mode === 'abort') {
      const read = (async () => {
        for await (const _ of stream) {
        }
      })();
      setTimeout(() => control.abort(), 10);
      await assert.rejects(read, APIAbortError);
    }
    assert.equal(calls, 1);
    assert.equal(cancelled, 1);
  }
});
test('SSE idle timeout releases an unresponsive reader', async () => {
  let cancelled = false;
  const stream = await app(async () =>
    sse('', { open: true, onCancel: () => (cancelled = true) }),
  ).native.sessions.events.stream('s', {}, { idleTimeout: 10 });
  await assert.rejects(async () => {
    for await (const _ of stream) {
    }
  }, APITimeoutError);
  assert.equal(cancelled, true);
});
test('SSE rejects conflicting cursors before fetch and handles CR-only frames', async () => {
  let calls = 0;
  const client = app(async () => {
    calls++;
    return sse(done.replaceAll('\n', '\r'));
  });
  await assert.rejects(
    client.native.sessions.events.stream('s', { cursor: 1 }, { lastEventId: '2' }),
    /must agree/,
  );
  assert.equal(calls, 0);
  for await (const _ of await client.native.sessions.events.stream(
    's',
    { cursor: 2 },
    { lastEventId: '02' },
  )) {
  }
  assert.equal(calls, 1);
});
test('invalid known event JSON and wrong content types fail explicitly', async () => {
  const stream = await app(async () =>
    sse('event: done\ndata: invalid\n\n'),
  ).native.sessions.events.stream('s');
  await assert.rejects(async () => {
    for await (const _ of stream) {
    }
  }, APIProtocolError);
  await assert.rejects(
    app(async () => json({})).native.sessions.events.stream('s'),
    APIProtocolError,
  );
});
test('an unterminated done frame is not accepted as completion', async () => {
  const stream = await app(async () =>
    sse('event: done\ndata: {"reason":"session_terminated"}\n'),
  ).native.sessions.events.stream('s');
  await assert.rejects(async () => {
    for await (const _ of stream) {
    }
  }, StreamError);
});
test('heartbeat comments reset the SSE idle budget without producing frames', async () => {
  let timer;
  const response = new Response(
    new ReadableStream({
      start(controller) {
        let count = 0;
        timer = setInterval(() => {
          controller.enqueue(new TextEncoder().encode(++count < 4 ? ': heartbeat\n\n' : done));
          if (count === 4) {
            clearInterval(timer);
            controller.close();
          }
        }, 10);
      },
      cancel() {
        clearInterval(timer);
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );
  const stream = await app(async () => response).native.sessions.events.stream(
    's',
    {},
    { idleTimeout: 30 },
  );
  const events = [];
  for await (const event of stream) events.push(event.event);
  assert.deepEqual(events, ['done']);
});

const file = {
  file_id: 'file-id',
  path: '/docs/a.txt',
  size: 3,
  mime_type: 'text/plain',
  is_directory: false,
  created_at: '2026-11-17T00:00:00Z',
  modified_at: '2026-11-17T00:00:00Z',
  metadata: {},
  source: 'upload',
};
test('upload goes create → isolated PUT → complete and returns only registered file', async () => {
  const calls = [];
  const client = app(async (url, init) => {
    calls.push({ url: String(url), init });
    if (calls.length === 1)
      return json({
        session_id: 'up1',
        status: 'pending',
        upload_mode: 'single',
        upload: {
          url: 'https://objects.example.test/path?signature=private',
          headers: { 'content-type': 'text/plain' },
        },
      });
    if (calls.length === 2) return new Response(null, { status: 200 });
    return json({ session_id: 'up1', status: 'completed', file });
  });
  assert.deepEqual(
    await client.drive.uploadFile(
      { file: new Blob(['abc'], { type: 'text/plain' }), path: '/docs/a.txt' },
      { idempotencyKey: 'stable-key' },
    ),
    file,
  );
  assert.equal(calls.length, 3);
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    path: '/docs/a.txt',
    size: 3,
    mime_type: 'text/plain',
    upload_mode: 'single',
  });
  assert.equal(calls[1].init.method, 'PUT');
  assert.equal(calls[1].init.headers.get('authorization'), null);
  assert.equal(calls[1].init.headers.get('idempotency-key'), null);
  assert.equal(calls[1].init.credentials, 'omit');
  assert.equal(calls[1].init.redirect, 'manual');
  assert.equal(await calls[1].init.body.text(), 'abc');
  assert.equal(calls[2].init.headers.get('authorization'), 'Bearer private-token');
  assert.equal(
    calls[2].url,
    'https://api.example.test/api/openapi/app/v1/drive/direct-uploads/up1/complete',
  );
});
test('completed create replay skips PUT even when upload is omitted', async () => {
  let count = 0;
  const client = app(async () =>
    ++count === 1
      ? json({ session_id: 'u', status: 'completed', upload_mode: 'single' })
      : json({ session_id: 'u', status: 'completed', file }),
  );
  await client.drive.uploadFile(
    { file: new Blob(['abc']), path: '/a' },
    { idempotencyKey: 'stable-key' },
  );
  assert.equal(count, 2);
});
test('failed PUT is not retried, deleted, recreated or replaced with proxy upload', async () => {
  let count = 0;
  const client = app(async () =>
    ++count === 1
      ? json({
          session_id: 'known',
          status: 'pending',
          upload_mode: 'single',
          upload: { url: 'https://objects.example.test/secret-url', headers: {} },
        })
      : new Response('', { status: 503 }),
  );
  await assert.rejects(
    client.drive.uploadFile(
      { file: new Blob(['abc']), path: '/a' },
      { idempotencyKey: 'stable-key', maxRetries: 5 },
    ),
    (e) => {
      assert.ok(e instanceof UploadError);
      assert.equal(e.stage, 'upload');
      assert.equal(e.uploadSessionId, 'known');
      assert.ok(!e.message.includes('secret-url'));
      return true;
    },
  );
  assert.equal(count, 2);
});
test('complete response loss retries the same completion without uploading again', async () => {
  const calls = [];
  const client = app(async (url, init) => {
    calls.push(String(url));
    if (calls.length === 1)
      return json({ session_id: 'u', status: 'completed', upload_mode: 'single' });
    if (calls.length === 2) throw new TypeError('lost');
    return json({ session_id: 'u', status: 'completed', file });
  });
  await client.drive.uploadFile(
    { file: new Blob(['abc']), path: '/a' },
    { idempotencyKey: 'stable-key' },
  );
  assert.equal(calls.length, 3);
  assert.equal(calls[1], calls[2]);
});
test('upload cancellation and combined deadline retain stage and session id', async () => {
  let count = 0;
  const client = app(async () => {
    if (++count === 1) {
      await new Promise((r) => setTimeout(r, 15));
      return json({
        session_id: 'u',
        status: 'pending',
        upload_mode: 'single',
        upload: { url: 'https://objects.example.test/a', headers: {} },
      });
    }
    return new Promise(() => {});
  });
  const start = Date.now();
  await assert.rejects(
    client.drive.uploadFile(
      { file: new Blob(['abc']), path: '/a' },
      { idempotencyKey: 'stable-key', timeout: 40 },
    ),
    (e) =>
      e instanceof UploadError &&
      e.stage === 'upload' &&
      e.uploadSessionId === 'u' &&
      e.cause instanceof APITimeoutError,
  );
  assert.ok(Date.now() - start < 180);
});
test('upload rejects unsafe signed destinations and business headers', async () => {
  for (const upload of [
    { url: 'http://objects.example.test/a', headers: {} },
    { url: 'https://objects.example.test/a', headers: { authorization: 'secret' } },
  ]) {
    let count = 0;
    const client = app(async () => {
      count++;
      return json({ session_id: 'u', status: 'pending', upload_mode: 'single', upload });
    });
    await assert.rejects(
      client.drive.uploadFile(
        { file: new Blob(['abc']), path: '/a' },
        { idempotencyKey: 'stable-key' },
      ),
      UploadError,
    );
    assert.equal(count, 1);
  }
});
