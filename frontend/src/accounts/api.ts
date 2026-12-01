/** Validate exact account DTOs at the network boundary before displaying balances. */
import { apiRequest, ApiError } from '../api';
import type { Account } from '../types';

/** Retrieve only the server-filtered owner's accounts and discard unknown fields. */
export async function listAccounts(query = '', status = ''): Promise<Account[]> {
  const params = new URLSearchParams();
  if (query) params.set('query', query);
  if (status) params.set('status', status);
  const body = await apiRequest(`/accounts${params.size ? `?${params}` : ''}`) as { items?: unknown } | null;
  if (!body || !Array.isArray(body.items)) throw new ApiError('The service returned incomplete account details.', 200);
  const ids = new Set<string>();
  return body.items.map((item: unknown) => {
    const account = item as Partial<Account> | null;
    if (!account || typeof account.id !== 'string' || !account.id || ids.has(account.id) ||
      typeof account.name !== 'string' || !account.name.trim() || typeof account.customerId !== 'string' ||
      typeof account.customerName !== 'string' || !account.customerName.trim() ||
      (account.status !== 'ACTIVE' && account.status !== 'FROZEN') ||
      typeof account.balance !== 'string' || !/^[0-9]{1,10}\.[0-9]{2}$/.test(account.balance)) {
      throw new ApiError('The service returned incomplete account details.', 200);
    }
    ids.add(account.id);
    return { id: account.id, name: account.name, customerId: account.customerId,
      customerName: account.customerName, status: account.status, balance: account.balance };
  });
}

/** Create with a name only and validate the returned safe account through the existing DTO boundary. */
export async function createAccount(name: string): Promise<Account> {
  const body = await apiRequest('/accounts', { method: 'POST', body: JSON.stringify({ name }) });
  const account = body as Partial<Account> | null;
  if (!account || typeof account.id !== 'string' || !account.id ||
    typeof account.name !== 'string' || !account.name.trim() || typeof account.customerId !== 'string' ||
    typeof account.customerName !== 'string' || !account.customerName.trim() ||
    account.status !== 'ACTIVE' || account.balance !== '0.00') {
    throw new ApiError('The service returned incomplete account creation details. Check your accounts before trying again.', 201);
  }
  return { id: account.id, name: account.name, customerId: account.customerId,
    customerName: account.customerName, status: account.status, balance: account.balance };
}

/** Sum decimal strings in integer cents without binary floating-point arithmetic. */
export function totalBalance(accounts: Account[]): string {
  const cents = accounts.reduce((total, account) => total + BigInt(account.balance.replace('.', '')), 0n);
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, '0')}`;
}
