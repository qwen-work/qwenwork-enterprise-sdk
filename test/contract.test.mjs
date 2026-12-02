import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { QwenWorkApp } from '../dist/esm/app/index.js';
import { QwenWorkAdmin } from '../dist/esm/admin/index.js';
import { normalizePublicModel } from '../scripts/normalize-openapi.mjs';
const parse = async (path) => JSON.parse(await readFile(path, 'utf8'));
const mapping = await parse('openapi/resources.json');
const coverage = await parse('src/generated/coverage.json');
test('coverage report retains literal route paths and explicit environment gaps', () => {
  assert.equal(coverage.length, mapping.length);
  for (const row of coverage) {
    const expected = mapping.find(
      (entry) => entry.source === row.source && entry.operationId === row.operationId,
    );
    assert.equal(row.path, expected.path);
    assert.equal(row.method, expected.method);
    assert.equal(row.resource, expected.resource);
    assert.equal(row.ownerRouteValidation, 'NOT_RUN');
    assert.equal(row.environmentValidation, 'NOT_RUN');
  }
});
const models = new Map();
for (const s of new Set(mapping.map((x) => x.source)))
  models.set(s, normalizePublicModel(await parse(`openapi/${s}.json`), s));
const ignored = new Set(['idempotency-key', 'last-event-id', 'origin', 'x-qwenwork-csrf']);
function sample(schema, model, depth = 0) {
  if (!schema || depth > 8) return null;
  if (schema.$ref)
    return sample(model.components.schemas[schema.$ref.split('/').at(-1)], model, depth + 1);
  if (schema.const !== undefined) return schema.const;
  if (schema.enum) return schema.enum[0];
  if (schema.oneOf || schema.anyOf)
    return sample(
      (schema.oneOf ?? schema.anyOf).find((x) => x.type !== 'null'),
      model,
      depth + 1,
    );
  if (schema.format === 'binary')
    return new File(['content'], 'test.bin', { type: 'application/octet-stream' });
  const type = Array.isArray(schema.type) ? schema.type.find((x) => x !== 'null') : schema.type;
  if (type === 'array') return [sample(schema.items, model, depth + 1)];
  if (type === 'object' || schema.properties) {
    const result = {};
    for (const [k, v] of Object.entries(schema.properties ?? {}))
      if (!v.readOnly) result[k] = sample(v, model, depth + 1);
    return result;
  }
  if (type === 'integer' || type === 'number') return Math.max(2, schema.minimum ?? 0);
  if (type === 'boolean') return false;
  if (type === 'null') return null;
  return schema.format === 'uuid' ? '00000000-0000-4000-8000-000000000001' : 'value';
}
function functions(object, prefix = '') {
  return Object.entries(object).flatMap(([name, value]) =>
    typeof value === 'function'
      ? [prefix + name]
      : value && typeof value === 'object'
        ? functions(value, `${prefix}${name}.`)
        : [],
  );
}
test('public facade exports every selected operation and only documented helpers', () => {
  for (const [plane, Ctor, auth] of [
    ['app', QwenWorkApp, { accessToken: 'member' }],
    ['admin', QwenWorkAdmin, { apiKey: 'key' }],
  ]) {
    const instance = new Ctor({ baseURL: 'https://mock.example.test', ...auth });
    const exported = functions(instance),
      expected = mapping.filter((x) => x.plane === plane).map((x) => x.resource);
    assert.equal(new Set(expected).size, plane === 'admin' ? 211 : 130);
    for (const method of expected) assert.ok(exported.includes(method), method);
    for (const method of exported)
      assert.ok(
        expected.includes(method) ||
          method.endsWith('.iterate') ||
          (plane === 'app' && method === 'drive.uploadFile'),
        method,
      );
  }
});
test('341-operation mock contract: method, path, placement, headers and media', async (t) => {
  for (const m of mapping)
    await t.test(`${m.operationId} → ${m.plane}.${m.resource}`, async () => {
      const model = models.get(m.source),
        pathItem = model.paths[m.path],
        op = pathItem[m.method.toLowerCase()];
      const parameters = [...(pathItem.parameters ?? []), ...(op.parameters ?? [])];
      const paths = [...m.path.matchAll(/\{([^}]+)\}/g)].map(([, name]) =>
        parameters.find((p) => p.in === 'path' && p.name === name),
      );
      const query = parameters.filter((p) => p.in === 'query'),
        headers = parameters.filter(
          (p) =>
            p.in === 'header' &&
            !ignored.has(p.name.toLowerCase()) &&
            !(
              m.path.includes('/managed-agent/v1/') &&
              ['anthropic-version', 'anthropic-beta'].includes(p.name)
            ),
        );
      const media = Object.keys(op.requestBody?.content ?? {})[0],
        parts = {};
      if (media) parts.body = sample(op.requestBody.content[media].schema, model);
      if (query.length)
        parts.query = Object.fromEntries(query.map((p) => [p.name, sample(p.schema, model)]));
      if (headers.length)
        parts.headers = Object.fromEntries(headers.map((p) => [p.name, sample(p.schema, model)]));
      const args = paths.map((p) => sample(p.schema, model));
      if (Object.keys(parts).length)
        args.push(Object.keys(parts).length === 1 ? Object.values(parts)[0] : parts);
      const key =
        parameters.some((p) => p.in === 'header' && p.name.toLowerCase() === 'idempotency-key') ||
        ['required', 'optional'].includes(op['x-idempotency']);
      args.push({ ...(key ? { idempotencyKey: 'contract-key' } : {}), maxRetries: 0 });
      let called = 0;
      const success =
        Object.entries(op.responses).find(([code]) => /^2\d\d$/.test(code)) ??
        Object.entries(op.responses).find(([code]) => /^30[12378]$/.test(code));
      const responseMedia = Object.keys(success[1].content ?? {})[0];
      const body = { marker: m.operationId };
      const mock = async (url, init) => {
        called++;
        assert.equal(init.method, m.method);
        let expected = m.path;
        paths.forEach(
          (p, i) =>
            (expected = expected.replace(`{${p.name}}`, encodeURIComponent(String(args[i])))),
        );
        assert.equal(new URL(url).pathname, expected);
        assert.ok(!String(url).includes('{'));
        assert.equal(
          init.headers.get('authorization'),
          m.plane === 'admin' ? 'Bearer key' : 'Bearer member',
        );
        if (key) assert.equal(init.headers.get('idempotency-key'), 'contract-key');
        if (m.path.includes('/managed-agent/v1/')) {
          assert.equal(init.headers.get('anthropic-version'), '2026-10-21');
          assert.equal(init.headers.get('anthropic-beta'), 'managed-agents-2026-04-01');
        }
        for (const [name, value] of Object.entries(parts.headers ?? {}))
          assert.equal(init.headers.get(name), String(value));
        for (const p of query) assert.ok(new URL(url).searchParams.has(p.name), p.name);
        if (media?.includes('json')) assert.deepEqual(JSON.parse(init.body), parts.body);
        if (media === 'multipart/form-data') {
          assert.ok(init.body instanceof FormData);
          assert.equal(init.headers.get('content-type'), null);
          for (const k of Object.keys(parts.body)) assert.ok(init.body.has(k), k);
        }
        const status = Number(success[0]);
        if (status === 204 || m.method === 'HEAD') return new Response(null, { status });
        if (status >= 300)
          return new Response(null, {
            status,
            headers: { location: 'https://object.example.test/target' },
          });
        if (responseMedia === 'text/event-stream')
          return new Response(
            'event: done\ndata: {"reason":"session_terminated","final_seq_id":0}\n\n',
            { status, headers: { 'content-type': responseMedia } },
          );
        return new Response(responseMedia?.includes('json') ? JSON.stringify(body) : 'binary', {
          status,
          headers: { 'content-type': responseMedia ?? 'application/octet-stream' },
        });
      };
      const instance =
        m.plane === 'admin'
          ? new QwenWorkAdmin({ baseURL: 'https://mock.example.test', apiKey: 'key', fetch: mock })
          : new QwenWorkApp({
              baseURL: 'https://mock.example.test',
              accessToken: 'member',
              fetch: mock,
            });
      const fn = m.resource.split('.').reduce((o, k) => o[k], instance);
      const result = await fn(...args);
      assert.equal(called, 1);
      if (responseMedia === 'text/event-stream') {
        for await (const e of result) assert.equal(e.event, 'done');
      } else if (m.method === 'HEAD' || Number(success[0]) === 204) assert.equal(result, undefined);
      else if (Number(success[0]) >= 300) {
        assert.ok(result instanceof Response);
        assert.equal(result.status, Number(success[0]));
      } else if (responseMedia?.includes('json')) assert.deepEqual(result, body);
      else {
        assert.ok(result instanceof Response);
        assert.equal(await result.text(), 'binary');
      }
    });
});
