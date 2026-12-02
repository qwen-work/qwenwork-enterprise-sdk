import type {
  AppResources,
  DriveDirectUploadsCompleteResponse,
} from '../generated/app-resources.js';
import type { IdempotentWriteOptions } from '../core/types.js';
import type { Transport } from '../core/transport.js';
import { APIProtocolError, UploadError } from '../core/errors.js';
import { aborted, cancellable, deadline } from '../core/lifecycle.js';

export interface UploadFileParams {
  file: Blob;
  path: string;
  mime_type?: string;
}
export type UploadedFile = DriveDirectUploadsCompleteResponse['file'];
export type UploadFile = (
  params: UploadFileParams,
  options: IdempotentWriteOptions,
) => Promise<UploadedFile>;
export function bindUpload(
  core: Transport,
  uploads: AppResources['drive']['directUploads'],
): UploadFile {
  return async ({ file, path, mime_type }, options) => {
    if (!(file instanceof Blob)) throw new TypeError('file must be a File or Blob');
    if (!path) throw new TypeError('path is required');
    if (!options?.idempotencyKey?.trim()) throw new TypeError('idempotencyKey is required');
    const life = deadline(options.timeout ?? core.timeout, options.signal),
      signal = life.controller.signal;
    let stage: 'create' | 'upload' | 'complete' = 'create',
      sessionId: string | undefined;
    const remaining = () => {
      aborted(signal);
      return Math.max(1, life.end - Date.now());
    };
    try {
      const session = await uploads.create(
        { path, size: file.size, mime_type: mime_type ?? file.type, upload_mode: 'single' },
        { ...options, signal, timeout: remaining() },
      );
      sessionId = session.session_id;
      if (!sessionId || session.upload_mode !== 'single')
        throw new APIProtocolError('Expected a single upload session');
      if (!['pending', 'completed'].includes(session.status))
        throw new APIProtocolError('Upload session is not pending or completed');
      if (session.status !== 'completed') {
        stage = 'upload';
        const upload = session.upload;
        if (!upload || !('url' in upload))
          throw new APIProtocolError('Upload session has no single-upload URL');
        const url = new URL(upload.url);
        if (url.protocol !== 'https:' || url.username || url.password || url.hash)
          throw new APIProtocolError('Upload requires an HTTPS URL without user information');
        const headers = new Headers(upload.headers);
        for (const header of [
          'authorization',
          'cookie',
          'proxy-authorization',
          'x-qwenwork-csrf',
          'x-request-id',
          'idempotency-key',
        ]) {
          if (headers.has(header))
            throw new APIProtocolError('Upload contains an unexpected business header');
        }
        aborted(signal);
        const response = await cancellable(
          core.fetch(url, {
            method: 'PUT',
            headers,
            body: file,
            credentials: 'omit',
            redirect: 'manual',
            signal,
          }),
          signal,
        );
        aborted(signal);
        await cancellable(Promise.resolve(response.body?.cancel()), signal);
        if (!response.ok)
          throw new APIProtocolError('Object upload failed', { status: response.status });
      }
      stage = 'complete';
      const completed = await uploads.complete(sessionId, {
        signal,
        timeout: remaining(),
        maxRetries: options.maxRetries,
        requestId: options.requestId,
      });
      if (!completed.file) throw new APIProtocolError('Upload completion has no registered file');
      return completed.file;
    } catch (cause) {
      throw new UploadError(stage, sessionId, cause);
    } finally {
      life.cleanup();
    }
  };
}
