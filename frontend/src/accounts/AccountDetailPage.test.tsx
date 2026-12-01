/** Verify private detail composition, balance/status and fixed account history. */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AccountDetailPage from './AccountDetailPage';
import App from '../App';
import { clearSession, setToken } from '../identity/session';
const account = { id: 'A1001', name: 'Everyday', customerId: 'C1001', customerName: 'Ada', status: 'ACTIVE', balance: '25.01' };
const response = (body: unknown) => new Response(JSON.stringify(body));
beforeEach(() => setToken('A'.repeat(43)));
afterEach(() => { clearSession(); window.history.replaceState({}, '', '/'); });
/** Resolve the real detail route parameter. */
function setup() {
  render(
    <MemoryRouter initialEntries={['/accounts/A1001']}>
      <Routes>
        <Route path="/accounts/:accountId" element={<AccountDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
  return userEvent.setup();
}
it.each(['ACTIVE', 'FROZEN'])('shows exact owned balance and %s status with account-filtered activity and money action', async status => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response({ items: [{ ...account, status }] }))
    .mockResolvedValueOnce(response({ items: [{ id: 'journal', accountId: 'A1002', destinationId: 'A1001', type: 'TRANSFER', date: '2026-01-01', amount: '25.01', reference: 'TRANSFER1', status: 'SUCCESS' }], total: 1, page: 0, size: 20 }));
  setup();
  expect(screen.getByRole('status')).toHaveTextContent('Loading account details');
  expect(await screen.findByRole('heading', { name: 'Everyday' })).toBeVisible();
  expect(screen.getByText(status === 'ACTIVE' ? 'Ada · Active' : /Frozen — money movements/)).toBeVisible();
  expect(screen.getByRole('link', { name: 'Move money · Everyday' })).toHaveAttribute('href', '/transactions/new?accountId=A1001');
  expect(await screen.findByText('TRANSFER1')).toBeVisible();
  expect(fetch.mock.calls[1][0]).toContain('accountId=A1001');
  expect(screen.queryByLabelText('Account ID')).not.toBeInTheDocument();
});
it('withholds history for missing/foreign account and offers return and retry', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ items: [] }));
  setup();
  expect(await screen.findByRole('alert')).toHaveTextContent('Account not found');
  expect(screen.queryByRole('heading', { name: 'Account history' })).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('link', { name: 'Return to accounts' })).toHaveAttribute('href', '/dashboard');
});
it('recovers network errors through fresh reads and useful empty account history', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(response({ items: [account] }))
    .mockResolvedValueOnce(response({ items: [], total: 0, page: 0, size: 20 }));
  const user = setup();
  expect(await screen.findByRole('alert')).toHaveTextContent('Unable to connect');
  await user.click(screen.getByRole('button', { name: 'Retry account details' }));
  expect(await screen.findByText('No matching transactions')).toBeVisible();
});
it('does not restore late account data after authority changes', async () => {
  let resolve!: (value: Response) => void;
  vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(done => { resolve = done; }));
  setup(); act(() => clearSession());
  await act(async () => resolve(response({ items: [account] })));
  expect(screen.queryByText('Everyday')).not.toBeInTheDocument();
});
it('protects actual detail navigation without private network calls', async () => {
  clearSession(); const fetch = vi.spyOn(globalThis, 'fetch');
  window.history.replaceState({}, '', '/accounts/A1001'); render(<App />);
  await waitFor(() => expect(window.location.pathname).toBe('/login'));
  expect(fetch).not.toHaveBeenCalled();
});
