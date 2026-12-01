/** Define the safe identity and registration contract shared by client features. */
export interface User { id: string; name: string; email: string }
export interface RegistrationRequest { name: string; email: string; password: string }
export interface ApiErrorResponse { message: string; errors: Record<string, string> }
