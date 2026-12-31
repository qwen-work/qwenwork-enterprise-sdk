import { createClient } from '@hey-api/openapi-ts';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { normalizePublicModel } from './normalize-openapi.mjs';

const outputRoot = process.env.SDK_GENERATE_OUT
  ? resolve(process.env.SDK_GENERATE_OUT)
  : resolve('src/generated');
const manifest = JSON.parse(await readFile('openapi/manifest.json', 'utf8'));
const mapping = JSON.parse(await readFile('openapi/resources.json', 'utf8'));
const selection = JSON.parse(await readFile('openapi/selection.json', 'utf8'));
const key = (o) => `${o.source}:${o.method}:${o.path}:${o.operationId}`;
if (
  selection.length !== 480 ||
  mapping.length !== 480 ||
  new Set(mapping.map(key)).size !== 480 ||
  new Set(selection.map(key)).size !== 480 ||
  selection.some((o) => !mapping.some((m) => key(m) === key(o)))
)
  throw new Error('Operation mapping coverage mismatch');
for (const m of mapping)
  if (
    m.plane !== (m.source === 'admin' ? 'admin' : 'app') ||
    !m.resource
      .split('.')
      .every(
        (s) =>
          /^[a-z][A-Za-z0-9]*$/.test(s) && !['constructor', 'prototype', '__proto__'].includes(s),
      )
  )
    throw new Error('Invalid public resource mapping');
const models = new Map();
const functions = new Map();
for (const input of manifest.inputs) {
  const raw = await readFile(input.snapshot, 'utf8');
  if (createHash('sha256').update(raw).digest('hex') !== input.snapshotSha256)
    throw new Error('Snapshot hash mismatch: ' + input.id);
  const model = normalizePublicModel(JSON.parse(raw), input.id);
  models.set(input.id, model);
  const inspect = (value) => {
    if (value && typeof value === 'object') {
      if (value.$ref && !value.$ref.startsWith('#/components/'))
        throw new Error('External schema reference is forbidden');
      Object.values(value).forEach(inspect);
    }
  };
  inspect(model);
  await createClient({
    input: model,
    output: { path: resolve(outputRoot, input.id), postProcess: [] },
    plugins: [
      '@hey-api/typescript',
      '@hey-api/client-fetch',
      { name: '@hey-api/sdk', auth: false, client: false, operations: 'flat' },
    ],
  });
  const sdk = await readFile(resolve(outputRoot, input.id, 'sdk.gen.ts'), 'utf8');
  functions.set(
    input.id,
    [...sdk.matchAll(/export const (\w+) = /g)].map((m) => m[1]),
  );
}

const normalize = (s) => s.replace(/[^a-z0-9]/gi, '').toLowerCase();
const pascal = (s) =>
  s
    .split('.')
    .map((x) => x[0].toUpperCase() + x.slice(1))
    .join('');
const ignoreHeaders = new Set(['idempotency-key', 'last-event-id', 'origin', 'x-qwenwork-csrf']);
const resolveSchema = (s, model) =>
  s?.$ref ? resolveSchema(model.components.schemas[s.$ref.split('/').at(-1)], model) : s;
const readOnlyPosts = new Set([
  'appPreflightManagedAgent',
  'openAPIBatchUserQuotas',
  'app-post-artifacts-accesses-batch-get',
  'app-post-artifacts-favorites-batch-get',
  'app-post-artifacts-thumbnails-batch-get',
]);
const intrinsicallyIdempotent = new Set(['appCompleteDriveDirectUpload']);
// Preserve existing calls when the service adds optional query parameters or headers.
const previousInput = new Map([
  ['list-modes', 'options'],
  ['get-sandbox-info', 'options'],
  ['consoleGetPersonalQuota', 'options'],
  ['openAPIGetIndividualQuota', 'options'],
  ['openAPIDeleteIndividualQuota', 'options'],
  ['openAPICreateConnector', 'body'],
  ['openAPIUpdateConnector', 'body'],
  ['openAPIBatchUserQuotas', 'body'],
]);
const records = [];
for (const m of mapping) {
  const model = models.get(m.source),
    item = model.paths[m.path],
    op = item[m.method.toLowerCase()];
  const fn = functions.get(m.source).find((f) => normalize(f) === normalize(m.operationId));
  if (!fn) throw new Error('Generated operation missing: ' + m.operationId);
  const stem = fn[0].toUpperCase() + fn.slice(1);
  const params = [...(item.parameters ?? []), ...(op.parameters ?? [])];
  const managed = m.path.startsWith('/api/openapi/app/v1/managed-agent/v1/');
  const defaultHeaders = managed
    ? {
        'anthropic-version': '2026-10-21',
        'anthropic-beta': 'managed-agents-2026-04-01',
      }
    : undefined;
  if (params.some((p) => p.$ref)) throw new Error('Parameter reference needs normalization');
  const path = [...m.path.matchAll(/\{([^}]+)\}/g)].map(([, name]) => {
      const p = params.find((p) => p.in === 'path' && p.name === name);
      if (!p) throw new Error(`Missing path schema: ${m.operationId}.${name}`);
      return p;
    }),
    query = params.filter((p) => p.in === 'query'),
    headers = params.filter(
      (p) =>
        p.in === 'header' &&
        !ignoreHeaders.has(p.name.toLowerCase()) &&
        !(defaultHeaders && p.name.toLowerCase() in defaultHeaders),
    );
  const idem = params.find((p) => p.in === 'header' && p.name.toLowerCase() === 'idempotency-key');
  const idempotency = idem
    ? idem.required
      ? 'required'
      : 'optional'
    : ['required', 'optional', 'none'].includes(op['x-idempotency'])
      ? op['x-idempotency']
      : 'none';
  const body = Object.entries(op.requestBody?.content ?? {})[0];
  const parts = [
    ...(body ? ['body'] : []),
    ...(query.length ? ['query'] : []),
    ...(headers.length ? ['headers'] : []),
  ];
  const mode = parts.length === 1 ? parts[0] : parts.length ? 'grouped' : 'none';
  const required =
    !!op.requestBody?.required || query.some((p) => p.required) || headers.some((p) => p.required);
  const successes = Object.entries(op.responses).filter(([s]) => /^2\d\d$/.test(s));
  const media = [...new Set(successes.flatMap(([, r]) => Object.keys(r.content ?? {})))];
  const stream = media.includes('text/event-stream');
  const responseSchema = resolveSchema(
    successes.find(([, r]) => r.content?.['application/json'])?.[1].content['application/json']
      .schema,
    model,
  );
  const properties = responseSchema?.properties ?? {};
  let pagination;
  const arrayKey = Object.keys(properties).find(
    (k) =>
      [resolveSchema(properties[k], model)?.type].flat().includes('array') &&
      ['items', 'data', 'records', 'sessions', 'children', 'results'].includes(k),
  );
  const pageTotal = ['total', 'total_items', 'total_rows'].find((key) => properties[key]);
  if (arrayKey && query.some((p) => p.name === 'page') && pageTotal)
    pagination = {
      kind: 'page',
      items: arrayKey,
      page: 'page',
      size: query.some((p) => p.name === 'page_size') ? 'page_size' : 'limit',
      total: pageTotal,
    };
  if (arrayKey && query.some((p) => p.name === 'cursor') && properties.next_cursor)
    pagination = {
      kind: 'cursor',
      items: arrayKey,
      cursor: 'cursor',
      next: 'next_cursor',
      ...(properties.has_more ? { hasMore: 'has_more' } : {}),
    };
  if (
    pagination?.kind === 'cursor' &&
    properties.total_rows &&
    query.some((p) => p.name === 'page')
  )
    pagination.pageAlternative = { page: 'page', size: 'page_size', total: 'total_rows' };
  if (arrayKey && query.some((p) => p.name === 'offset'))
    pagination = {
      kind: 'offset',
      items: arrayKey,
      offset: 'offset',
      size: 'limit',
      ...(properties.total ? { total: 'total' } : {}),
    };
  if (arrayKey && query.some((p) => p.name === 'page') && properties.next_page)
    pagination = {
      kind: 'cursor',
      items: arrayKey,
      cursor: 'page',
      next: 'next_page',
      ...(properties.has_more ? { hasMore: 'has_more' } : {}),
    };
  const nestedPage = resolveSchema(properties.page, model)?.properties;
  if (arrayKey && query.some((p) => p.name === 'page') && nestedPage?.total)
    pagination = {
      kind: 'page',
      items: arrayKey,
      page: 'page',
      size: 'page_size',
      total: 'page.total',
    };
  if (arrayKey && query.some((p) => p.name === 'page') && nestedPage?.total_size)
    pagination = {
      kind: 'page',
      items: arrayKey,
      page: 'page',
      size: 'page_size',
      responseSize: 'page.page_size',
      total: 'page.total_size',
    };
  const nestedData = resolveSchema(properties.data, model)?.properties;
  if (nestedData?.items && nestedData.total && query.some((p) => p.name === 'page'))
    pagination = {
      kind: 'page',
      items: 'data.items',
      page: 'page',
      size: 'page_size',
      total: 'data.total',
    };
  if (nestedData?.list && nestedData.total && query.some((p) => p.name === 'page'))
    pagination = {
      kind: 'page',
      items: 'data.list',
      page: 'page',
      size: 'page_size',
      responseSize: 'data.pageSize',
      total: 'data.total',
    };
  const bodyRequired = !!op.requestBody?.required;
  const legacy = previousInput.get(m.operationId);
  if (
    (legacy === 'options' && (required || idempotency !== 'none')) ||
    (legacy === 'body' &&
      (mode !== 'grouped' || !bodyRequired || query.some((p) => p.required) || headers.length))
  )
    throw new Error('Review the previous call signature for ' + m.operationId);
  const desc = {
    operationId: m.operationId,
    ...(legacy ? { previousInput: legacy } : {}),
    method: m.method,
    path: m.path,
    pathParams: path.map((p) => p.name),
    query: query.map((p) => ({
      name: p.name,
      required: !!p.required,
      style: p.style ?? 'form',
      explode: p.explode ?? true,
    })),
    headers: headers.map((p) => ({ name: p.name, required: !!p.required })),
    mode,
    parts,
    required,
    bodyRequired,
    idempotency,
    retry:
      ['GET', 'HEAD'].includes(m.method) ||
      readOnlyPosts.has(m.operationId) ||
      (idempotency !== 'none' && op['x-idempotency'] !== 'none') ||
      intrinsicallyIdempotent.has(m.operationId),
    ...(body ? { bodyMedia: body[0] } : {}),
    media,
    stream,
    ...(defaultHeaders ? { defaultHeaders } : {}),
    ...(stream && managed ? { streamProtocol: 'managed' } : {}),
    redirect: Object.keys(op.responses).some((s) => /^30[12378]$/.test(s)),
    ...(pagination ? { pagination } : {}),
  };
  records.push({
    ...m,
    fn,
    stem,
    alias: pascal(m.resource),
    desc,
    path,
    query,
    headers,
    body,
    parts,
    mode,
    required,
    bodyRequired,
  });
}
for (const plane of ['admin', 'app']) {
  const rows = records.filter((r) => r.plane === plane),
    sources = [...new Set(rows.map((r) => r.source))];
  let text = '// Generated by scripts/generate.mjs. Do not edit.\n';
  text += `import { bindOperation, bindIterator } from '../core/resources.js';\nimport type { Transport } from '../core/transport.js';\nimport type { SDKPromise, RequestOptions, NoIdempotencyOptions, IdempotentWriteOptions, StreamOptions, OpenResponse, ItemAt } from '../core/types.js';\n`;
  if (plane === 'app')
    text += `import type { SessionEventStream } from '../helpers/session-stream.js';\nimport type { ManagedAgentEventStream } from '../helpers/managed-agent-stream.js';\n`;
  for (const source of sources)
    text += `import * as ${source}Ops from './${source}/sdk.gen.js';\nimport type * as ${source}Types from './${source}/types.gen.js';\n`;
  const tree = {};
  for (const r of rows) {
    const data = `${r.source}Types.${r.stem}Data`,
      resp = r.desc.stream
        ? r.desc.streamProtocol === 'managed'
          ? 'ManagedAgentEventStream'
          : 'SessionEventStream'
        : r.desc.redirect || r.desc.media.some((x) => !x.includes('json'))
          ? 'Response'
          : r.desc.media.length
            ? `OpenResponse<${r.source}Types.${r.stem}Response>`
            : 'void';
    const paramType =
      r.mode === 'none'
        ? null
        : r.mode === 'headers'
          ? `Pick<NonNullable<${data}['headers']>, ${r.headers.map((p) => JSON.stringify(p.name)).join('|')}>`
          : r.mode === 'grouped'
            ? `{ ${r.parts.map((part) => (part === 'headers' ? `headers${r.headers.some((p) => p.required) ? '' : '?'}: Pick<NonNullable<${data}['headers']>,${r.headers.map((p) => JSON.stringify(p.name)).join('|')}>` : `${part}${part === 'body' ? (r.bodyRequired ? '' : '?') : r.query.some((p) => p.required) ? '' : '?'}: NonNullable<${data}['${part}']>`)).join('; ')} }`
            : `NonNullable<${data}['${r.mode}']>`;
    const previousBody =
      r.desc.previousInput === 'body'
        ? ` | (NonNullable<${data}['body']> & { body?: never; query?: never })`
        : '';
    if (paramType) text += `export type ${r.alias}Params = ${paramType}${previousBody};\n`;
    text += `export type ${r.alias}Response = ${resp};\n`;
    const args = r.path.map(
      (p, i) => `p${i}: NonNullable<${data}['path']>[${JSON.stringify(p.name)}]`,
    );
    const requiredOptions = r.desc.idempotency === 'required';
    const previousArgs = [...args, 'options?: NoIdempotencyOptions'];
    if (paramType)
      args.push(
        `params${r.required || requiredOptions ? '' : '?'}: ${r.alias}Params${!r.required && requiredOptions ? ' | undefined' : ''}`,
      );
    args.push(
      `options${requiredOptions ? '' : '?'}: ${r.desc.stream ? 'StreamOptions' : requiredOptions ? 'IdempotentWriteOptions' : r.desc.idempotency === 'none' ? 'NoIdempotencyOptions' : 'RequestOptions'}`,
    );
    let node = tree;
    const segments = r.resource.split('.');
    for (const seg of segments.slice(0, -1)) node = node[seg] ??= {};
    const leaf = segments.at(-1);
    if (node[leaf]) throw new Error('Resource collision: ' + r.resource);
    node[leaf] = {
      type:
        r.desc.previousInput === 'options'
          ? `{ (${previousArgs.join(', ')}): SDKPromise<${r.alias}Response>; (${args.join(', ')}): SDKPromise<${r.alias}Response> }`
          : `(${args.join(', ')}) => SDKPromise<${r.alias}Response>`,
      value: `bindOperation(core, ${JSON.stringify(r.desc)}, ${r.source}Ops.${r.fn})`,
    };
    if (r.desc.pagination && leaf === 'list')
      node.iterate = {
        type: `(${args.join(', ')}) => AsyncIterable<ItemAt<${r.alias}Response, ${JSON.stringify(r.desc.pagination.items)}>>`,
        value: `bindIterator(core, ${JSON.stringify(r.desc)}, ${r.source}Ops.${r.fn})`,
      };
  }
  const emit = (node, kind, indent = '  ') =>
    '{\n' +
    Object.entries(node)
      .map(
        ([k, v]) =>
          `${indent}${JSON.stringify(k)}: ${v.type ? v[kind] : emit(v, kind, indent + '  ')}${kind === 'type' ? ';' : ','}`,
      )
      .join('\n') +
    '\n' +
    indent.slice(2) +
    '}';
  const name = plane === 'admin' ? 'AdminResources' : 'AppResources';
  text += `export interface ${name} ${emit(tree, 'type')}\nexport function create${name}(core: Transport): ${name} {\n  return ${emit(tree, 'value')} as ${name};\n}\n`;
  await writeFile(resolve(outputRoot, `${plane}-resources.ts`), text);
}
await writeFile(
  resolve(outputRoot, 'coverage.json'),
  JSON.stringify(
    records.map(({ source, operationId, method, plane, resource, desc }) => ({
      source,
      operationId,
      method,
      path: desc.path,
      plane,
      resource,
      idempotency: desc.idempotency,
      retry: desc.retry,
      pagination: desc.pagination ?? null,
      media: desc.media,
      mockTest: `test/contract.test.mjs#${operationId}`,
      ownerRouteValidation: 'NOT_RUN',
      environmentValidation: 'NOT_RUN',
      browserLimitation: desc.redirect
        ? 'Manual redirect returns opaqueredirect; Location is hidden'
        : null,
    })),
    null,
    2,
  ) + '\n',
);
console.log('Generated 480 resource bindings and public types');
