/** Send same-origin JSON requests and preserve safe API correction hints. */
import type { ApiErrorBody } from './types';

/** Carry a server rejection without exposing transport internals to the form. */
export class ApiError extends Error {
  /** Retain the HTTP status and field hints for user-visible recovery. */
  constructor(public status: number, public body: ApiErrorBody) {
    super(body.message);
  }
}

/** Submit JSON and return typed public data or a safe retryable failure.
 * Args: path is relative to the versioned API; body is the request payload.
 * Returns: the parsed public response.
 * Raises: ApiError for server rejections and Error for transport failures.
 */
export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const base = (import.meta.env.VITE_API_BASE_URL ?? '/api/v1').replace(/\/$/, '');
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  } catch {
    throw new Error('Unable to reach Ledger. Check your connection and try again.');
  }
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error('Ledger returned an unreadable response. Try again later.');
  }
  if (!response.ok) {
    const error = data as Partial<ApiErrorBody> | null;
    throw new ApiError(response.status, {
      code: typeof error?.code === 'string' ? error.code : 'REQUEST_FAILED',
      message: typeof error?.message === 'string' ? error.message : 'Unable to complete the request. Try again.',
      fields: error?.fields && typeof error.fields === 'object' ? error.fields : {},
    });
  }
  return data as T;
}
