/** Define the shared public registration and structured error contract. */
export interface User { id: string; name: string; email: string }
export interface RegistrationRequest { name: string; email: string; password: string }
export interface ApiErrorBody { code: string; message: string; fields: Record<string, string> }

/** Submit normalized-email credentials without changing password bytes. */
export interface LoginRequest { email: string; password: string }
/** Receive the backend-issued session and its public identity. */
export interface LoginResponse { token: string; user: User; expiresAt: string }
