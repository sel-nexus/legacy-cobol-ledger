/** Exercise overview states and URL filters using the real network client. */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DashboardPage from './DashboardPage';
import { listAccounts, totalBalance } from './api';
import { clearSession, setToken } from '../identity/session';
import type { Account } from '../types';

const account: Account = { id: 'A1001', name: 'Asha Rao account', customerId: 'C1001', customerName: 'Asha Rao', status: 'ACTIVE', balance: '1000.00' };
const frozen: Account = { ...account, id: 'A1004', name: 'Dina Patel account', customerId: 'C1004', customerName: 'Dina Patel', status: 'FROZEN', balance: '5000.00' };
const response = (items: unknown) => new Response(JSON.stringify({ items }));
beforeEach(() => setToken('A'.repeat(43)));
afterEach(() => clearSession());
/** Expose shareable location rather than implementation state in filter tests. */
function Location() {
  const location = useLocation();
  return <output aria-label="Current filters">{location.search}</output>;
}
/** Mount the standalone overview within the application's router contract. */
function setup(path = '/dashboard') {
  // Recent activity is an independent new GET; keep existing account fixtures and failures untouched.
  const fetch = vi.mocked(globalThis.fetch);
  const accountMock = fetch.getMockImplementation();
  fetch.mockImplementation((url, options) => String(url).includes('/transactions?')
    ? Promise.resolve(new Response(JSON.stringify({ items: [], total: 0, page: 0, size: 5 })))
    : accountMock!(url, options));
  render(
    <MemoryRouter initialEntries={[path]}>
      <DashboardPage />
      <Location />
    </MemoryRouter>
  );
  return userEvent.setup();
}

describe('account overview', () => {
  it.each(['<script>alert(1)</script>', '<img src=x onerror=alert(1)>'])('renders API account and provenance names as inert React text: %s', async name => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response([{ ...account, name, customerName: name }]));
    setup();
    const card = await screen.findByRole('article', { name });
    expect(within(card).getByRole('link', { name }).textContent).toBe(name);
    expect(card.textContent).toContain(`Legacy customer C1001 · ${name}`);
    expect(card.querySelectorAll('script, img')).toHaveLength(0);
    expect(Array.from(card.querySelectorAll('*')).flatMap(element => Array.from(element.attributes))
      .filter(attribute => /^on/i.test(attribute.name) || /javascript:/i.test(attribute.value))).toEqual([]);
  });

  it('shows loading without fabricated balances then renders names, provenance, frozen and empty cards', async () => {
    let resolve!: (value: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(done => { resolve = done; }));
    setup();
    expect(screen.getByText('Loading your accounts…')).toHaveAttribute('role', 'status');
    expect(screen.queryByText('Total balance')).not.toBeInTheDocument();
    resolve(response([account, frozen, { ...account, id: 'A1005', name: 'Emma Wilson account', customerId: 'C1005', customerName: 'Emma Wilson', balance: '0.00' }]));
    expect(await screen.findByText('6000.00')).toBeVisible();
    expect(screen.getByText('Legacy customer C1001 · Asha Rao')).toBeVisible();
    const card = screen.getByRole('article', { name: frozen.name });
    expect(card).toHaveClass('account-frozen');
    expect(within(card).getByRole('status')).toHaveTextContent('Frozen');
    expect(screen.getByText('No funds held')).toBeVisible();
  });
  it('shows a useful unfiltered empty state with a first-account creation link', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response([]));
    setup();
    expect(await screen.findByRole('heading', { name: 'No accounts yet' })).toBeVisible();
    expect(screen.getByText('0.00')).toBeVisible();
    expect(screen.queryByRole('button', { name: /create/i })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create your first account' })).toHaveAttribute('href', '/accounts/new');
  });
  it('loads bookmarked search/status parameters through the real API and permits clearing filters', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response([]));
    const user = setup('/dashboard?query=Dina&status=FROZEN');
    expect(await screen.findByRole('heading', { name: 'No matching accounts' })).toBeVisible();
    expect(screen.getByLabelText('Search accounts')).toHaveValue('Dina');
    expect(screen.getByLabelText('Account status')).toHaveValue('FROZEN');
    expect(fetch.mock.calls[0][0]).toBe('/api/v1/accounts?query=Dina&status=FROZEN');
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(await screen.findByRole('heading', { name: 'No accounts yet' })).toBeVisible();
    expect(screen.getByLabelText('Current filters')).toHaveTextContent('');
  });
  it('puts submitted search and status changes in the URL and uses server results', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => response([account]));
    const user = setup();
    await screen.findByText(account.name);
    await user.type(screen.getByLabelText('Search accounts'), 'Asha');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(screen.getByLabelText('Current filters')).toHaveTextContent('?query=Asha'));
    await user.selectOptions(screen.getByLabelText('Account status'), 'ACTIVE');
    await waitFor(() => expect(screen.getByLabelText('Current filters')).toHaveTextContent('?query=Asha&status=ACTIVE'));
    await waitFor(() => expect(fetch.mock.calls.filter(([url]) => String(url).includes('/accounts')).at(-1)?.[0]).toBe('/api/v1/accounts?query=Asha&status=ACTIVE'));
  });
  it('reports a network failure honestly and retries without losing URL state', async () => {
    let requests = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { if (++requests === 1) throw new TypeError('offline'); return response([account]); });
    const user = setup('/dashboard?query=Asha');
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to connect');
    expect(screen.queryByText('1000.00')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry accounts' }));
    expect(await screen.findByText('Asha Rao account')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Matching balance')).toBeVisible();
  });
  it.each([null, {}, [{ ...account, balance: 1000 }], [{ ...account, balance: '1e3' }], [{ ...account, balance: '-1.00' }],
    [{ ...account, status: 'CLOSED' }], [account, account]])('rejects malformed account responses: %j', async items => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response(items));
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent('incomplete account details');
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });
  it('does not render late account data after browser authority is cleared', async () => {
    let resolve!: (value: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(done => { resolve = done; }));
    setup();
    act(() => clearSession());
    await act(async () => resolve(response([account])));
    expect(screen.queryByText(account.name)).not.toBeInTheDocument();
  });
  it('sums cents exactly including large totals beyond a single account limit', () => {
    expect(totalBalance([{ ...account, balance: '0.10' }, { ...account, balance: '0.20' }])).toBe('0.30');
    expect(totalBalance([{ ...account, balance: '9999999999.99' }, { ...account, balance: '9999999999.99' }])).toBe('19999999999.98');
    expect(totalBalance([])).toBe('0.00');
  });
  it('projects safe fields and sends the bearer session through the common client', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response([{ ...account, ownerId: 'private', secret: 'hidden' }]));
    expect(await listAccounts('Asha & Rao', 'ACTIVE')).toEqual([account]);
    expect(fetch.mock.calls[0][0]).toBe('/api/v1/accounts?query=Asha+%26+Rao&status=ACTIVE');
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Authorization')).toBe(`Bearer ${'A'.repeat(43)}`);
  });
});

// Exercise the new activity GET separately; legacy account assertions above are retained.
describe('dashboard recent activity', () => {
  it('shows exactly the latest five API rows and card detail links, independently of account filters', async () => {
    const items = Array.from({ length: 5 }, (_, index) => ({ id: String(index), accountId: 'A1001', destinationId: null, date: '2026-01-01', type: 'DEPOSIT', amount: '0.01', reference: `RECENT${index}`, status: 'SUCCESS' }));
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => String(url).includes('/transactions?')
      ? new Response(JSON.stringify({ items, total: 10, page: 0, size: 5 })) : response([account]));
    render(<MemoryRouter initialEntries={['/dashboard?query=Asha']}><DashboardPage /></MemoryRouter>);
    const region = await screen.findByRole('region', { name: 'Recent activity' });
    await within(region).findByText('RECENT0');
    expect(screen.getAllByRole('region', { name: 'Recent activity' })).toHaveLength(1);
    expect(within(region).getByRole('region', { name: 'Recent activity table' })).toHaveAttribute('tabindex', '0');
    expect(within(region).getByRole('table', { name: 'Recent activity · newest first' })).toBeVisible();
    expect(within(region).getAllByRole('row')).toHaveLength(6);
    expect(within(region).getByText('RECENT0')).toBeVisible();
    expect(fetch.mock.calls.some(([url]) => url === '/api/v1/transactions?page=0&size=5')).toBe(true);
    expect(screen.getByRole('link', { name: account.name })).toHaveAttribute('href', '/accounts/A1001');
    expect(screen.getByRole('link', { name: 'View all history' })).toHaveAttribute('href', '/transactions');
  });
  it('reports and retries activity failure while retaining account balances, then shows useful empty feedback', async () => {
    let historyRequests = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      if (String(url).includes('/transactions?')) {
        if (++historyRequests === 1) throw new TypeError('offline');
        return new Response(JSON.stringify({ items: [], total: 0, page: 0, size: 5 }));
      }
      return response([account]);
    });
    render(<MemoryRouter><DashboardPage /></MemoryRouter>);
    const user = userEvent.setup();
    expect(screen.getByText('Loading recent activity…')).toHaveAttribute('role', 'status');
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to connect');
    expect(await screen.findByRole('article', { name: account.name })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Retry recent activity' }));
    expect(await screen.findByText(/Successful money movements will appear/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Make a money movement' })).toHaveAttribute('href', '/transactions/new');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
