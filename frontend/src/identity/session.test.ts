/** Verify tab storage and real session-client behavior at the network boundary. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, getToken, setToken, subscribeSession } from './session';
import { apiRequest, login, logout, me } from '../api';

const token = 'A'.repeat(43);
const owner = { id: 'owner-id', name: 'Ada Customer', email: 'ada@example.com' };
const credentials = { email: owner.email, password: '  correct password 123  ' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });
afterEach(() => { sessionStorage.clear(); localStorage.clear(); });

describe('tab session storage', () => {
  it('stores only the bearer token in sessionStorage, not localStorage or a user object', () => {
    expect(getToken()).toBeNull();
    setToken(token);
    expect(getToken()).toBe(token);
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem('ledger.session')).toBe(token);
    expect(localStorage.length).toBe(0);
  });

  it('notifies subscribers after replacement and clearing, and removes unsubscribed listeners', () => {
    const observed: (string | null)[] = [];
    const unsubscribe = subscribeSession(() => observed.push(getToken()));
    setToken(token);
    clearSession();
    expect(observed).toEqual([token, null]);
    unsubscribe();
    setToken('B'.repeat(42) + 'A');
    expect(observed).toEqual([token, null]);
  });

  it('clears only session authority and preserves unrelated browser settings', () => {
    sessionStorage.setItem('view-preference', 'compact');
    localStorage.setItem('theme', 'light');
    setToken(token);
    clearSession();
    clearSession();
    expect(getToken()).toBeNull();
    expect(sessionStorage.getItem('view-preference')).toBe('compact');
    expect(localStorage.getItem('theme')).toBe('light');
  });
});

describe('session API client', () => {
  it.each(['success', 'offline', 'server', 'unauthorized'])('preserves replacement access when an old logout completes: %s', async outcome => {
    setToken(token);
    let resolve!: (response: Response) => void;
    let reject!: (failure: Error) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>((done, fail) => {
      resolve = done;
      reject = fail;
    }));
    const pending = outcome === 'success' ? expect(logout()).resolves.toBeUndefined()
      : expect(logout()).rejects.toMatchObject({ status: outcome === 'offline' ? 0 : outcome === 'server' ? 503 : 401 });
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer ' + token);
    const newer = 'B'.repeat(42) + 'A';
    setToken(newer);
    const observed: (string | null)[] = [];
    const unsubscribe = subscribeSession(() => observed.push(getToken()));
    try {
      if (outcome === 'offline') reject(new TypeError('offline'));
      else resolve(outcome === 'success' ? new Response(null, { status: 204 })
        : json({ message: 'Revocation unavailable' }, outcome === 'server' ? 503 : 401));
      await pending;
      expect(getToken()).toBe(newer);
      expect(observed).toEqual([]);
    } finally { unsubscribe(); }
  });

  it.each(['json', 'unreadable'])('preserves a newer login when an old request returns 401 with a %s body', async format => {
    setToken(token);
    let resolve!: (response: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(done => { resolve = done; }));
    const pending = expect(me()).rejects.toMatchObject({ status: 401 });
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer ' + token);
    const newer = 'B'.repeat(42) + 'A';
    setToken(newer);
    const observed: (string | null)[] = [];
    const unsubscribe = subscribeSession(() => observed.push(getToken()));
    try {
      resolve(format === 'json' ? json({ message: 'Session expired' }, 401) : new Response('gateway failure', { status: 401 }));
      await pending;
      expect(getToken()).toBe(newer);
      expect(observed).toEqual([]);
    } finally { unsubscribe(); }
  });

  it('does not clear a login established after an anonymous request began', async () => {
    let resolve!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(done => { resolve = done; }));
    const pending = expect(apiRequest('/accounts')).rejects.toMatchObject({ status: 401 });
    setToken(token);
    resolve(json({ message: 'Sign in required' }, 401));
    await pending;
    expect(getToken()).toBe(token);
  });

  it('returns a backend token and safe owner without persisting it or trimming credentials', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ token, user: { ...owner, passwordHash: 'private' } }));
    expect(await login(credentials)).toEqual({ token, user: owner });
    expect(getToken()).toBeNull();
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('/api/v1/auth/login');
    expect(options?.method).toBe('POST');
    expect(options?.body).toBe(JSON.stringify(credentials));
    expect(new Headers(options?.headers).get('Content-Type')).toBe('application/json');
    expect(new Headers(options?.headers).has('Authorization')).toBe(false);
  });

  it.each(['/auth/login', '/auth/register'])('does not attach or clear an existing session for public rejection at %s', async path => {
    setToken(token);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ message: 'Invalid credentials' }, 401));
    await expect(apiRequest(path, { method: 'POST', body: '{}' })).rejects.toMatchObject({ status: 401 });
    expect(getToken()).toBe(token);
    expect(new Headers(fetch.mock.calls[0][1]?.headers).has('Authorization')).toBe(false);
  });

  it.each([null, {}, { token: 'short', user: owner }, { token: 'A'.repeat(42) + 'B', user: owner },
    { token, user: null }, { token, user: { id: 'id', email: owner.email } }])(
    'rejects incomplete or noncanonical login responses without persisting access: %j', async body => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(body));
      await expect(login(credentials)).rejects.toThrow('incomplete session details');
      expect(getToken()).toBeNull();
    });

  it('revalidates the safe owner with the current bearer token', async () => {
    setToken(token);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ...owner, passwordHash: 'private' }));
    expect(await me()).toEqual(owner);
    expect(fetch.mock.calls[0][0]).toBe('/api/v1/auth/me');
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer ' + token);
  });

  it('rejects an incomplete owner rather than displaying invented identity', async () => {
    setToken(token);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ id: 'owner-id' }));
    await expect(me()).rejects.toThrow('incomplete session details');
    expect(getToken()).toBe(token);
  });

  it.each(['json', 'unreadable'])('clears and announces a protected 401 even with a %s body', async format => {
    setToken(token);
    const observed: (string | null)[] = [];
    const unsubscribe = subscribeSession(() => observed.push(getToken()));
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(format === 'json'
      ? json({ message: 'Session expired' }, 401) : new Response('gateway failure', { status: 401 }));
    try {
      await expect(me()).rejects.toMatchObject({ status: 401 });
      expect(getToken()).toBeNull();
      expect(observed).toEqual([null]);
    } finally { unsubscribe(); }
  });

  it('preserves session authority on a retryable transport failure', async () => {
    setToken(token);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    await expect(me()).rejects.toMatchObject({ status: 0, message: 'Unable to connect. Please try again.' });
    expect(getToken()).toBe(token);
  });

  it('preserves session authority on a non-authentication server rejection', async () => {
    setToken(token);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ message: 'Service unavailable' }, 503));
    await expect(me()).rejects.toMatchObject({ status: 503, message: 'Service unavailable' });
    expect(getToken()).toBe(token);
  });

  it('posts revocation with bearer access and accepts the empty 204 before clearing the tab', async () => {
    setToken(token);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }));
    await expect(logout()).resolves.toBeUndefined();
    expect(fetch.mock.calls[0][0]).toBe('/api/v1/auth/logout');
    expect(fetch.mock.calls[0][1]?.method).toBe('POST');
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer ' + token);
    expect(getToken()).toBeNull();
  });

  it.each(['offline', 'server'])('clears browser access even when remote revocation fails: %s', async failure => {
    setToken(token);
    const fetch = vi.spyOn(globalThis, 'fetch');
    if (failure === 'offline') fetch.mockRejectedValue(new TypeError('offline'));
    else fetch.mockResolvedValue(json({ message: 'Revocation unavailable' }, 503));
    await expect(logout()).rejects.toMatchObject({ status: failure === 'offline' ? 0 : 503 });
    expect(getToken()).toBeNull();
  });
});
