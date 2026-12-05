/** Persist non-secret exact money intent in this tab, isolated by server-session fingerprint. */
import type { PostingRequest, TransferRequest } from '../types';

export interface PendingIntent<T> { body: T; key: string }
type Kind = 'movement' | 'transfer';

/** Derive a storage namespace without duplicating the bearer credential. */
export async function pendingStorageKey(token: string, kind: Kind): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  return `ledger.pending.${fingerprint}.${kind}`;
}

/** Restore only well-formed exact intent; discard corrupt tab-local data. */
export function restorePending<T extends PostingRequest | TransferRequest>(scope: string, kind: Kind): PendingIntent<T> | null {
  try {
    const text = sessionStorage.getItem(scope);
    if (text === null) return null;
    const value = JSON.parse(text);
    const body = value?.body;
    const identifiers = kind === 'movement' ? [body?.accountId] : [body?.sourceAccountId, body?.destinationAccountId];
    if (typeof value?.key !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value.key) || !body
      || identifiers.some(id => typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(id))
      || typeof body.amount !== 'string' || !/^[0-9]{1,10}(\.[0-9]{1,2})?$/.test(body.amount) || !/[1-9]/.test(body.amount)
      || typeof body.reference !== 'string' || !/^[A-Za-z0-9_-]{1,24}$/.test(body.reference)
      || (kind === 'movement' ? !['DEPOSIT', 'WITHDRAW'].includes(body.type) : body.sourceAccountId === body.destinationAccountId)) {
      throw new Error('Invalid pending intent');
    }
    return value as PendingIntent<T>;
  } catch {
    try { sessionStorage.removeItem(scope); } catch { /* Tab storage may be unavailable; ignore unusable intent. */ }
    return null;
  }
}

/** Discard corrupt or resolved intent without letting storage failure obscure a confirmed outcome. */
export function clearPending(scope: string, key: string): void {
  try {
    const saved = restorePending(scope, scope.endsWith('.transfer') ? 'transfer' : 'movement');
    if (saved?.key === key) sessionStorage.removeItem(scope);
  } catch {
    // Cleanup is best-effort; preserve the confirmed outcome even when storage is unavailable.
  }
}
