import type { Event as ManagedEvent } from '../generated/managedSessions/types.gen.js';
import type { OpenResponse, StreamOptions } from '../core/types.js';
import { EventStream } from './event-stream.js';
import type { UnknownEvent } from './session-stream.js';

export interface KnownManagedAgentEvent {
  kind: 'known';
  event:
    | 'user.message'
    | 'user.interrupt'
    | 'user.custom_tool_result'
    | 'agent.custom_tool_use'
    | 'agent.message'
    | 'agent.thinking'
    | 'agent.tool_use'
    | 'agent.tool_result'
    | 'session.status_idle'
    | 'session.error';
  data: OpenResponse<ManagedEvent>;
  rawData: string;
  id?: string;
  retry?: number;
}
export type ManagedAgentStreamFrame = KnownManagedAgentEvent | UnknownEvent;

/** Durable managed events. lastEventId is an opaque batch checkpoint, not data.id.
 * EOF closes the subscription; it does not prove that the task succeeded.
 */
export class ManagedAgentEventStream extends EventStream<ManagedAgentStreamFrame> {
  constructor(
    response: Response,
    controller: AbortController,
    cleanup: () => void,
    options: StreamOptions,
  ) {
    super(response, controller, cleanup, options, {
      known: new Set([
        'user.message',
        'user.interrupt',
        'user.custom_tool_result',
        'agent.custom_tool_use',
        'agent.message',
        'agent.thinking',
        'agent.tool_use',
        'agent.tool_result',
        'session.status_idle',
        'session.error',
        'error',
      ]),
      requireDone: false,
      checkpoints: true,
    });
  }
}
