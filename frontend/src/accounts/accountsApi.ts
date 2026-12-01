/** Fetch owned account snapshots through the shared bearer-aware transport. */
import { requestJson } from '../api';
import type { Account, AccountOverview, CreateAccountRequest } from '../types';

/** Request literal search and status filters with safely encoded URL parameters. */
export function listAccounts(q = '', status = ''): Promise<AccountOverview> {
  const params = new URLSearchParams({ q, status });
  return requestJson<AccountOverview>(`/accounts?${params}`);
}

/** Read one owned account; foreign and missing identifiers share the same rejection. */
export function getAccount(id: string): Promise<Account> {
  return requestJson<Account>(`/accounts/${encodeURIComponent(id)}`);
}

/** Create an owned zero-balance account through the real bearer-aware API. */
export function createAccount(body: CreateAccountRequest): Promise<Account> {
  return requestJson<Account>('/accounts', 'POST', body);
}
