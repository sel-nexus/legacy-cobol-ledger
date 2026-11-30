/** Bind the registration request to the versioned identity endpoint. */
import { postJson } from '../api';
import type { RegistrationRequest, User } from '../types';

/** Register an identity without creating a browser session. */
export function register(request: RegistrationRequest): Promise<User> {
  return postJson<User>('/auth/register', request);
}
