/** Keep one backend-issued bearer token per browser tab; never persist identity as authority. */
const key = 'ledger.session';
const changed = 'ledger-session-changed';
/** Read the current tab token. */
export function getToken(): string | null { return sessionStorage.getItem(key); }
/** Replace the current token only after a validated backend login response. */
export function setToken(token: string): void {
  sessionStorage.setItem(key, token);
  window.dispatchEvent(new Event(changed));
}
/** Remove browser access and notify mounted private views immediately. */
export function clearSession(): void {
  sessionStorage.removeItem(key);
  window.dispatchEvent(new Event(changed));
}
/** Subscribe to changes without retaining listeners after unmount. */
export function subscribeSession(listener: () => void): () => void {
  window.addEventListener(changed, listener);
  return () => window.removeEventListener(changed, listener);
}
