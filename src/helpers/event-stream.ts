import type { StreamOptions } from '../core/types.js';
import {
  APIAbortError,
  APIError,
  APIProtocolError,
  APITimeoutError,
  StreamError,
} from '../core/errors.js';
import { responseRequestId } from '../core/response.js';
import { aborted, cancellable, positive } from '../core/lifecycle.js';

export interface SSEFrame {
  kind: 'known' | 'unknown';
  event: string;
  data: unknown;
  rawData: string;
  id?: string;
  retry?: number;
}
export interface StreamProtocol {
  known: ReadonlySet<string>;
  requireDone: boolean;
  checkpoints?: boolean;
}

/** A single-consumer subscription. Closing it never cancels a server-side turn. */
export class EventStream<Frame extends SSEFrame> implements AsyncIterable<Frame> {
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private idle?: ReturnType<typeof setTimeout>;
  private used = false;
  private closed = false;
  private released = false;
  private readonly idleTimeout: number;
  private readonly abortListener: () => void;
  lastEventId?: string;
  constructor(
    private readonly response: Response,
    private readonly controller: AbortController,
    private readonly cleanup: () => void,
    options: StreamOptions,
    private readonly protocol: StreamProtocol,
  ) {
    if (!response.body) throw new APIProtocolError('Event stream has no body');
    this.reader = response.body.getReader();
    this.lastEventId = options.lastEventId;
    this.idleTimeout = positive(options.idleTimeout ?? 120_000, 'idleTimeout');
    this.abortListener = () => {
      this.release();
      void this.reader
        .cancel()
        .then(() => this.reader.releaseLock())
        .catch(() => {});
    };
    controller.signal.addEventListener('abort', this.abortListener, { once: true });
    this.heartbeat();
  }
  private heartbeat(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(
      () => this.controller.abort(new APITimeoutError('Event stream idle timeout')),
      this.idleTimeout,
    );
  }
  private release(): void {
    if (this.released) return;
    this.released = true;
    clearTimeout(this.idle);
    this.cleanup();
    this.controller.signal.removeEventListener('abort', this.abortListener);
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.release();
    this.controller.abort(new APIAbortError('Subscription closed'));
    await this.reader.cancel().catch(() => {});
    this.reader.releaseLock();
  }
  async *[Symbol.asyncIterator](): AsyncIterator<Frame> {
    if (this.used) throw new TypeError('An event stream can be consumed only once');
    this.used = true;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let buffer = '',
      event = '',
      data: string[] = [],
      id: string | undefined,
      retry: number | undefined,
      terminal = false;
    const known = this.protocol.known;
    const dispatch = (): Frame | undefined => {
      if (!data.length) {
        // Managed streams send batch checkpoints as standalone id/comment frames.
        // Commit only after a complete frame, never on a partial network chunk.
        if (this.protocol.checkpoints && id !== undefined) this.lastEventId = id;
        event = '';
        id = undefined;
        retry = undefined;
        return;
      }
      const name = event || 'message',
        rawData = data.join('\n');
      let parsed: unknown = rawData;
      try {
        parsed = JSON.parse(rawData);
      } catch (cause) {
        if (known.has(name))
          throw new APIProtocolError('Invalid JSON in a known SSE event', {
            cause,
            requestId: responseRequestId(this.response),
          });
      }
      if (known.has(name) && (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)))
        throw new APIProtocolError('Expected an SSE object');
      if (id !== undefined) this.lastEventId = id;
      const frame = {
        kind: known.has(name) ? 'known' : 'unknown',
        event: name,
        data: parsed,
        rawData,
        ...(id !== undefined ? { id } : {}),
        ...(retry !== undefined ? { retry } : {}),
      } as Frame;
      event = '';
      data = [];
      id = undefined;
      retry = undefined;
      if (name === 'error') {
        const error = parsed as Record<string, unknown>;
        const nested =
          error.error && typeof error.error === 'object'
            ? (error.error as Record<string, unknown>)
            : {};
        throw new StreamError('Event subscription failed', {
          code: error.code ?? nested.code ?? nested.type,
          details: parsed,
          body: parsed,
          requestId: responseRequestId(this.response),
        });
      }
      if (this.protocol.requireDone && name === 'done') terminal = true;
      return frame;
    };
    try {
      while (!this.closed && !terminal) {
        aborted(this.controller.signal);
        const chunk = await cancellable(this.reader.read(), this.controller.signal);
        if (this.closed) return;
        try {
          if (chunk.done) buffer += decoder.decode();
          else {
            this.heartbeat();
            buffer += decoder.decode(chunk.value, { stream: true });
          }
        } catch (cause) {
          throw new APIProtocolError('Invalid UTF-8 event stream', { cause });
        }
        while (true) {
          const match = /[\r\n]/.exec(buffer);
          if (!match) break;
          const i = match.index;
          if (buffer[i] === '\r' && i === buffer.length - 1 && !chunk.done) break;
          const line = buffer.slice(0, i);
          buffer = buffer.slice(i + (buffer[i] === '\r' && buffer[i + 1] === '\n' ? 2 : 1));
          if (line === '') {
            const frame = dispatch();
            if (frame) yield frame;
            if (terminal) return;
            continue;
          }
          if (line.startsWith(':')) continue;
          const colon = line.indexOf(':'),
            field = colon < 0 ? line : line.slice(0, colon);
          let value = colon < 0 ? '' : line.slice(colon + 1);
          if (value.startsWith(' ')) value = value.slice(1);
          if (field === 'event') event = value;
          else if (field === 'data') data.push(value);
          else if (field === 'id' && !value.includes('\0')) id = value;
          else if (field === 'retry' && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)))
            retry = Number(value);
        }
        if (chunk.done && !terminal) {
          if (
            this.protocol.requireDone ||
            buffer.length ||
            data.length ||
            event ||
            id !== undefined
          )
            throw new StreamError(
              this.protocol.requireDone
                ? 'Event stream ended before a done frame'
                : 'Event stream ended in an incomplete frame',
              {
                requestId: responseRequestId(this.response),
              },
            );
          return;
        }
      }
    } catch (error) {
      if (!this.closed) {
        aborted(this.controller.signal);
        if (error instanceof APIError) throw error;
        throw new StreamError('Event stream interrupted', {
          cause: error,
          requestId: responseRequestId(this.response),
        });
      }
    } finally {
      await this.close();
      this.reader.releaseLock();
    }
  }
}
