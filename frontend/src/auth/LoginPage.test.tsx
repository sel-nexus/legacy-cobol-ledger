/** Exercise login, routing and session recovery with only external HTTP mocked. */
import { act, configure, getConfig, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { SESSION_KEY } from '../api';
import type { LoginResponse } from '../types';

const identity = { id: 'identity', name: 'Asha', email: 'asha@example.com' };
const password = 'safe-password-123';
const defaultAsyncWrapper = getConfig().asyncWrapper;

afterEach(() => {
  configure({ asyncWrapper: defaultAsyncWrapper });
  vi.useRealTimers();
});

/** Build a server-issued session whose expiry remains within browser timer limits. */
function sessionResponse(): Response {
  const session: LoginResponse = {
    token: 'server-issued-opaque-token',
    user: identity,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  };
  return new Response(JSON.stringify(session), { status: 200 });
}

/** Render the production router at the requested entry point. */
function setup(path = '/login') {
  window.history.replaceState({}, '', path);
  const view = render(<App />);
  return { ...view, user: userEvent.setup() };
}

/** Enter valid syntax without bypassing the real form and API client. */
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Email'), 'ASHA@example.com');
  await user.type(screen.getByLabelText('Password'), password);
}

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

describe('LoginPage', () => {
  it('shows honest registration guidance and blocks missing fields before HTTP', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const { user } = setup();
    expect(screen.getByText(/Demo profiles are not available yet/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-describedby', 'email-error');
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(fetch).not.toHaveBeenCalled();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('renders backend identity at the protected home and stores only its opaque token', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(sessionResponse());
    const { user } = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(await screen.findByRole('heading', { name: 'Welcome, Asha.' })).toBeVisible();
    expect(screen.getByText('Signed in as asha@example.com.')).toBeVisible();
    expect(window.location.pathname).toBe('/session');
    expect(sessionStorage.getItem(SESSION_KEY)).toBe('server-issued-opaque-token');
    expect(sessionStorage.length).toBe(1);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/auth\/login$/), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ASHA@example.com', password }),
    });
  });

  it('displays bad credentials without creating a session and allows correction', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.', fields: {} }), { status: 401 }))
      .mockResolvedValueOnce(sessionResponse());
    const { user } = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(window.location.pathname).toBe('/login');
    expect(screen.getByLabelText('Email')).toHaveValue('ASHA@example.com');
    expect(screen.getByLabelText('Password')).toHaveValue(password);
    await user.clear(screen.getByLabelText('Password'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Password'), 'corrected-password-123');
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    await screen.findByRole('heading', { name: 'Welcome, Asha.' });
  });

  it.each(['not-an-email', `${'a'.repeat(243)}@example.com`])('blocks invalid email %s', async email => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const { user } = setup();
    await user.type(screen.getByLabelText('Email'), email);
    await user.type(screen.getByLabelText('Password'), password);
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a valid email address of at most 254 characters.');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['short', 'a'.repeat(73), ' '.repeat(12), 'é'.repeat(37)])('blocks invalid password length or UTF-8 size', async value => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const { user } = setup();
    await user.type(screen.getByLabelText('Email'), identity.email);
    await user.type(screen.getByLabelText('Password'), value);
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-describedby', 'password-error');
    expect(screen.getByRole('alert')).toHaveTextContent(value === 'é'.repeat(37) ? 'Use at most 72 UTF-8 bytes.' : 'Use 12–72 characters.');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('disables credentials and repeat submission while login is pending', async () => {
    let resolve!: (response: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(done => { resolve = done; }));
    const { user } = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    const submit = screen.getByRole('button', { name: 'Signing in…' });
    expect(submit).toBeDisabled();
    expect(screen.getByLabelText('Email')).toBeDisabled();
    expect(screen.getByLabelText('Password')).toBeDisabled();
    expect(submit.closest('form')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Checking your credentials securely…');
    await user.click(submit);
    expect(fetch).toHaveBeenCalledTimes(1);
    resolve(sessionResponse());
    await screen.findByRole('heading', { name: 'Welcome, Asha.' });
  });

  it('recovers from transport failure without losing credentials', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(sessionResponse());
    const { user } = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach Ledger. Check your connection and try again.');
    expect(screen.getByLabelText('Password')).toHaveValue(password);
    expect(screen.getByRole('button', { name: /^Sign in$/ })).toBeEnabled();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    await screen.findByRole('heading', { name: 'Welcome, Asha.' });
  });

  it('shows unreadable and unstructured server failures safely, then permits retry', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('not-json', { status: 502 }))
      .mockResolvedValueOnce(new Response('{}', { status: 500 }))
      .mockResolvedValueOnce(sessionResponse());
    const { user } = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ledger returned an unreadable response. Try again later.');
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Unable to complete the request. Try again.'));
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    await screen.findByRole('heading', { name: 'Welcome, Asha.' });
  });

  it('associates server field errors and clears them when corrected', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ code: 'VALIDATION', message: 'Check your credentials.', fields: { email: 'Correct this email.' } }), { status: 400 }));
    const { user } = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    await screen.findByText('Check your credentials.');
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-describedby', 'email-error');
    expect(screen.getByText('Correct this email.')).toHaveAttribute('id', 'email-error');
    await user.clear(screen.getByLabelText('Email'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'false');
  });
});

describe('authenticated session routing', () => {
  it('expires a server-issued session at its deadline and redirects without another HTTP request', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'));
    // Drain user-event's async work without Testing Library's real-clock wait.
    configure({ asyncWrapper: async callback => {
      const result = await callback();
      await vi.advanceTimersByTimeAsync(0);
      return result;
    } });
    const session: LoginResponse = {
      token: 'near-expiry-server-token',
      user: identity,
      expiresAt: new Date(Date.now() + 1_000).toISOString(),
    };
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(session), { status: 200 }),
    );
    window.history.replaceState({}, '', '/login');
    const view = render(<App />);
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    try {
      await fill(user);
      await act(async () => {
        await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
      });
      expect(screen.getByRole('heading', { name: 'Welcome, Asha.' })).toBeVisible();
      expect(screen.getByText('Signed in as asha@example.com.')).toBeVisible();
      expect(sessionStorage.getItem(SESSION_KEY)).toBe(session.token);
      expect(window.location.pathname).toBe('/session');

      await act(async () => { await vi.advanceTimersByTimeAsync(999); });
      expect(sessionStorage.getItem(SESSION_KEY)).toBe(session.token);
      expect(screen.getByRole('heading', { name: 'Welcome, Asha.' })).toBeVisible();

      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
      expect(screen.queryByText('Signed in as asha@example.com.')).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Welcome, Asha.' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Welcome back.' })).toBeVisible();
      expect(window.location.pathname).toBe('/login');
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      view.unmount();
      vi.useRealTimers();
    }
  });

  it('redirects an unauthenticated protected entry without issuing HTTP', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    setup('/session');
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(window.location.pathname).toBe('/login');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('withholds identity during restore, then renders the server-validated user', async () => {
    sessionStorage.setItem(SESSION_KEY, 'saved-token');
    let resolve!: (response: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(done => { resolve = done; }));
    setup('/session');
    expect(screen.getByRole('status')).toHaveTextContent('Checking your session…');
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
    resolve(new Response(JSON.stringify(identity), { status: 200 }));
    await screen.findByRole('heading', { name: 'Welcome, Asha.' });
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/auth\/me$/), {
      method: 'GET', headers: { Authorization: 'Bearer saved-token' }, body: undefined,
    });
    expect(sessionStorage.getItem(SESSION_KEY)).toBe('saved-token');
  });

  it('clears an unauthorized saved token and returns to login', async () => {
    sessionStorage.setItem(SESSION_KEY, 'revoked-token');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ code: 'UNAUTHENTICATED', message: 'Sign in required.', fields: {} }), { status: 401 }));
    setup('/session');
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
    expect(window.location.pathname).toBe('/login');
  });

  it('keeps failed session validation fail-closed and offers a real retry', async () => {
    sessionStorage.setItem(SESSION_KEY, 'saved-token');
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(new Response(JSON.stringify(identity), { status: 200 }));
    const { user } = setup('/session');
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach Ledger. Check your connection and try again.');
    expect(screen.queryByText('Signed in as asha@example.com.')).not.toBeInTheDocument();
    expect(sessionStorage.getItem(SESSION_KEY)).toBe('saved-token');
    await user.click(screen.getByRole('button', { name: 'Retry session check' }));
    await screen.findByRole('heading', { name: 'Welcome, Asha.' });
  });

  it('retains identity until logout revocation succeeds and recovers from a failed attempt', async () => {
    let resolve!: (response: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(sessionResponse())
      .mockRejectedValueOnce(new TypeError('network'))
      .mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
    const { user } = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    await screen.findByRole('heading', { name: 'Welcome, Asha.' });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach Ledger. Check your connection and try again.');
    expect(sessionStorage.getItem(SESSION_KEY)).toBe('server-issued-opaque-token');
    expect(screen.getByRole('heading', { name: 'Welcome, Asha.' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(screen.getByRole('button', { name: 'Signing out…' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Revoking your session securely…');
    expect(sessionStorage.getItem(SESSION_KEY)).toBe('server-issued-opaque-token');
    resolve(new Response(null, { status: 204 }));
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/\/auth\/logout$/), {
      method: 'POST', headers: { Authorization: 'Bearer server-issued-opaque-token' }, body: undefined,
    });
  });

  it('removes rendered identity when authenticated logout returns 401', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(sessionResponse())
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 'UNAUTHENTICATED', message: 'Session expired.', fields: {} }), { status: 401 }));
    const { user } = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: /^Sign in$/ }));
    await screen.findByRole('heading', { name: 'Welcome, Asha.' });
    await user.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(screen.queryByText('Signed in as asha@example.com.')).not.toBeInTheDocument();
  });
});
