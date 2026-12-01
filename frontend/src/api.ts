/** Send typed registration requests through the configured same-origin API boundary. */
import type { ApiErrorResponse, RegistrationRequest, User } from './types';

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
