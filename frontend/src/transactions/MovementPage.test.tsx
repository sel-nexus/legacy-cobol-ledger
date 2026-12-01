/** Exercise movement through the real router and transport, mocking only HTTP responses. */
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { SESSION_KEY } from '../api';
import type { Account, PostingResult } from '../types';

const identity = { id: 'owner', name: 'Customer', email: 'customer@example.com' };
const account: Account = { id: 'A1001', label: 'Everyday', customerName: 'Customer', status: 'ACTIVE', openingCents: 0, balanceCents: 100 };
const confirmed: PostingResult = { reference: 'TEST-1', accounts: [{ ...account, balanceCents: 125 }], transactions: [
  { id: 12, accountId: account.id, type: 'DEPOSIT', amountCents: 25, reference: 'TEST-1', date: '2026-11-05', status: 'COMPLETED', balanceAfterCents: 125 },
] };
/** Return a real Response with the shared JSON wire shape. */
function response(body: unknown, status = 200): Response { return new Response(JSON.stringify(body), { status }); }
/** Mount the authenticated route without bypassing session validation. */
function setup() {
  window.history.replaceState({}, '', '/movements/new');
  render(<App />);
  return userEvent.setup();
}
/** Fill a valid exact-text request using visible controls. */
async function fill(user: ReturnType<typeof userEvent.setup>, amount = '0.25', reference = 'TEST-1') {
  await screen.findByLabelText('Amount in units');
  await user.type(screen.getByLabelText('Amount in units'), amount);
  await user.type(screen.getByLabelText('Reference'), reference);
}
beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem(SESSION_KEY, 'owned-session');
});

describe('posting movement', () => {
  it('posts exact text with a UUID and confirms the created leg and updated account', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ items: [account], totalBalanceCents: 100 })).mockResolvedValueOnce(response(confirmed, 201));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    const confirmation = await screen.findByRole('region', { name: 'Posting confirmation' });
    expect(confirmation).toHaveTextContent('Reference TEST-1');
    expect(within(confirmation).getByRole('article', { name: 'Created transaction' })).toHaveTextContent('Deposit: 0.25 units');
    expect(confirmation).toHaveTextContent('Updated balance: 1.25 units');
    const options = fetch.mock.calls[2][1]!;
    expect(JSON.parse(options.body as string)).toEqual({ accountId: 'A1001', type: 'DEPOSIT', amount: '0.25', reference: 'TEST-1' });
    expect(options.headers).toEqual({ Authorization: 'Bearer owned-session', 'Content-Type': 'application/json', 'Idempotency-Key': expect.stringMatching(/^[0-9a-f-]{36}$/) });
  });

  it('retains the exact key and payload after ambiguous timeout and creates a new key only for new intent', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ items: [account], totalBalanceCents: 100 }))
      .mockRejectedValueOnce(new TypeError('timeout')).mockResolvedValueOnce(response(confirmed, 201))
      .mockResolvedValueOnce(response({ ...confirmed, reference: 'TEST-2' }, 201));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach Ledger');
    expect(screen.getByLabelText('Amount in units')).toBeDisabled();
    expect(screen.getByLabelText('Reference')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'New movement' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry same movement' }));
    await screen.findByRole('region', { name: 'Posting confirmation' });
    expect(fetch.mock.calls[3][1]).toEqual(fetch.mock.calls[2][1]);
    await user.click(screen.getByRole('button', { name: 'New movement' }));
    expect(screen.getByText(/Current balance: 1.25 units/)).toBeVisible();
    await fill(user, '0.25', 'TEST-2');
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    await screen.findByRole('heading', { name: 'Reference TEST-2' });
    expect((fetch.mock.calls[4][1]!.headers as Record<string, string>)['Idempotency-Key'])
      .not.toBe((fetch.mock.calls[2][1]!.headers as Record<string, string>)['Idempotency-Key']);
  });

  it('disables duplicate submission while posting and retains retry identity for a 500 response', async () => {
    let resolve!: (value: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ items: [account], totalBalanceCents: 100 }))
      .mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }))
      .mockResolvedValueOnce(response(confirmed, 201));
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    expect(screen.getByRole('button', { name: 'Posting…' })).toBeDisabled();
    await act(async () => { resolve(response({ code: 'INTERNAL_ERROR', message: 'Try again later.', fields: {} }, 500)); });
    await screen.findByRole('button', { name: 'Retry same movement' });
    await user.click(screen.getByRole('button', { name: 'Retry same movement' }));
    await screen.findByRole('region', { name: 'Posting confirmation' });
    expect(fetch.mock.calls[3][1]).toEqual(fetch.mock.calls[2][1]);
  });

  it.each(['0', '-1', '1.001', '1e2', ' 1', '.50', '10000000000'])('rejects invalid amount %s locally without sending a posting', async amount => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ items: [account], totalBalanceCents: 100 }));
    const user = setup(); await fill(user, amount);
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('positive decimal');
    expect(screen.getByLabelText('Amount in units')).toHaveAttribute('aria-invalid', 'true');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('associates invalid reference errors and preserves editable text on definitive rejection', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ items: [account], totalBalanceCents: 100 }))
      .mockResolvedValueOnce(response({ code: 'DUPLICATE_REFERENCE', message: 'This reference has already been used.', fields: {} }, 409));
    const user = setup(); await fill(user, '0.25', 'HAS SPACE');
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('1–24 ASCII');
    expect(screen.getByLabelText('Reference')).toHaveAttribute('aria-describedby', 'reference-error');
    await user.clear(screen.getByLabelText('Reference'));
    await user.type(screen.getByLabelText('Reference'), 'TEST-1');
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('already been used');
    expect(screen.getByLabelText('Reference')).toBeEnabled();
    expect(screen.getByLabelText('Reference')).toHaveValue('TEST-1');
    expect(screen.queryByRole('region', { name: 'Posting confirmation' })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each(['INSUFFICIENT_FUNDS', 'ACCOUNT_FROZEN'])('shows %s safely with frozen status and no false confirmation', async code => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ items: [{ ...account, status: 'FROZEN' }], totalBalanceCents: 100 }))
      .mockResolvedValueOnce(response({ code, message: code === 'ACCOUNT_FROZEN' ? 'Frozen account.' : 'Insufficient funds.', fields: {} }, 409));
    const user = setup(); await fill(user);
    expect(screen.getByRole('option', { name: /Frozen/ })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Movement'), 'WITHDRAW');
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Movement')).toBeEnabled();
    expect(screen.queryByRole('region', { name: 'Posting confirmation' })).not.toBeInTheDocument();
  });

  it('supports account-loading retry and first-account creation link without fabricating accounts', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity)).mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(response({ items: [], totalBalanceCents: 0 }));
    const user = setup();
    await screen.findByRole('alert');
    expect(screen.queryByLabelText('Amount in units')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry accounts' }));
    await screen.findByRole('heading', { name: 'Create an account first' });
    expect(screen.getByRole('link', { name: 'Create account' })).toHaveAttribute('href', '/accounts/new');
  });

  it('denies unauthenticated route access', async () => {
    sessionStorage.clear();
    const fetch = vi.spyOn(globalThis, 'fetch'); setup();
    await screen.findByRole('heading', { name: 'Welcome back.' });
    await waitFor(() => expect(fetch).not.toHaveBeenCalled());
  });
});
