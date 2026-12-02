import type { Operation, WireInput } from './types.js';

export function safeNumbers(value: unknown, seen = new Set<object>()): void {
  if (
    typeof value === 'number' &&
    (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
  )
    throw new TypeError('Numeric value is outside the safe JSON range');
  if (
    value &&
    typeof value === 'object' &&
    !(value instanceof Blob) &&
    !(value instanceof FormData)
  ) {
    if (seen.has(value)) throw new TypeError('Circular request body');
    seen.add(value);
    for (const child of Object.values(value)) safeNumbers(child, seen);
    seen.delete(value);
  }
}
export function encodeURL(base: string, op: Operation, input: WireInput): string {
  let path = op.path;
  for (const name of op.pathParams) {
    const value = input.path?.[name];
    if (value === undefined || value === null || value === '' || value === '.' || value === '..')
      throw new TypeError(`Missing or invalid path parameter ${name}`);
    safeNumbers(value);
    path = path.replace(`{${name}}`, encodeURIComponent(String(value)));
  }
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(input.query ?? {})) {
    const p = op.query.find((p) => p.name === name);
    if (!p) throw new TypeError(`Unknown query parameter ${name}`);
    if (value === undefined) continue;
    if (value === null) throw new TypeError(`Query parameter ${name} cannot be null`);
    safeNumbers(value);
    if (Array.isArray(value)) {
      if (p.explode) for (const item of value) query.append(name, String(item));
      else
        query.append(
          name,
          value.join(p.style === 'spaceDelimited' ? ' ' : p.style === 'pipeDelimited' ? '|' : ','),
        );
    } else if (typeof value === 'object') {
      if (p.style === 'deepObject' || p.explode)
        for (const [key, v] of Object.entries(value))
          query.append(p.style === 'deepObject' ? `${name}[${key}]` : key, String(v));
      else query.append(name, Object.entries(value).flat().join(','));
    } else query.append(name, String(value));
  }
  for (const p of op.query)
    if (p.required && input.query?.[p.name] === undefined)
      throw new TypeError(`Missing query parameter ${p.name}`);
  return base + path + (query.size ? '?' + query.toString() : '');
}
export function encodeBody(value: unknown, media?: string): BodyInit | undefined {
  if (value === undefined) return undefined;
  safeNumbers(value);
  if (media?.includes('json')) return JSON.stringify(value);
  if (media === 'multipart/form-data') {
    if (value instanceof FormData) return value;
    if (!value || typeof value !== 'object')
      throw new TypeError('Multipart body must be an object or FormData');
    const body = new FormData();
    for (const [key, v] of Object.entries(value))
      for (const item of Array.isArray(v) ? v : [v]) {
        if (item === undefined) continue;
        if (item instanceof Blob) body.append(key, item);
        else body.append(key, typeof item === 'object' ? JSON.stringify(item) : String(item));
      }
    return body;
  }
  if (
    typeof value === 'string' ||
    value instanceof Blob ||
    value instanceof ArrayBuffer ||
    value instanceof URLSearchParams ||
    ArrayBuffer.isView(value)
  )
    return value as BodyInit;
  throw new TypeError('Unsupported request body');
}
