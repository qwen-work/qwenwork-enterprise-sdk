import { createAppResources, type AppResources } from '../generated/app-resources.js';
import { Transport } from '../core/transport.js';
import type { AppOptions } from '../core/types.js';
import { createSessionEventStream } from '../helpers/session-stream.js';
import { ManagedAgentEventStream } from '../helpers/managed-agent-stream.js';
import { bindUpload, type UploadFile } from '../helpers/upload.js';

/**
 * `agents` and `sessions` expose the Managed Agents-compatible protocol. `native.sessions`
 * exposes QwenWork's native protocol over the same server-side session resources.
 */
export interface QwenWorkApp extends Omit<AppResources, 'drive'> {}
export class QwenWorkApp {
  readonly drive: AppResources['drive'] & { uploadFile: UploadFile };
  constructor(options: AppOptions) {
    if ('accessToken' in options === 'tokenProvider' in options || 'apiKey' in options)
      throw new TypeError('App requires exactly one accessToken or tokenProvider');
    if (
      'accessToken' in options &&
      (typeof options.accessToken !== 'string' ||
        !options.accessToken.trim() ||
        /[\r\n]/.test(options.accessToken))
    )
      throw new TypeError('accessToken is required');
    if ('tokenProvider' in options && typeof options.tokenProvider !== 'function')
      throw new TypeError('tokenProvider must be a function');
    const token = options.accessToken,
      provider = options.tokenProvider;
    const core = new Transport(
      options,
      async (signal) => (provider ? provider({ signal }) : token!),
      (response, controller, cleanup, streamOptions, operation) =>
        operation.streamProtocol === 'managed'
          ? new ManagedAgentEventStream(response, controller, cleanup, streamOptions)
          : createSessionEventStream(response, controller, cleanup, streamOptions),
    );
    const resources = createAppResources(core);
    Object.assign(this, resources);
    this.drive = Object.assign(resources.drive, {
      uploadFile: bindUpload(core, resources.drive.directUploads),
    });
  }
}
export type * from '../generated/app-resources.js';
export type {
  AppOptions,
  IdempotentWriteOptions,
  NoIdempotencyOptions,
  RequestOptions,
  StreamOptions,
} from '../core/types.js';
export { SessionEventStream } from '../helpers/session-stream.js';
export { ManagedAgentEventStream } from '../helpers/managed-agent-stream.js';
export type {
  ManagedAgentStreamFrame,
  KnownManagedAgentEvent,
} from '../helpers/managed-agent-stream.js';
export type {
  SessionStreamFrame,
  UnknownEvent,
  KnownSessionEvent,
} from '../helpers/session-stream.js';
export type { UploadFileParams, UploadedFile } from '../helpers/upload.js';
export * from '../core/errors.js';
export default QwenWorkApp;
