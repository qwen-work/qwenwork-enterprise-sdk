export interface RequestDiagnostic {
  operation: string;
  method: string;
  route: string;
  status?: number;
  requestId?: string;
  attempt: number;
  durationMs: number;
}
export interface CommonOptions {
  baseURL: string;
  timeout?: number;
  maxRetries?: number;
  fetch?: typeof globalThis.fetch;
  onRequest?: (event: RequestDiagnostic) => void;
}
export type AdminOptions = CommonOptions & { apiKey: string };
export type AppOptions = CommonOptions &
  (
    | { accessToken: string; tokenProvider?: never }
    | { accessToken?: never; tokenProvider: (context: { signal: AbortSignal }) => Promise<string> }
  );
export interface RequestOptions {
  signal?: AbortSignal;
  timeout?: number;
  maxRetries?: number;
  idempotencyKey?: string;
  requestId?: string;
}
export type NoIdempotencyOptions = Omit<RequestOptions, 'idempotencyKey'> & {
  idempotencyKey?: never;
};
export type IdempotentWriteOptions = RequestOptions & { idempotencyKey: string };
export interface StreamOptions extends NoIdempotencyOptions {
  lastEventId?: string;
  idleTimeout?: number;
}
export interface ResponseResult<T> {
  data: T;
  response: Response;
  requestId?: string;
}
/** Response enums are extensible; request enums retain their exact contract. */
export type OpenResponse<T> = T extends string
  ? string extends T
    ? T
    : T | (string & {})
  : T extends readonly unknown[]
    ? { [K in keyof T]: OpenResponse<T[K]> }
    : T extends object
      ? { [K in keyof T]: OpenResponse<T[K]> }
      : T;
type ValueAt<T, P extends string> = P extends `${infer K}.${infer R}`
  ? K extends keyof T
    ? ValueAt<NonNullable<T[K]>, R>
    : never
  : P extends keyof T
    ? NonNullable<T[P]>
    : never;
export type ItemAt<T, P extends string> = ValueAt<T, P> extends ReadonlyArray<infer V> ? V : never;

/** A single lazy request, shared by every await/then/withResponse call. */
export class SDKPromise<T> implements PromiseLike<T> {
  private result?: Promise<ResponseResult<T>>;
  constructor(private readonly execute: () => Promise<ResponseResult<T>>) {}
  withResponse(): Promise<ResponseResult<T>> {
    return (this.result ??= this.execute());
  }
  then<TResult1 = T, TResult2 = never>(
    fulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | null,
    rejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.withResponse()
      .then((r) => r.data)
      .then(fulfilled, rejected);
  }
  catch<TResult = never>(
    rejected: (reason: unknown) => TResult | PromiseLike<TResult>,
  ): Promise<T | TResult> {
    return this.then(undefined, rejected);
  }
  finally(callback: () => void): Promise<T> {
    return this.then((v) => v).finally(callback);
  }
  readonly [Symbol.toStringTag] = 'SDKPromise';
}

export interface WireInput {
  path?: Record<string, unknown>;
  query?: Record<string, unknown>;
  headers?: Record<string, unknown>;
  body?: unknown;
}
export interface Pagination {
  pageAlternative?: { page: string; size: string; total: string };
  kind: 'page' | 'cursor' | 'offset';
  items: string;
  page?: string;
  size?: string;
  total?: string;
  offset?: string;
  responseSize?: string;
  cursor?: string;
  next?: string;
  hasMore?: string;
}
export interface Operation {
  operationId: string;
  method: string;
  path: string;
  pathParams: string[];
  query: { name: string; required: boolean; style: string; explode: boolean }[];
  headers: { name: string; required: boolean }[];
  defaultHeaders?: Record<string, string>;
  mode: 'none' | 'body' | 'query' | 'headers' | 'grouped';
  previousInput?: 'body' | 'options';
  parts: string[];
  required: boolean;
  bodyRequired: boolean;
  idempotency: 'none' | 'optional' | 'required';
  retry: boolean;
  bodyMedia?: string;
  media: string[];
  stream: boolean;
  streamProtocol?: 'managed';
  redirect: boolean;
  pagination?: Pagination;
}
