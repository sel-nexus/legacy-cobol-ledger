/** Define the safe identity and registration contract shared by client features. */
export interface User { id: string; name: string; email: string }
export interface RegistrationRequest { name: string; email: string; password: string }
export interface ApiErrorResponse { message: string; errors: Record<string, string> }

/** Submit credentials without modifying password whitespace. */
export interface LoginRequest { email: string; password: string }
/** Receive a token issued by the backend and its safe owner. */
export interface LoginResponse { token: string; user: User }

/** Receive safe account display data with exact decimal balances and original customer provenance. */
export interface Account {
  id: string;
  name: string;
  customerId: string;
  customerName: string;
  status: 'ACTIVE' | 'FROZEN';
  balance: string;
}

/** Submit exact posting intent; retain the key for uncertain unchanged retries. */
export interface MovementRequest {
  accountId: string;
  destinationId?: string | null;
  type: 'DEPOSIT' | 'WITHDRAW' | 'TRANSFER';
  amount: string;
  reference: string;
  requestKey: string;
}
/** Receive an immutable successful journal result and snapshot balance. */
export interface Movement {
  id: string;
  accountId: string;
  destinationId?: string | null;
  type: 'DEPOSIT' | 'WITHDRAW' | 'TRANSFER';
  amount: string;
  reference: string;
  status: 'SUCCESS';
  date: string;
  createdAt: string;
  balances: Record<string, string>;
}
