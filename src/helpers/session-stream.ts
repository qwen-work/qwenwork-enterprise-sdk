import type { StreamEventsResponse } from '../generated/sessions/types.gen.js';
import type { OpenResponse, StreamOptions } from '../core/types.js';
import { EventStream, type SSEFrame } from './event-stream.js';

type Frame<T> = T extends { event: string; data: unknown }
  ? Omit<T, 'id' | 'data'> & {
      kind: 'known';
      id?: string;
      data: OpenResponse<T['data']>;
      rawData: string;
    }
  : never;
export type KnownSessionEvent = Frame<StreamEventsResponse[number]>;
export interface UnknownEvent extends SSEFrame {
  kind: 'unknown';
}
export type SessionStreamFrame = KnownSessionEvent | UnknownEvent;

/** Native APP subscription; closing it never cancels a server-side turn. */
export class SessionEventStream extends EventStream<SessionStreamFrame> {
  constructor(
    response: Response,
    controller: AbortController,
    cleanup: () => void,
    options: StreamOptions,
  ) {
    super(response, controller, cleanup, options, {
      known: new Set(['session_event', 'session_status', 'content_blocked', 'done', 'error']),
      requireDone: true,
    });
  }
}
export const createSessionEventStream = (
  response: Response,
  controller: AbortController,
  cleanup: () => void,
  options: StreamOptions,
): SessionEventStream => new SessionEventStream(response, controller, cleanup, options);
