/** Exercise real activity rendering and transport with fresh HTTP responses. */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserRouter } from 'react-router-dom';
import { ActivityList } from './ActivityList';
import App from '../App';
import { SESSION_KEY } from '../api';
import type { Account, HistoryPage, TransactionLeg } from '../types';

const identity = { id: 'owner-id', name: 'Asha Rao', email: 'asha@example.com' };
const account: Account = { id: 'A1001', label: 'Original account', customerName: 'Asha Rao', status: 'ACTIVE', openingCents: 100000, balanceCents: 100025 };
const legs: TransactionLeg[] = [
  { id: 4, accountId: 'ASHA-SAVINGS', type: 'TRANSFER_IN', amountCents: 25, reference: 'LINKED-1', date: '2000-01-01', status: 'COMPLETED', balanceAfterCents: 25 },
  { id: 3, accountId: 'A1001', type: 'TRANSFER_OUT', amountCents: 25, reference: 'LINKED-1', date: '2000-01-01', status: 'COMPLETED', balanceAfterCents: 100025 },
  { id: 2, accountId: 'A1001', type: 'WITHDRAW', amountCents: 50, reference: 'WITHDRAW-1', date: '2099-01-01', status: 'COMPLETED', balanceAfterCents: 100050 },
  { id: 1, accountId: 'A1001', type: 'DEPOSIT', amountCents: 100, reference: 'DEPOSIT-1', date: '2026-11-01', status: 'COMPLETED', balanceAfterCents: 100100 },
];
/** Create a consumable response for every individual transport invocation. */
function response(body: unknown, status = 200): Response { return new Response(JSON.stringify(body), { status }); }
/** Return the production history envelope without sharing Response bodies. */
function history(items = legs, page = 0, size = 20, total = items.length): HistoryPage {
  return { items, page, size, totalElements: total, totalPages: Math.ceil(total / size) };
}
/** Mount the real reusable component with navigable URL state. */
function setup(path = '/activity', props: Parameters<typeof ActivityList>[0] = {}) {
  window.history.replaceState({}, '', path);
  return { ...render(<BrowserRouter><ActivityList {...props} /></BrowserRouter>), user: userEvent.setup() };
}
beforeEach(() => { sessionStorage.clear(); sessionStorage.setItem(SESSION_KEY, 'owned-session'); });

describe('owned journal activity', () => {
  it('renders every field and all four types in supplied sequence rather than date order', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response(history()));
    setup();
    const rows = await screen.findAllByRole('article');
    expect(rows.map(row => row.getAttribute('aria-label'))).toEqual(['Journal 4', 'Journal 3', 'Journal 2', 'Journal 1']);
    for (const [index, label] of ['Incoming transfer', 'Outgoing transfer', 'Withdrawal', 'Deposit'].entries()) {
      const row = rows[index];
      expect(within(row).getByRole('heading', { name: new RegExp(`^${label}$`) })).toBeVisible();
      expect(row).toHaveTextContent(legs[index].type);
      expect(row).toHaveTextContent(legs[index].reference);
      expect(row).toHaveTextContent(legs[index].date);
      expect(within(row).getByRole('status')).toHaveTextContent('COMPLETED');
      expect(within(row).getByRole('link', { name: new RegExp(`^${legs[index].accountId}$`) })).toHaveAttribute('href', `/accounts/${legs[index].accountId}`);
    }
    expect(within(rows[0]).getByText('Amount').parentElement).toHaveTextContent('0.25 units');
    expect(within(rows[0]).getByText('Balance after').parentElement).toHaveTextContent('0.25 units');
    expect(within(rows[1]).getByText('Balance after').parentElement).toHaveTextContent('1,000.25 units');
    expect(screen.getByRole('button', { name: /^Previous activity$/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /^Next activity$/ })).toBeDisabled();
  });

  it('restores scoped URL filters, encodes literal search and resets page on filter and size changes', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const p = new URL(String(input), window.location.origin).searchParams;
      return response(history([legs[0]], Number(p.get('page')), Number(p.get('size')), 4));
    });
    const { user } = setup('/dashboard?q=accounts&activity_q=LINKED&activity_type=TRANSFER_IN&activity_page=1&activity_size=1', { title: 'Recent activity', prefix: 'activity_', accountId: 'A1001' });
    await screen.findByRole('article');
    expect(screen.getByLabelText('Search activity')).toHaveValue('LINKED');
    expect(screen.getByLabelText('Transaction type')).toHaveValue('TRANSFER_IN');
    expect(fetch).toHaveBeenLastCalledWith(expect.stringContaining('accountId=A1001&q=LINKED&type=TRANSFER_IN&page=1&size=1'), expect.any(Object));
    await user.clear(screen.getByLabelText('Search activity'));
    await user.type(screen.getByLabelText('Search activity'), "' OR 1=1 & %");
    await user.click(screen.getByRole('button', { name: /^Search activity$/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('activity_q')).toBe("' OR 1=1 & %"));
    expect(new URLSearchParams(window.location.search).get('q')).toBe('accounts');
    expect(new URLSearchParams(window.location.search).has('activity_page')).toBe(false);
    await user.selectOptions(screen.getByLabelText('Transaction type'), 'DEPOSIT');
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('activity_type')).toBe('DEPOSIT'));
    await screen.findByRole('article');
    await user.click(screen.getByRole('button', { name: /^Next activity$/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('activity_page')).toBe('1'));
    await screen.findByRole('article');
    await user.click(screen.getByRole('button', { name: /^Previous activity$/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('activity_page')).toBe('0'));
    await screen.findByRole('article');
    await user.selectOptions(screen.getByLabelText('Entries per page'), '100');
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('activity_size')).toBe('100'));
    expect(new URLSearchParams(window.location.search).has('activity_page')).toBe(false);
    await screen.findByRole('article');
    await user.click(screen.getByRole('button', { name: /^Clear activity filters$/ }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).has('activity_q')).toBe(false));
    expect(new URLSearchParams(window.location.search).get('q')).toBe('accounts');
  });

  it('distinguishes no history, filtered empty and out-of-range page with useful recovery', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const p = new URL(String(input), window.location.origin).searchParams;
      return response(history([], Number(p.get('page')), 20, 0));
    });
    const { user, unmount } = setup();
    await screen.findByText('No history yet. Completed movements will appear here.');
    await user.type(screen.getByLabelText('Search activity'), 'missing');
    await user.click(screen.getByRole('button', { name: /^Search activity$/ }));
    await screen.findByText('No matching activity. Try a different search or clear the filters.');
    await user.click(screen.getByRole('button', { name: /^Clear activity filters$/ }));
    await screen.findByText('No history yet. Completed movements will appear here.');
    unmount();
    setup('/activity?page=3');
    await screen.findByText('No activity on this page. Return to the previous page.');
    expect(screen.getByRole('button', { name: /^Previous activity$/ })).toBeEnabled();
  });

  it('shows loading without fabricated rows and ignores an obsolete response', async () => {
    let resolveFirst!: (value: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(input => {
      const p = new URL(String(input), window.location.origin).searchParams;
      return p.get('q') ? Promise.resolve(response(history([legs[0]]))) : new Promise<Response>(done => { resolveFirst = done; });
    });
    const { user } = setup();
    expect(screen.getByRole('region', { name: /^Account statement$/ })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Loading activity');
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Search activity'), 'LINKED');
    await user.click(screen.getByRole('button', { name: /^Search activity$/ }));
    await screen.findByRole('article', { name: /^Journal 4$/ });
    await act(async () => { resolveFirst(response(history())); });
    expect(screen.getAllByRole('article')).toHaveLength(1);
  });

  it('retries network and server errors without rendering stale activity', async () => {
    let attempt = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      attempt++;
      if (attempt === 1) throw new TypeError('network');
      if (attempt === 2) return response({ code: 'UNAVAILABLE', message: 'Activity temporarily unavailable.', fields: {} }, 503);
      return response(history([legs[0]]));
    });
    const { user } = setup();
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach Ledger');
    await user.click(screen.getByRole('button', { name: /^Retry activity$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Activity temporarily unavailable.');
    await user.click(screen.getByRole('button', { name: /^Retry activity$/ }));
    await screen.findByRole('article');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders actual detail snapshots and scoped movement links then readable frozen history', async () => {
    let frozen = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return response(identity);
      if (url.includes('/transactions?')) return response(history([legs[3]]));
      return response({ ...account, status: frozen ? 'FROZEN' : 'ACTIVE' });
    });
    window.history.replaceState({}, '', '/accounts/A1001');
    const mounted = render(<App />);
    const snapshot = await screen.findByRole('region', { name: /^Account snapshot$/ });
    expect(snapshot).toHaveTextContent('Asha Rao');
    expect(snapshot).toHaveTextContent('1,000.25 units');
    expect(snapshot).toHaveTextContent('Opening balance: 1,000.00 units');
    expect(within(snapshot).getByRole('link', { name: /^Deposit or withdraw$/ })).toHaveAttribute('href', '/movements/new?accountId=A1001');
    await screen.findByRole('article', { name: /^Journal 1$/ });
    mounted.unmount();
    frozen = true;
    render(<App />);
    const frozenSnapshot = await screen.findByRole('region', { name: /^Account snapshot$/ });
    expect(within(frozenSnapshot).getByRole('status')).toHaveTextContent('Frozen');
    expect(within(frozenSnapshot).queryByRole('link', { name: /^Deposit or withdraw$/ })).not.toBeInTheDocument();
    await screen.findByRole('article');
  });

  it('retries account lookup and never fetches history for a rejected foreign account', async () => {
    let retry = false;
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.endsWith('/auth/me')) return response(identity);
      if (url.includes('/transactions?')) return response(history([]));
      if (!retry) return response({ code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.', fields: {} }, 404);
      return response(account);
    });
    window.history.replaceState({}, '', '/accounts/foreign');
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Account not found.');
    expect(fetch.mock.calls.some(([input]) => String(input).includes('/transactions?'))).toBe(false);
    retry = true;
    await userEvent.setup().click(screen.getByRole('button', { name: /^Retry account$/ }));
    await screen.findByRole('region', { name: /^Account snapshot$/ });
    await screen.findByText('No history yet. Completed movements will appear here.');
  });
});
