/** Verify creation through the real HTTP client with isolated network-boundary responses. */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { clearSession, getToken, setToken } from '../identity/session';
import CreateAccountPage from './CreateAccountPage';
import DashboardPage from './DashboardPage';
import { createAccount } from './api';
import type { Account } from '../types';

const account: Account = { id: 'ACC-11111111-1111-4111-8111-111111111111', name: 'Rainy day',
  customerId: 'owner-id', customerName: 'Creation Customer', status: 'ACTIVE', balance: '0.00' };
/** Return an HTTP-shaped response without mocking the application's own API module. */
const response = (body: unknown, status = 201) => new Response(JSON.stringify(body), { status });
beforeEach(() => setToken('A'.repeat(43)));
afterEach(() => { clearSession(); window.history.replaceState({}, '', '/'); });
/** Mount creation and dashboard routes so return navigation performs a fresh server read. */
function setup() {
  render(
    <MemoryRouter initialEntries={['/accounts/new']}>
      <Routes>
        <Route path="/accounts/new" element={<CreateAccountPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
      </Routes>
    </MemoryRouter>
  );
  return userEvent.setup();
}

describe('account creation', () => {
  it('labels the required name and rejects blank submission without a network write', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const user = setup();
    const input = screen.getByLabelText('Account name');
    expect(input).toHaveAttribute('aria-required', 'true');
    expect(input).toHaveAttribute('maxlength', '100');
    await user.type(input, '   ');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Account name is required');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'create-account-name-error');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('disables repeated submission while pending, confirms server data, then freshly reads the dashboard', async () => {
    let resolve!: (value: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(new Promise(done => { resolve = done; }))
      .mockResolvedValueOnce(response({ items: [account] }, 200))
      // Dashboard now reads recent activity independently after its account read.
      .mockResolvedValueOnce(response({ items: [], total: 0, page: 0, size: 5 }, 200));
    const user = setup();
    await user.type(screen.getByLabelText('Account name'), '  Rainy day  ');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByRole('button', { name: 'Creating account…' })).toBeDisabled();
    expect(screen.getByLabelText('Account name')).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Saving your account');
    expect(screen.queryByText('Account created')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Creating account…' }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1]?.body as string)).toEqual({ name: 'Rainy day' });
    expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Authorization')).toBe(`Bearer ${'A'.repeat(43)}`);
    await act(async () => resolve(response(account)));
    expect(screen.getByRole('status')).toHaveTextContent(account.id);
    expect(screen.getByRole('status')).toHaveTextContent(`${account.customerName} · Active · Balance 0.00`);
    await user.click(screen.getByRole('link', { name: 'Go to dashboard' }));
    const card = await screen.findByRole('article', { name: account.name });
    expect(card).toHaveAttribute('aria-labelledby', `account-${account.id}`);
    expect(within(card).getByText(`Account · ****${account.id.slice(-4)}`)).toBeVisible();
    expect(within(card).getByText('0.00')).toBeVisible();
    expect(fetch.mock.calls[1][0]).toBe('/api/v1/accounts');
    expect(fetch.mock.calls[1][1]?.method).not.toBe('POST');
  });
  it('preserves the name after server field validation and permits correction', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response({ message: 'Check account name', errors: { name: 'Name rejected' } }, 400))
      .mockResolvedValueOnce(response(account));
    const user = setup();
    await user.type(screen.getByLabelText('Account name'), 'Rejected');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByText('Name rejected');
    expect(screen.getByLabelText('Account name')).toHaveValue('Rejected');
    expect(screen.getByLabelText('Account name')).toHaveAttribute('aria-invalid', 'true');
    await user.clear(screen.getByLabelText('Account name'));
    await user.type(screen.getByLabelText('Account name'), 'Rainy day');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Account created')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
  it('reports offline failures without fabricating success and retains input for recovery', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    const user = setup();
    await user.type(screen.getByLabelText('Account name'), 'Rainy day');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to connect');
    expect(screen.getByLabelText('Account name')).toHaveValue('Rainy day');
    expect(screen.getByRole('button', { name: 'Create account' })).toBeEnabled();
    expect(screen.queryByText('Account created')).not.toBeInTheDocument();
  });
  it.each([null, {}, { ...account, balance: 0 }, { ...account, balance: '1.00' },
    { ...account, status: 'FROZEN' }, { ...account, customerName: '' }, { ...account, id: '' }])
    ('rejects incomplete or nonzero creation response %j', async body => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(response(body));
      const user = setup();
      await user.type(screen.getByLabelText('Account name'), 'Rainy day');
      await user.click(screen.getByRole('button', { name: 'Create account' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Check your accounts before trying again');
      expect(screen.queryByText('Account created')).not.toBeInTheDocument();
    });
  it('clears expired authority on a protected 401', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ message: 'Sign in to continue' }, 401));
    await expect(createAccount('Rainy day')).rejects.toThrow('Sign in to continue');
    expect(getToken()).toBeNull();
  });
  it('does not display a late confirmation after authority changes', async () => {
    let resolve!: (value: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise(done => { resolve = done; }));
    const user = setup();
    await user.type(screen.getByLabelText('Account name'), 'Rainy day');
    await user.click(screen.getByRole('button', { name: 'Create account' }));
    act(() => clearSession());
    await act(async () => resolve(response(account)));
    expect(screen.queryByText('Account created')).not.toBeInTheDocument();
  });
  it('projects only safe creation fields and accepts the 100-character boundary', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response({ ...account, name: 'x'.repeat(100), ownerId: 'hidden' }));
    expect(await createAccount('x'.repeat(100))).toEqual({ ...account, name: 'x'.repeat(100) });
    expect(fetch.mock.calls[0][0]).toBe('/api/v1/accounts');
    expect(fetch.mock.calls[0][1]?.method).toBe('POST');
  });
  it('protects the real creation route and provides the navbar entry', async () => {
    clearSession();
    const fetch = vi.spyOn(globalThis, 'fetch');
    window.history.replaceState({}, '', '/accounts/new');
    render(<App />);
    await waitFor(() => expect(window.location.pathname).toBe('/login'));
    expect(screen.queryByLabelText('Account name')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/accounts/new');
    expect(fetch).not.toHaveBeenCalled();
  });
});
