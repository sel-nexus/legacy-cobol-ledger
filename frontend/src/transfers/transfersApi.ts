/** Submit transfers through the existing bearer-aware transport. */
import { requestJson } from '../api';
import type { PostingResult, TransferRequest } from '../types';

/** Preserve the exact pending body and UUID on every ambiguous retry. */
export function postTransfer(body: TransferRequest, key: string): Promise<PostingResult> {
  return requestJson<PostingResult>('/transfers', 'POST', body, { 'Idempotency-Key': key });
}
