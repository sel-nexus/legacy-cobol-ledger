/** Define the shared public registration and structured error contract. */
export interface User { id: string; name: string; email: string }
export interface RegistrationRequest { name: string; email: string; password: string }
export interface ApiErrorBody { code: string; message: string; fields: Record<string, string> }
