/** Exercise movement through the real router and transport, mocking only HTTP responses. */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { SESSION_KEY } from '../api';
import { pendingStorageKey } from '../transactions/pendingIntent';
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

  it.each([
    ['corrupt JSON', '{broken'],
    ['null', 'null'],
    ['invalid body', JSON.stringify({ key: '12345678-1234-1234-1234-123456789abc', body: { accountId: account.id, type: 'DEPOSIT', amount: '0', reference: 'TEST-1' } })],
    ...['-'.repeat(36), 'a'.repeat(36), '1234567-12345-1234-1234-123456789abc', '12345678-1234-1234-1234-123456789abg'].map(key => [
      `invalid key ${key}`, JSON.stringify({ key, body: { accountId: account.id, type: 'DEPOSIT', amount: '0.25', reference: 'TEST-1' } }),
    ]),
  ])('discards %s on mount with editable controls and no automatic POST', async (_name, stored) => {
    const scope = await pendingStorageKey('owned-session', 'movement');
    sessionStorage.setItem(scope, stored);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ items: [account], totalBalanceCents: 100 }));
    const user = setup();
    await screen.findByRole('button', { name: 'Post movement' });
    for (const label of ['Account', 'Movement', 'Amount in units', 'Reference']) expect(screen.getByLabelText(label)).toBeEnabled();
    expect(screen.getByLabelText('Amount in units')).toHaveValue('');
    expect(screen.getByLabelText('Reference')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Retry same movement' })).not.toBeInTheDocument();
    expect(sessionStorage.getItem(scope)).toBeNull();
    await fill(user);
    expect(screen.getByLabelText('Amount in units')).toHaveValue('0.25');
    expect(fetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
  });

  it.each(['{broken', 'null', JSON.stringify({ key: '12345678-1234-1234-1234-123456789abc', body: null })])(
    'keeps confirmed success unambiguous when in-flight storage becomes %s', async stored => {
      const scope = await pendingStorageKey('owned-session', 'movement');
      let resolve!: (value: Response) => void;
      const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
        .mockResolvedValueOnce(response({ items: [account], totalBalanceCents: 100 }))
        .mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
      const user = setup();
      await fill(user);
      await user.click(screen.getByRole('button', { name: 'Post movement' }));
      expect(screen.getByRole('button', { name: 'Posting…' })).toBeDisabled();
      const request = fetch.mock.calls[2][1]!;
      expect(JSON.parse(sessionStorage.getItem(scope)!)).toEqual({ body: JSON.parse(request.body as string), key: (request.headers as Record<string, string>)['Idempotency-Key'] });
      sessionStorage.setItem(scope, stored);
      await act(async () => { resolve(response(confirmed, 201)); });
      expect(await screen.findByRole('region', { name: 'Posting confirmation' })).toHaveTextContent('Movement completed.');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Retry same movement' })).not.toBeInTheDocument();
      expect(sessionStorage.getItem(scope)).toBeNull();
      await user.click(screen.getByRole('button', { name: 'New movement' }));
      expect(screen.getByLabelText('Amount in units')).toBeEnabled();
      expect(fetch).toHaveBeenCalledTimes(3);
    },
  );

  it.each(['success', 'rejection'])('preserves a newer different-key exact intent after old %s and remount', async outcome => {
    const scope = await pendingStorageKey('owned-session', 'movement');
    const newer = { key: '12345678-1234-1234-1234-123456789abc', body: { accountId: account.id, type: 'WITHDRAW', amount: '000.50', reference: 'NEW-INTENT' } };
    const saved = JSON.stringify(newer);
    let readAccounts = [account];
    let resolve!: (value: Response) => void;
    const posts: RequestInit[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      if (options?.method === 'POST') {
        posts.push(options);
        if (posts.length === 1) return new Promise<Response>(done => { resolve = done; });
        throw new TypeError('lost newer response');
      }
      return String(input).endsWith('/auth/me') ? response(identity)
        : response({ items: readAccounts, totalBalanceCents: readAccounts[0].balanceCents });
    });
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    expect(JSON.parse(posts[0].body as string)).toEqual({ accountId: account.id, type: 'DEPOSIT', amount: '0.25', reference: 'TEST-1' });
    expect((posts[0].headers as Record<string, string>)['Idempotency-Key']).not.toBe(newer.key);
    sessionStorage.setItem(scope, saved);
    if (outcome === 'success') readAccounts = confirmed.accounts;
    await act(async () => { resolve(outcome === 'success' ? response(confirmed, 201) : response({ code: 'DUPLICATE_REFERENCE', message: 'Definite rejection', fields: {} }, 409)); });
    if (outcome === 'success') await screen.findByRole('region', { name: 'Posting confirmation' });
    else expect(await screen.findByRole('alert')).toHaveTextContent('Definite rejection');
    expect(sessionStorage.getItem(scope)).toBe(saved);
    cleanup();
    setup();
    await screen.findByRole('button', { name: 'Retry same movement' });
    expect(screen.getByLabelText('Account')).toHaveValue(newer.body.accountId);
    expect(screen.getByLabelText('Movement')).toHaveValue(newer.body.type);
    expect(screen.getByLabelText('Amount in units')).toHaveValue(newer.body.amount);
    expect(screen.getByLabelText('Reference')).toHaveValue(newer.body.reference);
    for (const label of ['Account', 'Movement', 'Amount in units', 'Reference']) expect(screen.getByLabelText(label)).toBeDisabled();
    expect(posts).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Retry same movement' }));
    await screen.findByRole('alert');
    expect(posts).toHaveLength(2);
    expect(posts[1].body).toBe(JSON.stringify(newer.body));
    expect((posts[1].headers as Record<string, string>)['Idempotency-Key']).toBe(newer.key);
    expect(sessionStorage.getItem(scope)).toBe(saved);
  });

  it.each(['success', 'rejection'])('restores exact locked intent after navigation and reload, then clears on %s', async outcome => {
    const scope = await pendingStorageKey('owned-session', 'movement');
    const withdrawal: PostingResult = {
      ...confirmed,
      accounts: [{ ...account, balanceCents: account.balanceCents - 25 }],
      transactions: [{ ...confirmed.transactions[0], type: 'WITHDRAW', balanceAfterCents: account.balanceCents - 25 }],
    };
    const posts: RequestInit[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      if (options?.method === 'POST') {
        posts.push(options);
        if (posts.length === 1) throw new TypeError('lost delivery');
        return outcome === 'success' ? response(withdrawal, 201)
          : response({ code: 'DUPLICATE_REFERENCE', message: 'Definite rejection', fields: {} }, 409);
      }
      if (String(input).endsWith('/auth/me')) return response(identity);
      if (String(input).includes('/transactions')) return response({ items: [], totalElements: 0, totalPages: 0, page: 0 });
      return response({ items: [account], totalBalanceCents: 100 });
    });
    const user = setup();
    await fill(user, '000.25', 'TEST-1');
    await user.selectOptions(screen.getByLabelText('Movement'), 'WITHDRAW');
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    await screen.findByRole('button', { name: 'Retry same movement' });
    const saved = sessionStorage.getItem(scope)!;
    expect(JSON.parse(saved)).toEqual({ body: JSON.parse(posts[0].body as string), key: (posts[0].headers as Record<string, string>)['Idempotency-Key'] });
    expect(scope + saved).not.toContain('owned-session');
    await user.click(screen.getByRole('link', { name: 'Back to accounts' }));
    await screen.findByRole('heading', { name: 'Account overview' });
    await user.click(screen.getByRole('link', { name: 'Deposit or withdraw' }));
    await screen.findByRole('button', { name: 'Retry same movement' });
    cleanup(); // A fresh mount represents a full reload; sessionStorage survives.
    setup();
    await screen.findByRole('button', { name: 'Retry same movement' });
    expect(screen.getByLabelText('Account')).toHaveValue('A1001');
    expect(screen.getByLabelText('Movement')).toHaveValue('WITHDRAW');
    expect(screen.getByLabelText('Amount in units')).toHaveValue('000.25');
    expect(screen.getByLabelText('Reference')).toHaveValue('TEST-1');
    for (const label of ['Account', 'Movement', 'Amount in units', 'Reference']) expect(screen.getByLabelText(label)).toBeDisabled();
    expect(posts).toHaveLength(1); // Restoration never posts automatically.
    await user.click(screen.getByRole('button', { name: 'Retry same movement' }));
    if (outcome === 'success') {
      const region = await screen.findByRole('region', { name: 'Posting confirmation' });
      expect(region).toHaveTextContent('Withdrawal: 0.25 units');
      expect(region).toHaveTextContent('Updated balance: 0.75 units');
    }
    else {
      expect(await screen.findByRole('alert')).toHaveTextContent('Definite rejection');
      expect(screen.getByLabelText('Reference')).toBeEnabled();
    }
    expect(posts[1]).toEqual(posts[0]);
    expect(sessionStorage.getItem(scope)).toBeNull();
    cleanup();
    setup();
    await screen.findByRole('button', { name: 'Post movement' });
    expect(screen.getByLabelText('Amount in units')).toHaveValue('');
  });

  it('does not replay a pending request under a changed server token', async () => {
    const posts: RequestInit[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      if (options?.method === 'POST') { posts.push(options); throw new TypeError('lost'); }
      return String(input).endsWith('/auth/me') ? response(identity)
        : response({ items: [account], totalBalanceCents: 100 });
    });
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Post movement' }));
    await screen.findByRole('button', { name: 'Retry same movement' });
    sessionStorage.setItem(SESSION_KEY, 'another-session');
    await user.click(screen.getByRole('button', { name: 'Retry same movement' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your session changed');
    expect(posts).toHaveLength(1);
    cleanup();
    setup();
    await screen.findByRole('button', { name: 'Post movement' });
    expect(screen.getByLabelText('Reference')).toHaveValue('');
    expect(screen.getByLabelText('Amount in units')).toBeEnabled();
    expect(posts).toHaveLength(1);
  });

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
    expect(options.headers).toEqual({ Authorization: 'Bearer owned-session', 'Content-Type': 'application/json', 'Idempotency-Key': expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/) });
  });

  it('retains the exact key and payload after ambiguous timeout and creates a new key only for new intent', async () => {
    const secondConfirmed: PostingResult = {
      reference: 'TEST-2',
      accounts: [{ ...account, balanceCents: 150 }],
      transactions: [{ ...confirmed.transactions[0], id: 13, reference: 'TEST-2', balanceAfterCents: 150 }],
    };
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response(identity))
      .mockResolvedValueOnce(response({ items: [account], totalBalanceCents: 100 }))
      .mockRejectedValueOnce(new TypeError('timeout')).mockResolvedValueOnce(response(confirmed, 201))
      .mockResolvedValueOnce(response(secondConfirmed, 201));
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
    const confirmation = screen.getByRole('region', { name: 'Posting confirmation' });
    const leg = within(confirmation).getByRole('article', { name: 'Created transaction' });
    expect(leg).toHaveTextContent(account.id);
    expect(leg).toHaveTextContent('Deposit: 0.25 units');
    expect(leg).toHaveTextContent('COMPLETED');
    expect(leg).toHaveTextContent('Updated balance: 1.50 units');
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
