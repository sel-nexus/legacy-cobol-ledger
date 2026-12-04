/** Fetch owned account snapshots through the shared bearer-aware transport. */
import { requestJson } from '../api';
import type { Account, AccountOverview } from '../types';

/** Request literal search and status filters with safely encoded URL parameters. */
export function listAccounts(q = '', status = ''): Promise<AccountOverview> {
  const params = new URLSearchParams({ q, status });
  return requestJson<AccountOverview>(`/accounts?${params}`);
}

/** Read one owned account; foreign and missing identifiers share the same rejection. */
export function getAccount(id: string): Promise<Account> {
  return requestJson<Account>(`/accounts/${encodeURIComponent(id)}`);
}
