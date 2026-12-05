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

/** Preserve exact decimal text and case-sensitive references for posting. */
export interface PostingRequest { accountId: string; type: 'DEPOSIT' | 'WITHDRAW'; amount: string; reference: string }
/** Describe a completed journal leg in the eventual history contract. */
export interface TransactionLeg {
  id: number; accountId: string; type: 'DEPOSIT' | 'WITHDRAW' | 'TRANSFER_IN' | 'TRANSFER_OUT';
  amountCents: number; reference: string; date: string; status: 'COMPLETED'; balanceAfterCents: number;
}
/** Confirm the committed movement and updated owned snapshots. */
export interface PostingResult { reference: string; transactions: TransactionLeg[]; accounts: Account[] }

/** Move exact decimal text between two distinct server-owned accounts. */
export interface TransferRequest { sourceAccountId: string; destinationAccountId: string; amount: string; reference: string }

/** Receive bounded zero-based history in descending journal sequence. */
export interface HistoryPage { items: TransactionLeg[]; page: number; size: number; totalElements: number; totalPages: number }
