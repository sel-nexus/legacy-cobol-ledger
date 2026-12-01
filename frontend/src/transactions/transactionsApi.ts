/** Submit posting through the authenticated shared transport with an explicit retry identity. */
import { requestJson } from '../api';
import type { PostingRequest, PostingResult } from '../types';

/** Retain the caller's key unchanged across ambiguous network failures. */
export function postMovement(body: PostingRequest, key: string): Promise<PostingResult> {
  return requestJson<PostingResult>('/transactions', 'POST', body, { 'Idempotency-Key': key });
}
