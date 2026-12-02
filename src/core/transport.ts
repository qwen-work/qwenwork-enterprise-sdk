import type {
  CommonOptions,
  Operation,
  RequestOptions,
  StreamOptions,
  WireInput,
  ResponseResult,
} from './types.js';
import { APIConnectionError, APIError, APIProtocolError, responseError } from './errors.js';
import { responseRequestId } from './response.js';
import { aborted, cancellable, deadline, delay, positive, retries } from './lifecycle.js';
import { encodeBody, encodeURL } from './serialize.js';

type StreamFactory = (
  response: Response,
  controller: AbortController,
  cleanup: () => void,
  options: StreamOptions,
  operation: Operation,
) => unknown;
const transient = new Set([408, 429, 502, 503, 504]);
function origin(value: string): string {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/')
    throw new TypeError('baseURL must be an origin without credentials, path, query or fragment');
  if (
    url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
    throw new TypeError('baseURL requires HTTPS (HTTP is allowed only on loopback)');
  return url.origin;
}
async function readText(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader(),
    decoder = new TextDecoder();
  let text = '';
  const cancel = () => {
    void reader.cancel().catch(() => {});
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      aborted(signal);
      const item = await cancellable(reader.read(), signal);
      aborted(signal);
      if (item.done) return text + decoder.decode();
      text += decoder.decode(item.value, { stream: true });
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    reader.releaseLock();
  }
}
export class Transport {
  readonly baseURL: string;
  readonly timeout: number;
  readonly maxRetries: number;
  readonly fetch: typeof globalThis.fetch;
  private readonly diagnostic?: CommonOptions['onRequest'];
  constructor(
    options: CommonOptions,
    private readonly credential: (signal: AbortSignal) => Promise<string>,
    private readonly streamFactory?: StreamFactory,
  ) {
    this.baseURL = origin(options.baseURL);
    this.timeout = positive(options.timeout ?? 30_000, 'timeout');
    this.maxRetries = retries(options.maxRetries ?? 2);
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== 'function') throw new TypeError('fetch is required');
    // Window.fetch checks its receiver. Calling it as this.fetch would bind it
    // to the Transport instance and fail in browsers before any HTTP request.
    this.fetch = fetchImpl.bind(globalThis);
    this.diagnostic = options.onRequest;
  }
  async request<T>(
    op: Operation,
    input: WireInput,
    options: RequestOptions & Pick<StreamOptions, 'lastEventId' | 'idleTimeout'> = {},
  ): Promise<ResponseResult<T>> {
    const maxRetries = retries(options.maxRetries ?? this.maxRetries),
      timeout = positive(options.timeout ?? this.timeout, 'timeout');
    if (op.idempotency === 'required' && !options.idempotencyKey?.trim())
      throw new TypeError('idempotencyKey is required');
    if (op.idempotency === 'none' && options.idempotencyKey !== undefined)
      throw new TypeError('This operation does not support idempotencyKey');
    if (
      options.idempotencyKey !== undefined &&
      (!options.idempotencyKey.trim() || /[\r\n]/.test(options.idempotencyKey))
    )
      throw new TypeError('Invalid idempotencyKey');
    const url = encodeURL(this.baseURL, op, input),
      body = encodeBody(input.body, op.bodyMedia);
    const headers = new Headers(op.defaultHeaders);
    if (op.bodyMedia && !(body instanceof FormData)) headers.set('content-type', op.bodyMedia);
    headers.set('accept', op.stream ? 'text/event-stream' : op.media.join(', ') || '*/*');
    for (const [name, value] of Object.entries(input.headers ?? {})) {
      if (!op.headers.some((p) => p.name.toLowerCase() === name.toLowerCase()))
        throw new TypeError(`Unsupported header ${name}`);
      if (value !== undefined) headers.set(name, String(value));
    }
    for (const p of op.headers)
      if (p.required && !headers.has(p.name)) throw new TypeError(`Missing header ${p.name}`);
    if (options.idempotencyKey) headers.set('idempotency-key', options.idempotencyKey);
    if (options.requestId) headers.set('x-request-id', options.requestId);
    if (op.stream) {
      positive(options.idleTimeout ?? 120_000, 'idleTimeout');
      if (options.lastEventId !== undefined) {
        if (op.streamProtocol === 'managed') {
          if (!options.lastEventId || /[\r\n]/.test(options.lastEventId))
            throw new TypeError('lastEventId must be a nonempty checkpoint without newlines');
        } else if (!/^\d+$/.test(options.lastEventId))
          throw new TypeError('lastEventId must be a decimal string');
        if (
          op.streamProtocol !== 'managed' &&
          input.query?.cursor !== undefined &&
          BigInt(String(input.query.cursor)) !== BigInt(options.lastEventId)
        )
          throw new TypeError('cursor and lastEventId must agree');
        headers.set('last-event-id', options.lastEventId);
      }
    }
    const life = deadline(timeout, options.signal),
      signal = life.controller.signal;
    let handedOff = false;
    try {
      aborted(signal);
      const token = await cancellable(this.credential(signal), signal);
      aborted(signal);
      if (typeof token !== 'string' || !token.trim() || /[\r\n]/.test(token))
        throw new TypeError('Credential provider must return a nonempty token');
      headers.set('authorization', 'Bearer ' + token);
      for (let attempt = 1; ; attempt++) {
        aborted(signal);
        const start = Date.now();
        let response: Response | undefined;
        let failure: unknown;
        try {
          response = await cancellable(
            this.fetch(url, {
              method: op.method,
              headers,
              body,
              signal,
              credentials: 'omit',
              redirect: 'manual',
            }),
            signal,
          );
          aborted(signal);
          const requestId = responseRequestId(response);
          if (
            op.redirect &&
            (response.type === 'opaqueredirect' ||
              (response.status >= 300 && response.status < 400))
          )
            return { data: response as T, response, requestId };
          if (!response.ok) {
            const text = await readText(response, signal);
            let data: unknown = text;
            try {
              data = JSON.parse(text);
            } catch {
              /* Gateway errors need not be JSON. */
            }
            throw responseError(response, data);
          }
          if (op.stream) {
            if (
              !response.headers
                .get('content-type')
                ?.toLowerCase()
                .startsWith('text/event-stream') ||
              !this.streamFactory
            ) {
              void response.body?.cancel().catch(() => {});
              throw new APIProtocolError('Expected an event stream', { requestId });
            }
            life.clearTimer();
            const data = this.streamFactory(
              response,
              life.controller,
              life.cleanup,
              op.streamProtocol === 'managed' && typeof input.query?.page === 'string'
                ? { ...(options as StreamOptions), lastEventId: input.query.page }
                : (options as StreamOptions),
              op,
            ) as T;
            handedOff = true;
            return { data, response, requestId };
          }
          if (response.status === 204 || op.method === 'HEAD')
            return { data: undefined as T, response, requestId };
          if (op.media.some((m) => !m.includes('json'))) {
            const original = response,
              reader = original.body?.getReader();
            let stop = () => {};
            const cleanup = () => {
              life.cleanup();
              signal.removeEventListener('abort', stop);
            };
            const stream = reader
              ? new ReadableStream<Uint8Array>({
                  start(controller) {
                    stop = () => {
                      cleanup();
                      controller.error(signal.reason);
                      void reader.cancel().catch(() => {});
                    };
                    signal.addEventListener('abort', stop, { once: true });
                  },
                  async pull(controller) {
                    try {
                      const item = await cancellable(reader.read(), signal);
                      if (item.done) {
                        cleanup();
                        controller.close();
                      } else controller.enqueue(item.value);
                    } catch (e) {
                      cleanup();
                      void reader.cancel().catch(() => {});
                      try {
                        controller.error(e);
                      } catch {
                        /* Already aborted. */
                      }
                    }
                  },
                  async cancel(reason) {
                    cleanup();
                    life.controller.abort();
                    await reader.cancel(reason);
                  },
                })
              : null;
            response = new Response(stream, {
              status: original.status,
              statusText: original.statusText,
              headers: original.headers,
            });
            handedOff = !!reader;
            return { data: response as T, response, requestId };
          }
          const contentType = response.headers.get('content-type') ?? '';
          if (!/(?:application\/json|\+json)(?:;|$)/i.test(contentType)) {
            void response.body?.cancel().catch(() => {});
            throw new APIProtocolError('Expected a JSON response', {
              status: response.status,
              requestId,
            });
          }
          const text = await readText(response, signal);
          let data: T;
          try {
            data = JSON.parse(text) as T;
          } catch (cause) {
            throw new APIProtocolError('Invalid JSON response', {
              status: response.status,
              requestId,
              cause,
            });
          }
          return { data, response, requestId };
        } catch (error) {
          aborted(signal);
          failure =
            error instanceof APIError
              ? error
              : new APIConnectionError('API connection failed', { cause: error });
        } finally {
          try {
            this.diagnostic?.({
              operation: op.operationId,
              method: op.method,
              route: op.path,
              status: response?.status,
              requestId: response ? responseRequestId(response) : undefined,
              attempt,
              durationMs: Date.now() - start,
            });
          } catch {
            /* Diagnostics never change request behavior. */
          }
        }
        const canRetry =
          op.retry &&
          (op.idempotency !== 'optional' ||
            !!options.idempotencyKey ||
            ['GET', 'HEAD'].includes(op.method));
        if (
          !canRetry ||
          attempt > maxRetries ||
          !(
            failure instanceof APIConnectionError ||
            (failure instanceof APIError && transient.has(failure.status ?? 0))
          )
        )
          throw failure;
        let wait = Math.random() * Math.min(500 * 2 ** (attempt - 1), 8000);
        const retryAfter = response?.headers.get('retry-after');
        if (retryAfter) {
          const parsed = /^\d+(?:\.\d+)?$/.test(retryAfter)
            ? Number(retryAfter) * 1000
            : Date.parse(retryAfter) - Date.now();
          if (Number.isFinite(parsed) && parsed >= 0) wait = Math.max(wait, parsed);
        }
        if (wait >= life.end - Date.now()) throw failure;
        await delay(wait, signal);
      }
    } finally {
      if (!handedOff) life.cleanup();
    }
  }
}
