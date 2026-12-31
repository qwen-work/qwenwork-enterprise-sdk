import {
  SDKPromise,
  type Operation,
  type RequestOptions,
  type ResponseResult,
  type WireInput,
} from './types.js';
import type { Transport } from './transport.js';
import { APIProtocolError } from './errors.js';
import { safeNumbers } from './serialize.js';

// The only cast across the generated client's generic interface. Each generated
// operation still chooses its real method, URL, body and parameter placement.
type Generated = (options: Record<string, unknown>) => Promise<ResponseResult<unknown>>;
export function bindOperation(core: Transport, op: Operation, generated: unknown) {
  return (...args: unknown[]): SDKPromise<unknown> =>
    new SDKPromise(async () => {
      const count = op.pathParams.length;
      const supplied = args[count];
      if (
        op.previousInput === 'options' &&
        args.length === count + 1 &&
        supplied &&
        typeof supplied === 'object' &&
        Object.keys(supplied).every((key) =>
          ['signal', 'timeout', 'maxRetries', 'requestId', 'idempotencyKey'].includes(key),
        )
      )
        args.splice(count, 0, undefined);
      if (
        op.previousInput === 'body' &&
        supplied &&
        typeof supplied === 'object' &&
        !('body' in supplied) &&
        !('query' in supplied)
      )
        args[count] = { body: supplied };
      const params = op.mode === 'none' ? undefined : args[count];
      const options = (args[count + (op.mode === 'none' ? 0 : 1)] ?? {}) as RequestOptions;
      if (op.required && params === undefined)
        throw new TypeError('Request parameters are required');
      const input: WireInput = {
        path: Object.fromEntries(op.pathParams.map((name, i) => [name, args[i]])),
      };
      if (op.mode === 'grouped') {
        if (!params || typeof params !== 'object')
          throw new TypeError('Request parameters must be an object');
        for (const part of op.parts)
          Object.assign(input, { [part]: (params as Record<string, unknown>)[part] });
      } else if (op.mode !== 'none') Object.assign(input, { [op.mode]: params });
      if (op.bodyRequired && input.body === undefined)
        throw new TypeError('Request body is required');
      const call = (request: WireInput & { url: string }) => {
        if (request.url !== op.path) throw new APIProtocolError('Generated operation URL mismatch');
        // Generated helpers set Content-Type; transport owns actual serialization,
        // including a multipart boundary, so only caller business headers enter it.
        return core.request(
          op,
          { path: request.path, query: request.query, body: request.body, headers: input.headers },
          options,
        );
      };
      const client = { [op.method.toLowerCase()]: call, sse: { [op.method.toLowerCase()]: call } };
      return (generated as Generated)({ ...input, client, throwOnError: true });
    });
}
function at(value: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined),
      value,
    );
}
export function bindIterator(core: Transport, op: Operation, generated: unknown) {
  const request = bindOperation(core, op, generated);
  return async function* (...args: unknown[]): AsyncIterable<unknown> {
    let page = op.pagination;
    if (!page) throw new APIProtocolError('Pagination is unavailable');
    const index = op.pathParams.length,
      grouped = op.mode === 'grouped';
    const supplied = (args[index] ?? {}) as Record<string, unknown>;
    const query = { ...(grouped ? (supplied.query as Record<string, unknown>) : supplied) };
    const alternative = page.pageAlternative;
    if (
      alternative &&
      (query[alternative.page] !== undefined || query[alternative.size] !== undefined)
    ) {
      page = { kind: 'page', items: page.items, ...alternative };
    }
    const visited = new Set<unknown>();
    while (true) {
      const position =
        page.kind === 'cursor'
          ? query[page.cursor!]
          : page.kind === 'offset'
            ? (query[page.offset!] ?? 0)
            : (query[page.page!] ?? 1);
      safeNumbers(position);
      if (visited.has(position)) throw new APIProtocolError('Pagination did not advance');
      visited.add(position);
      const nextArgs = [...args];
      nextArgs[index] = grouped ? { ...supplied, query: { ...query } } : { ...query };
      const data = await request(...nextArgs);
      const raw = at(data, page.items),
        items = raw === null ? [] : raw;
      if (!Array.isArray(items)) throw new APIProtocolError('Expected a page of items');
      for (const item of items) yield item;
      if (page.kind === 'cursor') {
        if (page.hasMore) {
          const more = at(data, page.hasMore);
          if (typeof more !== 'boolean') throw new APIProtocolError('Missing pagination has_more');
          if (!more) return;
        }
        const next = at(data, page.next!);
        safeNumbers(next);
        if (next === null || next === undefined || next === '') {
          if (page.hasMore) throw new APIProtocolError('Missing continuation cursor');
          return;
        }
        if (visited.has(next)) throw new APIProtocolError('Pagination did not advance');
        query[page.cursor!] = next;
      } else {
        const total = page.total ? at(data, page.total) : undefined;
        safeNumbers(total);
        if (page.total && (typeof total !== 'number' || total < 0))
          throw new APIProtocolError('Missing pagination total');
        const size = Number(
          query[page.size!] ?? at(data, page.responseSize ?? page.size!) ?? items.length,
        );
        const offset = page.kind === 'offset' ? Number(position) : (Number(position) - 1) * size;
        if (
          !items.length ||
          (typeof total === 'number' && offset + items.length >= total) ||
          (total === undefined && items.length < size)
        )
          return;
        if (page.kind === 'offset') query[page.offset!] = offset + items.length;
        else query[page.page!] = Number(position) + 1;
      }
    }
  };
}
