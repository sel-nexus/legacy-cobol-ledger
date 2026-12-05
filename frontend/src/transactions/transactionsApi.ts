/** Submit posting through the authenticated shared transport with an explicit retry identity. */
import { requestJson } from '../api';
import type { HistoryPage, PostingRequest, PostingResult } from '../types';

/** Retain the caller's key unchanged across ambiguous network failures. */
export function postMovement(body: PostingRequest, key: string): Promise<PostingResult> {
  return requestJson<PostingResult>('/transactions', 'POST', body, { 'Idempotency-Key': key });
}

/** Encode literal filters without changing the server's zero-based paging contract. */
export function listHistory(accountId = '', q = '', type = '', page = 0, size = 20): Promise<HistoryPage> {
  const params = new URLSearchParams({ accountId, q, type, page: String(page), size: String(size) });
  return requestJson<HistoryPage>(`/transactions?${params}`, 'GET');
}
