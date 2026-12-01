/** Exercise navigable history filters, pagination and recovery through real client requests. */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import HistoryPage from './HistoryPage';
import App from '../App';
import { clearSession, setToken } from '../identity/session';
const item = { id: 'journal', accountId: 'A1001', destinationId: null, date: '2026-01-01', type: 'DEPOSIT', amount: '10.01', reference: 'REF1', status: 'SUCCESS' };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => setToken('A'.repeat(43)));
afterEach(() => { clearSession(); window.history.replaceState({}, '', '/'); });
/** Expose location for URL assertions, not component internals. */
function Location() { return <output aria-label="History URL">{useLocation().search}</output>; }
/** Mount the same router contract as the application. */
function setup(path = '/transactions', accountId?: string) {
  render(<MemoryRouter initialEntries={[path]}><HistoryPage accountId={accountId} /><Location /></MemoryRouter>);
  return userEvent.setup();
}
it('shows loading then all journal fields from the server and restores bookmarked controls', async () => {
  let resolve!: (value: Response) => void;
  const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(done => { resolve = done; }));
  setup('/transactions?accountId=A1001&query=REF&type=DEPOSIT&page=1&size=1');
  expect(screen.getByText('Loading history…')).toHaveAttribute('role', 'status');
  expect(screen.queryByText('10.01')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Search history')).toHaveValue('REF');
  expect(screen.getByLabelText('Account ID')).toHaveValue('A1001');
  expect(screen.getByLabelText('Transaction type')).toHaveValue('DEPOSIT');
  await act(async () => resolve(response({ items: [item], total: 2, page: 1, size: 1 })));
  expect(screen.getByText('REF1')).toBeVisible();
  expect(screen.getByText('10.01')).toBeVisible();
  expect(screen.getByText('2 matching transactions · Page 2')).toHaveAttribute('role', 'status');
  expect(fetch.mock.calls[0][0]).toContain('accountId=A1001&query=REF&type=DEPOSIT&page=1&size=1');
  expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled();
});
it('changes filters in the URL, resets page, paginates and clears all history filters', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
    const p = new URL(String(url), 'http://test').searchParams;
    return response({ items: [item], total: 3, page: Number(p.get('page')), size: Number(p.get('size')) });
  });
  const user = setup('/transactions?size=1');
  await screen.findByText('REF1');
  expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Next page' }));
  await waitFor(() => expect(screen.getByLabelText('History URL')).toHaveTextContent('page=1'));
  await screen.findByText('REF1');
  await user.type(screen.getByLabelText('Search history'), 'REF');
  await user.type(screen.getByLabelText('Account ID'), 'A1001');
  await user.click(screen.getByRole('button', { name: 'Search history' }));
  await waitFor(() => expect(screen.getByLabelText('History URL')).toHaveTextContent('query=REF&accountId=A1001'));
  expect(screen.getByLabelText('History URL')).not.toHaveTextContent('page=1');
  await user.selectOptions(screen.getByLabelText('Transaction type'), 'DEPOSIT');
  await screen.findByText('REF1');
  expect(fetch.mock.calls.at(-1)?.[0]).toContain('type=DEPOSIT');
  await user.click(screen.getByRole('button', { name: 'Clear history filters' }));
  expect(screen.getByLabelText('Search history')).toHaveValue('');
  expect(screen.getByLabelText('Account ID')).toHaveValue('');
  expect(screen.getByLabelText('History URL')).toHaveTextContent('');
});
it('shows useful empty feedback and a money action, not fabricated rows', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ items: [], total: 0, page: 0, size: 20 }));
  setup();
  expect(await screen.findByText('No transactions yet')).toBeVisible();
  expect(screen.getByRole('link', { name: 'Move money' })).toHaveAttribute('href', '/transactions/new');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
});
it('reports foreign-account errors and retries with URL filters preserved', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response({ message: 'Account not found' }, 404))
    .mockResolvedValueOnce(response({ items: [item], total: 1, page: 0, size: 20 }));
  const user = setup('/transactions?accountId=A1001');
  expect(await screen.findByRole('alert')).toHaveTextContent('Account not found');
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Retry history' }));
  expect(await screen.findByText('REF1')).toBeVisible();
  expect(fetch.mock.calls[1][0]).toContain('accountId=A1001');
});
it.each(['page=-1', 'size=0', 'size=101', 'page=abc', 'type=OTHER'])('rejects invalid URL %s locally and allows clear recovery', async query => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ items: [], total: 0, page: 0, size: 20 }));
  const user = setup(`/transactions?${query}`);
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose valid history');
  expect(fetch).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Clear history filters' }));
  expect(await screen.findByText('No transactions yet')).toBeVisible();
});
it('keeps a fixed owned account after clear and hides an editable account override', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ items: [], total: 0, page: 0, size: 20 }));
  const user = setup('/accounts/A1001?query=REF&accountId=foreign', 'A1001');
  await screen.findByText('No matching transactions');
  expect(screen.queryByLabelText('Account ID')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Clear history filters' }));
  await waitFor(() => expect(fetch.mock.calls.at(-1)?.[0]).toBe('/api/v1/transactions?accountId=A1001&page=0&size=20'));
});
it('suppresses late history after authority is cleared', async () => {
  let resolve!: (value: Response) => void;
  vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(done => { resolve = done; }));
  setup();
  act(() => clearSession());
  await act(async () => resolve(response({ items: [item], total: 1, page: 0, size: 20 })));
  expect(screen.queryByText('REF1')).not.toBeInTheDocument();
});
it('protects the actual history route and exposes its navigation entry', async () => {
  clearSession();
  const fetch = vi.spyOn(globalThis, 'fetch');
  window.history.replaceState({}, '', '/transactions');
  render(<App />);
  await waitFor(() => expect(window.location.pathname).toBe('/login'));
  expect(screen.getByRole('link', { name: 'History' })).toHaveAttribute('href', '/transactions');
  expect(fetch).not.toHaveBeenCalled();
});
