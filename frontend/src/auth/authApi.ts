/** Bind identity and session operations to the versioned backend contract. */
import { postJson, requestJson } from '../api';
import type { RegistrationRequest, LoginRequest, LoginResponse, User } from '../types';

/** Register an identity without creating a browser session. */
export function register(request: RegistrationRequest): Promise<User> {
  return postJson<User>('/auth/register', request);
}
/** Obtain an opaque session from the server, never mint a client token. */
export function login(request: LoginRequest): Promise<LoginResponse> {
  return postJson<LoginResponse>('/auth/login', request);
}
/** Resolve the stored bearer session to its current public identity. */
export function me(): Promise<User> { return requestJson<User>('/auth/me'); }
/** Revoke the active session in PostgreSQL before confirming sign-out. */
export function logout(): Promise<void> { return postJson<void>('/auth/logout'); }
