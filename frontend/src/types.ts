/** Define the safe identity and registration contract shared by client features. */
export interface User { id: string; name: string; email: string }
export interface RegistrationRequest { name: string; email: string; password: string }
export interface ApiErrorResponse { message: string; errors: Record<string, string> }

/** Submit credentials without modifying password whitespace. */
export interface LoginRequest { email: string; password: string }
/** Receive a token issued by the backend and its safe owner. */
export interface LoginResponse { token: string; user: User }
