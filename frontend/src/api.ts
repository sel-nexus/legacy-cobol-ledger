/** Send typed registration requests through the configured same-origin API boundary. */
import type { ApiErrorResponse, RegistrationRequest, User, LoginRequest, LoginResponse } from './types';
import { clearSession, getToken } from './identity/session';

/** Carry safe HTTP feedback and optional field-level errors to the form. */
export class ApiError extends Error {
  /** Retain the API rejection without exposing the submitted password. */
  constructor(message: string, public status: number, public errors: Record<string, string> = {}) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Register a customer; reject transport failures and malformed responses with useful feedback. */
export async function register(request: RegistrationRequest): Promise<User> {
  let response: Response;
  try {
    response = await fetch(`${(import.meta.env.VITE_API_BASE_URL ?? '/api/v1').replace(/\/$/, '')}/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request),
    });
  } catch {
    throw new ApiError('Unable to connect. Please try again.', 0);
  }
  let body: unknown;
  try { body = await response.json(); } catch {
    throw new ApiError('The service returned an unreadable response. Please try again.', response.status);
  }
  if (!response.ok) {
    const error = body as Partial<ApiErrorResponse> | null;
    throw new ApiError(typeof error?.message === 'string' ? error.message : 'Registration could not be completed.',
      response.status, error?.errors && typeof error.errors === 'object' ? error.errors : {});
  }
  const user = body as Partial<User> | null;
  if (!user || typeof user.id !== 'string' || typeof user.name !== 'string' || typeof user.email !== 'string') {
    throw new ApiError('The service returned incomplete registration details.', response.status);
  }
  return { id: user.id, name: user.name, email: user.email };
}

/** Send an API request; protected 401s clear only the rejected request's still-current token. */
export async function apiRequest(path: string, options: RequestInit = {}): Promise<unknown> {
  const publicAuth = path === '/auth/login' || path === '/auth/register';
  const token = getToken();
  const headers = new Headers(options.headers);
  if (options.body) headers.set('Content-Type', 'application/json');
  if (!publicAuth && token) headers.set('Authorization', `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(`${(import.meta.env.VITE_API_BASE_URL ?? '/api/v1').replace(/\/$/, '')}${path}`, { ...options, headers });
  } catch { throw new ApiError('Unable to connect. Please try again.', 0); }
  if (response.status === 401 && !publicAuth && token && getToken() === token) clearSession();
  if (response.status === 204 && response.ok) return undefined;
  let body: unknown;
  try { body = await response.json(); } catch {
    throw new ApiError('The service returned an unreadable response. Please try again.', response.status);
  }
  if (!response.ok) {
    const error = body as Partial<ApiErrorResponse> | null;
    throw new ApiError(typeof error?.message === 'string' ? error.message : 'Request could not be completed.',
      response.status, error?.errors && typeof error.errors === 'object' ? error.errors : {});
  }
  return body;
}
/** Validate and project a safe owner without passing unknown response fields onward. */
function safeUser(body: unknown): User {
  const user = body as Partial<User> | null;
  if (!user || typeof user.id !== 'string' || typeof user.name !== 'string' || typeof user.email !== 'string') {
    throw new ApiError('The service returned incomplete session details.', 200);
  }
  return { id: user.id, name: user.name, email: user.email };
}
/** Obtain a usable opaque backend token; do not mint or persist tokens here. */
export async function login(request: LoginRequest): Promise<LoginResponse> {
  const body = await apiRequest('/auth/login', { method: 'POST', body: JSON.stringify(request) }) as Partial<LoginResponse> | null;
  if (!body || typeof body.token !== 'string' || !/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(body.token)) {
    throw new ApiError('The service returned incomplete session details.', 200);
  }
  return { token: body.token, user: safeUser(body.user) };
}
/** Revalidate persisted browser access against the backend owner. */
export async function me(): Promise<User> { return safeUser(await apiRequest('/auth/me')); }
/** Revoke captured backend access and discard it only while still current, even on network failure. */
export async function logout(): Promise<void> {
  const token = getToken();
  try { await apiRequest('/auth/logout', { method: 'POST' }); }
  finally { if (getToken() === token) clearSession(); }
}
