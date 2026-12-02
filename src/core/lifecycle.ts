import { APIAbortError, APITimeoutError } from './errors.js';
export function positive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0)
    throw new TypeError(`${label} must be a positive finite number`);
  return value;
}
export function retries(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new TypeError('maxRetries must be a nonnegative integer');
  return value;
}
export function deadline(timeout: number, parent?: AbortSignal) {
  const controller = new AbortController();
  const end = Date.now() + positive(timeout, 'timeout');
  const abort = () =>
    controller.abort(
      parent?.reason instanceof APITimeoutError
        ? parent.reason
        : new APIAbortError('Request cancelled'),
    );
  if (parent?.aborted) abort();
  else parent?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(
    () => controller.abort(new APITimeoutError('Request deadline exceeded')),
    timeout,
  );
  const clearTimer = () => clearTimeout(timer);
  const cleanup = () => {
    clearTimer();
    parent?.removeEventListener('abort', abort);
  };
  return { controller, end, cleanup, clearTimer };
}
export function aborted(signal: AbortSignal): void {
  if (signal.aborted)
    throw signal.reason instanceof Error ? signal.reason : new APIAbortError('Request cancelled');
}
export function cancellable<T>(promise: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener('abort', abort);
      reject(signal.reason);
    };
    Promise.resolve(promise).then(
      (v) => {
        signal.removeEventListener('abort', abort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', abort);
        reject(e);
      },
    );
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}
export async function delay(ms: number, signal: AbortSignal): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await cancellable(
      new Promise<void>((r) => {
        timer = setTimeout(r, ms);
      }),
      signal,
    );
  } finally {
    clearTimeout(timer);
  }
}
