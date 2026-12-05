/** Send typed requests with one tab-local bearer key and safe authentication recovery. */
import type { ApiErrorBody } from './types';

export const SESSION_KEY = 'ledger.session';
export const SESSION_EXPIRED_EVENT = 'ledger:session-expired';

/** Carry only safe public correction hints to the UI. */
export class ApiError extends Error {
  /** Retain the rejection status and structured correction fields. */
  constructor(public status: number, public body: ApiErrorBody) {
    super(body.message);
  }
}

/** Send a versioned request, supporting bodyless success and durable bearer identity.
 * Raises: ApiError for rejection; Error for unreadable or unreachable responses.
 */
export async function requestJson<T>(path: string, method = 'GET', body?: unknown, customHeaders: Record<string, string> = {}): Promise<T> {
  const base = (import.meta.env.VITE_API_BASE_URL ?? '/api/v1').replace(/\/$/, '');
  const publicAuth = path === '/auth/register' || path === '/auth/login';
  const token = publicAuth ? null : sessionStorage.getItem(SESSION_KEY);
  const headers: Record<string, string> = { ...customHeaders };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Error('Unable to reach Ledger. Check your connection and try again.');
  }
  if (response.status === 401 && !publicAuth && token === sessionStorage.getItem(SESSION_KEY)) {
    sessionStorage.removeItem(SESSION_KEY);
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  if (response.status === 204 && response.ok) return undefined as T;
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

/** Submit JSON through the shared transport boundary. */
export function postJson<T>(path: string, body?: unknown): Promise<T> {
  return requestJson<T>(path, 'POST', body);
}
