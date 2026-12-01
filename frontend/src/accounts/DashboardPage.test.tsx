/** Exercise the production dashboard and transport using only mocked HTTP responses. */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { SESSION_KEY } from '../api';
import { getAccount } from './accountsApi';
import type { Account, AccountOverview } from '../types';

const identity = { id: 'asha-id', name: 'Asha Rao', email: 'asha@example.com' };
const original: Account = { id: 'A1001', label: 'Original account', customerName: 'Asha Rao', status: 'ACTIVE', openingCents: 100000, balanceCents: 100000 };
const savings: Account = { id: 'ASHA-SAVINGS', label: 'Separate demo savings', customerName: 'Asha Rao', status: 'ACTIVE', openingCents: 0, balanceCents: 0 };
const full: AccountOverview = { items: [original, savings], totalBalanceCents: 100000 };

/** Return a real transport response with the agreed wire shape. */
function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}
/** Dispatch additional dashboard activity reads without consuming account response bodies. */
function mockDashboard(loadAccounts: (url: string) => Response | Promise<Response>, user = identity) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
    const url = String(input);
    if (url.endsWith('/auth/me')) return response(user);
    if (url.includes('/transactions?')) return response({ items: [], page: 0, size: 20, totalElements: 0, totalPages: 0 });
    return loadAccounts(url);
  });
}
/** Render through the actual session boundary and BrowserRouter at a saved URL. */
function setup(path = '/dashboard') {
  window.history.replaceState({}, '', path);
  return { ...render(<App />), user: userEvent.setup() };
}
beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem(SESSION_KEY, 'owned-session');
});

describe('owned account overview', () => {
  it('renders owned total, separate cards and statuses without dead account actions', async () => {
    const fetch = mockDashboard(() => response(full));
    setup();
    expect(await screen.findByRole('heading', { name: 'Account overview' })).toBeVisible();
    const card = await screen.findByRole('article', { name: 'Account A1001' });
    expect(within(card).getByText('1,000.00 units')).toBeVisible();
    expect(within(card).getByRole('status')).toHaveTextContent('Active');
    expect(within(card).getByText('Opening balance: 1,000.00 units')).toBeVisible();
    expect(screen.getByRole('article', { name: 'Account ASHA-SAVINGS' })).toHaveTextContent('Separate demo savings');
    expect(screen.getByRole('region', { name: 'Total owned balance' })).toHaveTextContent('1,000.00 units');
    expect(screen.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/accounts/new');
    expect(screen.getByRole('link', { name: 'Deposit or withdraw' })).toHaveAttribute('href', '/movements/new');
    expect(screen.getByRole('link', { name: /^Transfer between accounts$/ })).toHaveAttribute('href', '/transfers/new');
    expect(within(card).getByRole('link', { name: /^View details for A1001$/ })).toHaveAttribute('href', '/accounts/A1001');
    expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/accounts\?q=&status=$/), {
      method: 'GET', headers: { Authorization: 'Bearer owned-session' }, body: undefined,
    });
  });

  it('restores URL filters and updates search and status without changing the owned total', async () => {
    mockDashboard(url => {
      const params = new URL(url, window.location.origin).searchParams;
      return response({ items: params.get('status') === 'FROZEN' ? [] : [savings], totalBalanceCents: 100000 });
    });
    const { user } = setup('/dashboard?q=savings&status=ACTIVE');
    await screen.findByRole('article', { name: 'Account ASHA-SAVINGS' });
    expect(screen.getByLabelText('Search your accounts')).toHaveValue('savings');
    expect(screen.getByLabelText('Status')).toHaveValue('ACTIVE');
    await user.clear(screen.getByLabelText('Search your accounts'));
    await user.type(screen.getByLabelText('Search your accounts'), 'Asha & savings');
    await user.click(screen.getByRole('button', { name: /^Search$/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('q')).toBe('Asha & savings'));
    await user.selectOptions(screen.getByLabelText('Status'), 'FROZEN');
    await screen.findByRole('heading', { name: 'No matching accounts' });
    expect(new URLSearchParams(window.location.search).get('status')).toBe('FROZEN');
    expect(screen.getByRole('region', { name: 'Total owned balance' })).toHaveTextContent('1,000.00 units');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await screen.findByRole('article', { name: 'Account ASHA-SAVINGS' });
    expect(window.location.search).toBe('');
    expect(screen.getByLabelText('Search your accounts')).toHaveValue('');
    expect(screen.getByLabelText('Status')).toHaveValue('');
  });

  it('distinguishes a first-account empty state from a filtered empty result', async () => {
    mockDashboard(() => response({ items: [], totalBalanceCents: 0 }));
    const { user } = setup();
    await screen.findByRole('heading', { name: 'Your first account starts here' });
    expect(screen.getByRole('region', { name: 'Total owned balance' })).toHaveTextContent('0.00 units');
    expect(screen.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/accounts/new');
    await user.type(screen.getByLabelText('Search your accounts'), 'missing');
    await user.click(screen.getByRole('button', { name: /^Search$/ }));
    await screen.findByRole('heading', { name: 'No matching accounts' });
    expect(screen.queryByRole('heading', { name: 'Your first account starts here' })).not.toBeInTheDocument();
  });

  it('shows no fabricated balances while loading and discards an obsolete search response', async () => {
    let resolveFirst!: (value: Response) => void;
    mockDashboard(url => new URL(url, window.location.origin).searchParams.get('q')
      ? response({ items: [savings], totalBalanceCents: 100000 })
      : new Promise<Response>(done => { resolveFirst = done; }));
    const { user } = setup();
    await screen.findByText('Loading your accounts…');
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Owned accounts' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('region', { name: 'Total owned balance' })).toHaveTextContent('—');
    await user.type(screen.getByLabelText('Search your accounts'), 'savings');
    await user.click(screen.getByRole('button', { name: /^Search$/ }));
    await screen.findByRole('article', { name: 'Account ASHA-SAVINGS' });
    await act(async () => { resolveFirst(response(full)); });
    expect(screen.queryByRole('article', { name: 'Account A1001' })).not.toBeInTheDocument();
  });

  it('offers a real retry after transport failure and displays server rejection safely', async () => {
    let attempt = 0;
    mockDashboard(() => {
      attempt++;
      if (attempt === 1) return Promise.reject(new TypeError('network'));
      if (attempt === 2) return response({ code: 'UNAVAILABLE', message: 'Accounts are temporarily unavailable.', fields: {} }, 503);
      return response(full);
    });
    const { user } = setup();
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach Ledger. Check your connection and try again.');
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry accounts' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Accounts are temporarily unavailable.');
    await user.click(screen.getByRole('button', { name: 'Retry accounts' }));
    await screen.findByRole('article', { name: 'Account A1001' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders frozen state and retained opening balance precisely', async () => {
    mockDashboard(() => response({ items: [{ ...original, id: 'A1004', customerName: 'Dina Patel', status: 'FROZEN', openingCents: 500000, balanceCents: 500000 }], totalBalanceCents: 500000 }), { ...identity, name: 'Dina Patel' });
    setup();
    const card = await screen.findByRole('article', { name: 'Account A1004' });
    expect(within(card).getByRole('status')).toHaveTextContent('Frozen');
    expect(card).toHaveTextContent('5,000.00 units');
    expect(card).toHaveTextContent('Frozen account. Money movements are unavailable.');
  });

  it('denies unauthenticated dashboard entry and removes cards on a server 401', async () => {
    sessionStorage.clear();
    const fetch = vi.spyOn(globalThis, 'fetch');
    const first = setup();
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(fetch).not.toHaveBeenCalled();
    first.unmount();
    sessionStorage.setItem(SESSION_KEY, 'owned-session');
    fetch.mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ code: 'UNAUTHENTICATED', message: 'Sign in to continue.', fields: {} }, 401));
    setup();
    await waitFor(() => expect(sessionStorage.getItem(SESSION_KEY)).toBeNull());
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });

  it('encodes detail identifiers and propagates the nondisclosing rejection', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(original))
      .mockResolvedValueOnce(response({ code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.', fields: {} }, 404));
    await expect(getAccount('A1001')).resolves.toEqual(original);
    await expect(getAccount('foreign/id')).rejects.toThrow('Account not found.');
    expect(fetch).toHaveBeenLastCalledWith(expect.stringMatching(/\/accounts\/foreign%2Fid$/), expect.any(Object));
  });
});
