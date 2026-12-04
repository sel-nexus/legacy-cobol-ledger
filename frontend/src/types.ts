/** Define the shared public registration and structured error contract. */
export interface User { id: string; name: string; email: string }
export interface RegistrationRequest { name: string; email: string; password: string }
export interface ApiErrorBody { code: string; message: string; fields: Record<string, string> }

/** Submit normalized-email credentials without changing password bytes. */
export interface LoginRequest { email: string; password: string }
/** Receive the backend-issued session and its public identity. */
export interface LoginResponse { token: string; user: User; expiresAt: string }

/** Describe a public owned account snapshot using exact integer cents. */
export interface Account {
  id: string;
  label: string;
  customerName: string;
  status: 'ACTIVE' | 'FROZEN';
  openingCents: number;
  balanceCents: number;
}
/** Keep the owned total independent of the currently filtered cards. */
export interface AccountOverview { items: Account[]; totalBalanceCents: number }

/** Submit only the display label; the server establishes ownership and opening state. */
export interface CreateAccountRequest { label: string }
