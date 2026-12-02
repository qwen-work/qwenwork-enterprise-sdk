import { createAdminResources, type AdminResources } from '../generated/admin-resources.js';
import { Transport } from '../core/transport.js';
import type { AdminOptions } from '../core/types.js';

export interface QwenWorkAdmin extends AdminResources {}
export class QwenWorkAdmin {
  constructor(options: AdminOptions) {
    // Worker contexts have no window; browser API keys are still forbidden.
    if (
      typeof window !== 'undefined' ||
      typeof document !== 'undefined' ||
      'WorkerGlobalScope' in globalThis
    )
      throw new TypeError('QwenWorkAdmin is server-only');
    if (
      typeof options.apiKey !== 'string' ||
      !options.apiKey.trim() ||
      /[\r\n]/.test(options.apiKey)
    )
      throw new TypeError('apiKey is required');
    if ('accessToken' in options || 'tokenProvider' in options)
      throw new TypeError('Admin requires only apiKey authentication');
    const key = options.apiKey;
    Object.assign(this, createAdminResources(new Transport(options, async () => key)));
  }
}
export type * from '../generated/admin-resources.js';
export type {
  AdminOptions,
  IdempotentWriteOptions,
  NoIdempotencyOptions,
  RequestOptions,
} from '../core/types.js';
export * from '../core/errors.js';
export default QwenWorkAdmin;
