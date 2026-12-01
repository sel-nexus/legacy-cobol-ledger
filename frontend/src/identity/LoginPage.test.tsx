/** Test login and private routing through the real client with network-boundary responses. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { clearSession, getToken, setToken } from './session';

const token = 'A'.repeat(43);
const owner = { id: 'owner-id', name: 'Ada Customer', email: 'ada@example.com' };
const password = '  correct password 123  ';
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => { sessionStorage.clear(); window.history.replaceState({}, '', '/login'); });
afterEach(() => { vi.unstubAllEnvs(); sessionStorage.clear(); window.history.replaceState({}, '', '/'); });

function setup(path = '/login') {
  window.history.replaceState({}, '', path);
  render(<App />);
  return userEvent.setup();
}

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Email', { exact: true }), owner.email);
  await user.type(screen.getByLabelText('Password', { exact: true }), password);
}

describe('LoginPage', () => {
  it('shows exact seeded credentials and scenarios without pre-filling or submitting credentials', () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    setup();
    expect(screen.getByRole('heading', { name: 'Try the demonstration' })).toBeVisible();
    expect(screen.getByText('demo@ledger.example', { exact: true })).toBeVisible();
    expect(screen.getByText('LedgerDemo!2026', { exact: true })).toBeVisible();
    expect(screen.getByText(/deposit 250.00 and withdraw 100.00/)).toBeVisible();
    expect(screen.getByText(/A1004 is frozen/)).toBeVisible();
    expect(screen.getByText(/independent zero-balance account/)).toBeVisible();
    expect(screen.getByLabelText('Email', { exact: true })).toHaveValue('');
    expect(screen.getByLabelText('Password', { exact: true })).toHaveValue('');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses configured public demo hints rather than misleading defaults', () => {
    vi.stubEnv('VITE_DEMO_EMAIL', 'custom@ledger.example');
    vi.stubEnv('VITE_DEMO_PASSWORD', 'CustomDemo!2026');
    setup();
    expect(screen.getByText('custom@ledger.example', { exact: true })).toBeVisible();
    expect(screen.getByText('CustomDemo!2026', { exact: true })).toBeVisible();
    expect(screen.queryByText('demo@ledger.example', { exact: true })).not.toBeInTheDocument();
  });

  it('allows deployments without public demo credentials to hide the entire hint panel', () => {
    vi.stubEnv('VITE_DEMO_ENABLED', 'false');
    setup();
    expect(screen.queryByRole('heading', { name: 'Try the demonstration' })).not.toBeInTheDocument();
    expect(screen.queryByText('LedgerDemo!2026', { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });

  it('associates missing-field errors and never sends invalid credentials', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Email is required')).toBeVisible();
    expect(screen.getByText('Password must be 12–128 characters')).toBeVisible();
    expect(screen.getByLabelText('Email', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Email', { exact: true })).toHaveAttribute('aria-describedby', 'login-email-error');
    expect(screen.getByLabelText('Password', { exact: true })).toHaveAttribute('aria-describedby', 'login-password-error');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['short', '            '])('rejects malformed email and invalid password before network access: %j', async invalidPassword => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const user = setup();
    await user.type(screen.getByLabelText('Email', { exact: true }), 'bad-email');
    await user.type(screen.getByLabelText('Password', { exact: true }), invalidPassword);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter a valid email address')).toBeVisible();
    expect(screen.getByText('Password must be 12–128 characters')).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stores issued access, preserves password whitespace and displays only the verified backend owner', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ token, user: { ...owner, name: 'Unverified login name' } }))
      .mockResolvedValueOnce(json(owner))
      .mockResolvedValueOnce(json({ items: [] }))
      // Preserve login/account fixtures; satisfy only the new dashboard activity GET.
      .mockResolvedValueOnce(json({ items: [], total: 0, page: 0, size: 5 }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Welcome, Ada Customer.' })).toBeVisible();
    expect(screen.getByText(owner.email)).toBeVisible();
    expect(screen.queryByText('Welcome, Unverified login name.')).not.toBeInTheDocument();
    expect(getToken()).toBe(token);
    expect(window.location.pathname).toBe('/dashboard');
    expect(fetch.mock.calls[0][1]?.body).toBe(JSON.stringify({ email: owner.email, password }));
  });

  it('renders wrong-credential feedback without granting access and allows a successful retry', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(json({ message: 'Email or password is incorrect', errors: { email: 'Check your credentials' } }, 401))
      .mockResolvedValueOnce(json({ token, user: owner }))
      .mockResolvedValueOnce(json(owner))
      .mockResolvedValueOnce(json({ items: [] }))
      // Preserve login/account fixtures; satisfy only the new dashboard activity GET.
      .mockResolvedValueOnce(json({ items: [], total: 0, page: 0, size: 5 }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Email or password is incorrect')).toBeVisible();
    expect(screen.getByText('Check your credentials')).toBeVisible();
    expect(getToken()).toBeNull();
    expect(window.location.pathname).toBe('/login');
    expect(screen.getByLabelText('Email', { exact: true })).toHaveValue(owner.email);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Welcome, Ada Customer.' })).toBeVisible();
  });

  it('shows retryable network feedback without claiming a session', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to connect. Please try again.');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(getToken()).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Your session' })).not.toBeInTheDocument();
  });

  it('disables pending credentials and duplicate submissions until backend issuance', async () => {
    let resolve!: (response: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch')
      .mockReturnValueOnce(new Promise<Response>(done => { resolve = done; }))
      .mockResolvedValueOnce(json(owner))
      .mockResolvedValueOnce(json({ items: [] }))
      // Preserve login/account fixtures; satisfy only the new dashboard activity GET.
      .mockResolvedValueOnce(json({ items: [], total: 0, page: 0, size: 5 }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
    expect(screen.getByLabelText('Email', { exact: true })).toBeDisabled();
    expect(screen.getByLabelText('Password', { exact: true })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Verifying your credentials…');
    expect(screen.getByLabelText('Email', { exact: true }).closest('form')).toHaveAttribute('aria-busy', 'true');
    expect(getToken()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Signing in…' }));
    expect(fetch).toHaveBeenCalledTimes(1);
    resolve(json({ token, user: owner }));
    expect(await screen.findByRole('heading', { name: 'Welcome, Ada Customer.' })).toBeVisible();
  });

  it('rejects an incomplete successful response instead of entering private routing', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ token, user: { id: 'id' } }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('incomplete session details');
    expect(getToken()).toBeNull();
    expect(window.location.pathname).toBe('/login');
  });
});

describe('private profile routing and logout', () => {
  it.each(['success', 'offline', 'server'])('keeps a newly verified profile and route when an old logout completes: %s', async outcome => {
    setToken(token);
    let resolve!: (response: Response) => void;
    let reject!: (failure: Error) => void;
    const replacement = { id: 'new-owner', name: 'Grace Customer', email: 'grace@example.com' };
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(owner))
      .mockReturnValueOnce(new Promise<Response>((done, fail) => { resolve = done; reject = fail; }))
      .mockResolvedValueOnce(json(replacement));
    const user = setup('/me');
    await screen.findByRole('heading', { name: 'Welcome, Ada Customer.' });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('button', { name: 'Signing out…' })).toBeDisabled();
    expect(new Headers(fetch.mock.calls[1][1]?.headers).get('Authorization')).toBe('Bearer ' + token);
    const newer = 'B'.repeat(42) + 'A';
    act(() => setToken(newer));
    expect(await screen.findByRole('heading', { name: 'Welcome, Grace Customer.' })).toBeVisible();
    await act(async () => {
      if (outcome === 'offline') reject(new TypeError('offline'));
      else resolve(outcome === 'success' ? new Response(null, { status: 204 })
        : json({ message: 'Revocation unavailable' }, 503));
    });
    expect(getToken()).toBe(newer);
    expect(window.location.pathname).toBe('/me');
    expect(screen.getByRole('heading', { name: 'Welcome, Grace Customer.' })).toBeVisible();
    expect(screen.getByText(replacement.email)).toBeVisible();
    expect(screen.queryByText(owner.email)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Your Ledger, privately.' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  });

  it('redirects unauthenticated direct access to login without requesting private identity', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    setup('/me');
    expect(await screen.findByRole('heading', { name: 'Your Ledger, privately.' })).toBeVisible();
    expect(window.location.pathname).toBe('/login');
    expect(screen.queryByRole('heading', { name: 'Your session' })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('revalidates stored access with a loading state before showing private identity', async () => {
    setToken(token);
    let resolve!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(done => { resolve = done; }));
    setup('/me');
    expect(screen.getByRole('status')).toHaveTextContent('Verifying your session…');
    expect(screen.queryByText(owner.email)).not.toBeInTheDocument();
    resolve(json(owner));
    expect(await screen.findByRole('heading', { name: 'Welcome, Ada Customer.' })).toBeVisible();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('clears expired access and redirects even when the protected 401 body is unreadable', async () => {
    setToken(token);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('unauthorized', { status: 401 }));
    setup('/me');
    expect(await screen.findByRole('heading', { name: 'Your Ledger, privately.' })).toBeVisible();
    expect(getToken()).toBeNull();
    expect(window.location.pathname).toBe('/login');
    expect(screen.queryByText(owner.email)).not.toBeInTheDocument();
  });

  it('offers a private verification retry without discarding access on a network outage', async () => {
    setToken(token);
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce(json(owner));
    const user = setup('/me');
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to connect. Please try again.');
    expect(screen.queryByText(owner.email)).not.toBeInTheDocument();
    expect(getToken()).toBe(token);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Welcome, Ada Customer.' })).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('does not restore a late private response after browser authority is cleared', async () => {
    setToken(token);
    let resolve!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(done => { resolve = done; }));
    setup('/me');
    act(() => clearSession());
    expect(await screen.findByRole('heading', { name: 'Your Ledger, privately.' })).toBeVisible();
    await act(async () => { resolve(json(owner)); });
    expect(screen.queryByText(owner.email)).not.toBeInTheDocument();
    expect(getToken()).toBeNull();
  });

  it('waits for remote revocation, then clears the profile and blocks returning through its link', async () => {
    setToken(token);
    let resolve!: (response: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(owner))
      .mockReturnValueOnce(new Promise<Response>(done => { resolve = done; }));
    const user = setup('/me');
    await screen.findByRole('heading', { name: 'Welcome, Ada Customer.' });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('button', { name: 'Signing out…' })).toBeDisabled();
    expect(getToken()).toBe(token);
    resolve(new Response(null, { status: 204 }));
    expect(await screen.findByRole('heading', { name: 'Your Ledger, privately.' })).toBeVisible();
    expect(getToken()).toBeNull();
    expect(screen.queryByText(owner.email)).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Your profile' }));
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(screen.queryByRole('heading', { name: 'Your session' })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('clears browser access and honestly reports unconfirmed remote revocation on network failure', async () => {
    setToken(token);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json(owner)).mockRejectedValueOnce(new TypeError('offline'));
    const user = setup('/me');
    await screen.findByRole('heading', { name: 'Welcome, Ada Customer.' });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Browser access cleared. Remote revocation could not be confirmed.');
    expect(getToken()).toBeNull();
    expect(window.location.pathname).toBe('/login');
    expect(screen.queryByText(owner.email)).not.toBeInTheDocument();
  });
});
