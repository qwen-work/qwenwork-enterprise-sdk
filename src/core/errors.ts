import { responseRequestId } from './response.js';

export interface ErrorFields {
  status?: number;
  code?: unknown;
  details?: unknown;
  requestId?: string;
  headers?: Headers;
  body?: unknown;
  cause?: unknown;
}
export class APIError extends Error {
  readonly status?: number;
  readonly code?: unknown;
  readonly details?: unknown;
  readonly requestId?: string;
  readonly headers?: Headers;
  readonly body?: unknown;
  constructor(message: string, fields: ErrorFields = {}) {
    super(message, { cause: fields.cause });
    this.name = new.target.name;
    this.status = fields.status;
    this.code = fields.code;
    this.details = fields.details;
    this.requestId = fields.requestId;
    this.headers = fields.headers;
    this.body = fields.body;
  }
}
export class AuthenticationError extends APIError {}
export class PermissionDeniedError extends APIError {}
export class NotFoundError extends APIError {}
export class ConflictError extends APIError {}
export class RateLimitError extends APIError {}
export class APIConnectionError extends APIError {}
export class APITimeoutError extends APIError {}
export class APIAbortError extends APIError {}
export class APIProtocolError extends APIError {}
export class StreamError extends APIError {}
export class UploadError extends APIError {
  constructor(
    readonly stage: 'create' | 'upload' | 'complete',
    readonly uploadSessionId: string | undefined,
    cause: unknown,
  ) {
    super(`File upload failed during ${stage}`, { cause });
  }
}
export function responseError(response: Response, body: unknown): APIError {
  const object = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const nested =
    object.error && typeof object.error === 'object'
      ? (object.error as Record<string, unknown>)
      : {};
  const Ctor =
    (
      {
        401: AuthenticationError,
        403: PermissionDeniedError,
        404: NotFoundError,
        409: ConflictError,
        429: RateLimitError,
      } as Record<number, typeof APIError>
    )[response.status] ?? APIError;
  return new Ctor(`API request failed (HTTP ${response.status})`, {
    status: response.status,
    code: object.code ?? nested.code ?? nested.type,
    details: object.details ?? object.detail ?? nested.details,
    body,
    headers: response.headers,
    requestId:
      responseRequestId(response) ??
      (typeof object.request_id === 'string' ? object.request_id : undefined),
  });
}
