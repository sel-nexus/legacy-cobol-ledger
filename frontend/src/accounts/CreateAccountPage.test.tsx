/** Exercise creation through the production router and HTTP transport, not a stubbed client. */
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { SESSION_KEY } from '../api';
import { createAccount } from './accountsApi';
import type { Account } from '../types';

const identity = { id: 'customer-id', name: 'Account customer', email: 'customer@example.com' };
const account: Account = { id: 'ACC-created', label: 'Everyday savings', customerName: identity.name, status: 'ACTIVE', openingCents: 0, balanceCents: 0 };

/** Build an actual fetch response with the public wire contract. */
function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}
/** Enter through the existing protected route and bearer session boundary. */
function setup(path = '/accounts/new') {
  window.history.replaceState({}, '', path);
  return { ...render(<App />), user: userEvent.setup() };
}
beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem(SESSION_KEY, 'creation-session');
});

describe('account creation', () => {
  it('submits only a trimmed label and confirms the real response before dashboard readback', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response(account, 201))
      .mockResolvedValueOnce(response({ items: [account], totalBalanceCents: 0 }));
    const { user } = setup();
    await user.type(await screen.findByLabelText('Account label'), '  Everyday savings  ');
    await user.click(screen.getByRole('button', { name: /^Create account$/ }));
    const confirmation = await screen.findByRole('region', { name: 'Created account' });
    expect(confirmation).toHaveTextContent('Account created.');
    expect(confirmation).toHaveTextContent(account.id);
    expect(confirmation).toHaveTextContent(identity.name);
    expect(confirmation).toHaveTextContent('Active');
    expect(confirmation).toHaveTextContent('Opening balance: 0.00 units');
    expect(within(confirmation).getByText('0.00 units', { exact: true })).toBeVisible();
    expect(fetch).toHaveBeenNthCalledWith(2, expect.stringMatching(/\/accounts$/), {
      method: 'POST', headers: { Authorization: 'Bearer creation-session', 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: 'Everyday savings' }),
    });
    expect(screen.queryByRole('link', { name: /view details/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /^View your accounts$/ }));
    expect(await screen.findByRole('article', { name: `Account ${account.id}` })).toHaveTextContent(account.label);
    expect(window.location.pathname).toBe('/dashboard');
  });

  it.each(['', '   ', 'x'.repeat(41)])('rejects invalid label %j with associated feedback and no POST', async label => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response(identity));
    const { user } = setup();
    const input = await screen.findByLabelText('Account label');
    if (label) await user.type(input, label);
    await user.click(screen.getByRole('button', { name: /^Create account$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('1–40 characters');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'account-label-hint account-label-error');
    expect(input).toHaveFocus();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['x', 'x'.repeat(40)])('accepts the boundary label %j', async label => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ ...account, label }, 201));
    const { user } = setup();
    await user.type(await screen.findByLabelText('Account label'), label);
    await user.click(screen.getByRole('button', { name: /^Create account$/ }));
    expect(await screen.findByRole('heading', { name: label })).toBeVisible();
  });

  it.each(['<script>alert(1)</script>', '<img src=x onerror=alert(1)>'])('renders returned markup %j as literal text, never executable DOM', async label => {
    const returnedLabel = `${label}!`;
    const returnedAccount: Account = { ...account, label: returnedLabel };
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => response(identity))
      .mockImplementationOnce(async () => response(returnedAccount, 201));
    const { user, container } = setup();
    await user.type(await screen.findByLabelText('Account label'), `  ${label}  `);
    await user.click(screen.getByRole('button', { name: /^Create account$/ }));
    const confirmation = await screen.findByRole('region', { name: 'Created account' });
    const heading = within(confirmation).getByRole('heading', { name: returnedLabel });
    expect(heading).toBeVisible();
    expect(heading.textContent).toBe(returnedLabel);
    expect(heading.childElementCount).toBe(0);
    expect(container.querySelectorAll('script, img, [onerror], [onload]')).toHaveLength(0);
    expect(fetch).toHaveBeenNthCalledWith(2, expect.stringMatching(/\/accounts$/), {
      method: 'POST', headers: { Authorization: 'Bearer creation-session', 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    });
  });

  it('disables the form while pending and never fabricates a success snapshot', async () => {
    let resolve!: (value: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
    const { user } = setup();
    const input = await screen.findByLabelText('Account label');
    await user.type(input, account.label);
    await user.dblClick(screen.getByRole('button', { name: /^Create account$/ }));
    expect(screen.getByRole('button', { name: 'Creating account…' })).toBeDisabled();
    expect(input).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Creating your account…');
    expect(screen.queryByRole('region', { name: 'Created account' })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(async () => { resolve(response(account, 201)); });
    await screen.findByRole('region', { name: 'Created account' });
  });

  it('retains input after network and field rejection, then permits a corrected retry', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(response({ code: 'VALIDATION_ERROR', message: 'Check the account label.', fields: { label: 'Choose a valid label.' } }, 400))
      .mockResolvedValueOnce(response(account, 201));
    const { user } = setup();
    const input = await screen.findByLabelText('Account label');
    await user.type(input, account.label);
    await user.click(screen.getByRole('button', { name: /^Create account$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach Ledger');
    expect(input).toHaveValue(account.label);
    await user.click(screen.getByRole('button', { name: /^Create account$/ }));
    expect(await screen.findByText('Choose a valid label.')).toHaveAttribute('role', 'alert');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    await user.clear(input);
    await user.type(input, account.label);
    await user.click(screen.getByRole('button', { name: /^Create account$/ }));
    await screen.findByRole('region', { name: 'Created account' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('exposes a working first-account link and allows cancellation without POST', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockImplementation(async () => response({ items: [], totalBalanceCents: 0 }));
    const { user } = setup('/dashboard');
    await user.click(await screen.findByRole('link', { name: /^Create account$/ }));
    await screen.findByLabelText('Account label');
    await user.click(screen.getByRole('link', { name: 'Back to your accounts' }));
    await screen.findByRole('heading', { name: 'Your first account starts here' });
    expect(fetch.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
  });

  it('denies anonymous entry and removes the creation form after a server 401', async () => {
    sessionStorage.clear();
    const fetch = vi.spyOn(globalThis, 'fetch');
    const first = setup();
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(fetch).not.toHaveBeenCalled();
    first.unmount();
    sessionStorage.setItem(SESSION_KEY, 'creation-session');
    fetch.mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ code: 'UNAUTHENTICATED', message: 'Sign in to continue.', fields: {} }, 401));
    const { user } = setup();
    await user.type(await screen.findByLabelText('Account label'), account.label);
    await user.click(screen.getByRole('button', { name: /^Create account$/ }));
    await screen.findByRole('heading', { name: 'Welcome back.' });
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(screen.queryByLabelText('Account label')).not.toBeInTheDocument();
  });

  it('propagates unreadable responses rather than treating them as confirmed creation', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('not json', { status: 201 }));
    await expect(createAccount({ label: 'Savings' })).rejects.toThrow('unreadable response');
  });
});
