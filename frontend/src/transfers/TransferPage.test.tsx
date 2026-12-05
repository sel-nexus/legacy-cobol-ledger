/** Exercise the actual transfer route and transport with fresh HTTP responses per request. */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { SESSION_KEY } from '../api';
import { pendingStorageKey } from '../transactions/pendingIntent';
import type { Account, PostingResult } from '../types';

const identity = { id: 'owner', name: 'Customer', email: 'customer@example.com' };
const source: Account = { id: 'A1001', label: 'Everyday', customerName: 'Customer', status: 'ACTIVE', openingCents: 0, balanceCents: 100 };
const destination: Account = { ...source, id: 'SAVINGS', label: 'Savings', balanceCents: 0 };
const confirmed: PostingResult = {
  reference: 'TEST-1',
  accounts: [{ ...source, balanceCents: 75 }, { ...destination, balanceCents: 25 }],
  transactions: [
    { id: 12, accountId: source.id, type: 'TRANSFER_OUT', amountCents: 25, reference: 'TEST-1', date: '2026-11-05', status: 'COMPLETED', balanceAfterCents: 75 },
    { id: 13, accountId: destination.id, type: 'TRANSFER_IN', amountCents: 25, reference: 'TEST-1', date: '2026-11-05', status: 'COMPLETED', balanceAfterCents: 25 },
  ],
};
/** Create a new consumable JSON response. */
function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}
/** Mount through the production router and authenticated session validation. */
function setup(path = '/transfers/new') {
  window.history.replaceState({}, '', path);
  render(<App />);
  return userEvent.setup();
}
/** Provide session and account reads without reusing any Response body. */
function reads(items: Account[] = [source, destination]) {
  return vi.spyOn(globalThis, 'fetch')
    .mockImplementationOnce(async () => response(identity))
    .mockImplementationOnce(async () => response({ items, totalBalanceCents: items.reduce((sum, a) => sum + a.balanceCents, 0) }));
}
/** Fill valid exact-text intent through labelled controls. */
async function fill(user: ReturnType<typeof userEvent.setup>, amount = '0.25', reference = 'TEST-1') {
  await screen.findByLabelText('Amount in units');
  await user.type(screen.getByLabelText('Amount in units'), amount);
  await user.type(screen.getByLabelText('Reference'), reference);
}
beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem(SESSION_KEY, 'owned-session');
});

describe('own-account transfer', () => {

  it.each([
    ['corrupt JSON', '{broken'],
    ['null', 'null'],
    ['invalid body', JSON.stringify({ key: '12345678-1234-1234-1234-123456789abc', body: { sourceAccountId: source.id, destinationAccountId: source.id, amount: '0.25', reference: 'TEST-1' } })],
    ...['-'.repeat(36), 'a'.repeat(36), '1234567-12345-1234-1234-123456789abc', '12345678-1234-1234-1234-123456789abg'].map(key => [
      `invalid key ${key}`, JSON.stringify({ key, body: { sourceAccountId: source.id, destinationAccountId: destination.id, amount: '0.25', reference: 'TEST-1' } }),
    ]),
  ])('discards %s on mount with editable controls and no automatic POST', async (_name, stored) => {
    const scope = await pendingStorageKey('owned-session', 'transfer');
    sessionStorage.setItem(scope, stored);
    const fetch = reads();
    const user = setup();
    await screen.findByRole('button', { name: 'Transfer funds' });
    for (const label of ['From account', 'To account', 'Amount in units', 'Reference']) expect(screen.getByLabelText(label)).toBeEnabled();
    expect(screen.getByLabelText('Amount in units')).toHaveValue('');
    expect(screen.getByLabelText('Reference')).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Retry same transfer' })).not.toBeInTheDocument();
    expect(sessionStorage.getItem(scope)).toBeNull();
    await fill(user);
    expect(screen.getByLabelText('Amount in units')).toHaveValue('0.25');
    expect(fetch.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(0);
  });

  it.each(['{broken', 'null', JSON.stringify({ key: '12345678-1234-1234-1234-123456789abc', body: null })])(
    'keeps confirmed success unambiguous when in-flight storage becomes %s', async stored => {
      const scope = await pendingStorageKey('owned-session', 'transfer');
      let resolve!: (value: Response) => void;
      const fetch = reads().mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
      const user = setup();
      await fill(user);
      await user.click(screen.getByRole('button', { name: 'Transfer funds' }));
      expect(screen.getByRole('button', { name: 'Transferring…' })).toBeDisabled();
      const request = fetch.mock.calls[2][1]!;
      expect(JSON.parse(sessionStorage.getItem(scope)!)).toEqual({ body: JSON.parse(request.body as string), key: (request.headers as Record<string, string>)['Idempotency-Key'] });
      sessionStorage.setItem(scope, stored);
      await act(async () => { resolve(response(confirmed, 201)); });
      expect(await screen.findByRole('region', { name: 'Transfer confirmation' })).toHaveTextContent('Transfer completed.');
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Retry same transfer' })).not.toBeInTheDocument();
      expect(sessionStorage.getItem(scope)).toBeNull();
      await user.click(screen.getByRole('button', { name: 'New transfer' }));
      expect(screen.getByLabelText('Amount in units')).toBeEnabled();
      expect(fetch).toHaveBeenCalledTimes(3);
    },
  );

  it.each(['success', 'rejection'])('preserves a newer different-key exact intent after old %s and remount', async outcome => {
    const scope = await pendingStorageKey('owned-session', 'transfer');
    const newer = { key: '12345678-1234-1234-1234-123456789abc', body: { sourceAccountId: destination.id, destinationAccountId: source.id, amount: '000.50', reference: 'NEW-INTENT' } };
    const saved = JSON.stringify(newer);
    const fundedDestination = { ...destination, balanceCents: 100 };
    const oldConfirmed: PostingResult = {
      ...confirmed,
      accounts: [{ ...source, balanceCents: 75 }, { ...fundedDestination, balanceCents: 125 }],
      transactions: [confirmed.transactions[0], { ...confirmed.transactions[1], balanceAfterCents: 125 }],
    };
    let readAccounts = [source, fundedDestination];
    let resolve!: (value: Response) => void;
    const posts: RequestInit[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      if (options?.method === 'POST') {
        posts.push(options);
        if (posts.length === 1) return new Promise<Response>(done => { resolve = done; });
        throw new TypeError('lost newer response');
      }
      return String(input).endsWith('/auth/me') ? response(identity)
        : response({ items: readAccounts, totalBalanceCents: readAccounts.reduce((sum, a) => sum + a.balanceCents, 0) });
    });
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Transfer funds' }));
    expect(JSON.parse(posts[0].body as string)).toEqual({ sourceAccountId: source.id, destinationAccountId: destination.id, amount: '0.25', reference: 'TEST-1' });
    expect((posts[0].headers as Record<string, string>)['Idempotency-Key']).not.toBe(newer.key);
    sessionStorage.setItem(scope, saved);
    if (outcome === 'success') readAccounts = oldConfirmed.accounts;
    await act(async () => {
      resolve(outcome === 'success' ? response(oldConfirmed, 201)
        : response({ code: 'DUPLICATE_REFERENCE', message: 'Definite rejection', fields: {} }, 409));
    });
    if (outcome === 'success') {
      const region = await screen.findByRole('region', { name: 'Transfer confirmation' });
      expect(region).toHaveTextContent('Reference TEST-1');
      const outgoing = within(region).getByRole('article', { name: 'Outgoing transfer' });
      expect(outgoing).toHaveTextContent(source.id);
      expect(outgoing).toHaveTextContent('Sent: 0.25 units');
      expect(outgoing).toHaveTextContent('Updated balance: 0.75 units');
      const incoming = within(region).getByRole('article', { name: 'Incoming transfer' });
      expect(incoming).toHaveTextContent(destination.id);
      expect(incoming).toHaveTextContent('Received: 0.25 units');
      expect(incoming).toHaveTextContent('Updated balance: 1.25 units');
    }
    else expect(await screen.findByRole('alert')).toHaveTextContent('Definite rejection');
    expect(sessionStorage.getItem(scope)).toBe(saved);
    cleanup();
    setup();
    await screen.findByRole('button', { name: 'Retry same transfer' });
    expect(screen.getByLabelText('From account')).toHaveValue(newer.body.sourceAccountId);
    expect(screen.getByLabelText('To account')).toHaveValue(newer.body.destinationAccountId);
    expect(screen.getByLabelText('Amount in units')).toHaveValue(newer.body.amount);
    expect(screen.getByLabelText('Reference')).toHaveValue(newer.body.reference);
    expect(screen.getByLabelText('From account')).toHaveAccessibleDescription(
      outcome === 'success' ? 'Current balance: 1.25 units.' : 'Current balance: 1.00 units.',
    );
    expect(screen.getByLabelText('To account')).toHaveAccessibleDescription(
      outcome === 'success' ? 'Current balance: 0.75 units.' : 'Current balance: 1.00 units.',
    );
    for (const label of ['From account', 'To account', 'Amount in units', 'Reference']) expect(screen.getByLabelText(label)).toBeDisabled();
    expect(posts).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Retry same transfer' }));
    await screen.findByRole('alert');
    expect(posts).toHaveLength(2);
    expect(posts[1].body).toBe(JSON.stringify(newer.body));
    expect((posts[1].headers as Record<string, string>)['Idempotency-Key']).toBe(newer.key);
    expect(sessionStorage.getItem(scope)).toBe(saved);
  });

  it.each(['success', 'rejection'])('restores exact locked intent after navigation and reload, then clears on %s', async outcome => {
    const scope = await pendingStorageKey('owned-session', 'transfer');
    const fundedDestination = { ...destination, balanceCents: 100 };
    const reversed: PostingResult = {
      ...confirmed,
      accounts: [{ ...fundedDestination, balanceCents: fundedDestination.balanceCents - 25 }, { ...source, balanceCents: source.balanceCents + 25 }],
      transactions: [
        { ...confirmed.transactions[0], accountId: destination.id, balanceAfterCents: fundedDestination.balanceCents - 25 },
        { ...confirmed.transactions[1], accountId: source.id, balanceAfterCents: source.balanceCents + 25 },
      ],
    };
    const posts: RequestInit[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      if (options?.method === 'POST') {
        posts.push(options);
        if (posts.length === 1) throw new TypeError('lost delivery');
        return outcome === 'success' ? response(reversed, 201)
          : response({ code: 'DUPLICATE_REFERENCE', message: 'Definite rejection', fields: {} }, 409);
      }
      if (String(input).endsWith('/auth/me')) return response(identity);
      if (String(input).includes('/transactions')) return response({ items: [], totalElements: 0, totalPages: 0, page: 0 });
      return response({ items: [source, fundedDestination], totalBalanceCents: source.balanceCents + fundedDestination.balanceCents });
    });
    const user = setup();
    await fill(user, '000.25', 'TEST-1');
    await user.selectOptions(screen.getByLabelText('From account'), destination.id);
    await user.selectOptions(screen.getByLabelText('To account'), source.id);
    await user.click(screen.getByRole('button', { name: 'Transfer funds' }));
    await screen.findByRole('button', { name: 'Retry same transfer' });
    const saved = sessionStorage.getItem(scope)!;
    expect(JSON.parse(saved)).toEqual({ body: JSON.parse(posts[0].body as string), key: (posts[0].headers as Record<string, string>)['Idempotency-Key'] });
    expect(scope + saved).not.toContain('owned-session');
    await user.click(screen.getByRole('link', { name: 'Back to accounts' }));
    await screen.findByRole('heading', { name: 'Account overview' });
    await user.click(screen.getByRole('link', { name: 'Transfer between accounts' }));
    await screen.findByRole('button', { name: 'Retry same transfer' });
    cleanup(); // A fresh mount represents a full reload; sessionStorage survives.
    setup();
    await screen.findByRole('button', { name: 'Retry same transfer' });
    expect(screen.getByLabelText('From account')).toHaveValue(destination.id);
    expect(screen.getByLabelText('To account')).toHaveValue(source.id);
    expect(screen.getByLabelText('Amount in units')).toHaveValue('000.25');
    expect(screen.getByLabelText('Reference')).toHaveValue('TEST-1');
    for (const label of ['From account', 'To account', 'Amount in units', 'Reference']) expect(screen.getByLabelText(label)).toBeDisabled();
    expect(posts).toHaveLength(1); // Restoration never posts automatically.
    await user.click(screen.getByRole('button', { name: 'Retry same transfer' }));
    if (outcome === 'success') {
      const region = await screen.findByRole('region', { name: 'Transfer confirmation' });
      const outgoing = within(region).getByRole('article', { name: 'Outgoing transfer' });
      expect(outgoing).toHaveTextContent(destination.id);
      expect(outgoing).toHaveTextContent('Sent: 0.25 units');
      expect(outgoing).toHaveTextContent('Updated balance: 0.75 units');
      const incoming = within(region).getByRole('article', { name: 'Incoming transfer' });
      expect(incoming).toHaveTextContent(source.id);
      expect(incoming).toHaveTextContent('Received: 0.25 units');
      expect(incoming).toHaveTextContent('Updated balance: 1.25 units');
    }
    else {
      expect(await screen.findByRole('alert')).toHaveTextContent('Definite rejection');
      expect(screen.getByLabelText('Reference')).toBeEnabled();
    }
    expect(posts[1]).toEqual(posts[0]);
    expect(sessionStorage.getItem(scope)).toBeNull();
    cleanup();
    setup();
    await screen.findByRole('button', { name: 'Transfer funds' });
    expect(screen.getByLabelText('Amount in units')).toHaveValue('');
  });

  it('does not replay a pending request under a changed server token', async () => {
    const posts: RequestInit[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
      if (options?.method === 'POST') { posts.push(options); throw new TypeError('lost'); }
      return String(input).endsWith('/auth/me') ? response(identity)
        : response({ items: [source, destination], totalBalanceCents: 100 });
    });
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Transfer funds' }));
    await screen.findByRole('button', { name: 'Retry same transfer' });
    sessionStorage.setItem(SESSION_KEY, 'another-session');
    await user.click(screen.getByRole('button', { name: 'Retry same transfer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your session changed');
    expect(posts).toHaveLength(1);
    cleanup();
    setup();
    await screen.findByRole('button', { name: 'Transfer funds' });
    expect(screen.getByLabelText('Reference')).toHaveValue('');
    expect(screen.getByLabelText('Amount in units')).toBeEnabled();
    expect(posts).toHaveLength(1);
  });

  it('uses owned selectors, exact decimal text and UUID then confirms both linked legs and balances', async () => {
    const fetch = reads().mockImplementationOnce(async () => response(confirmed, 201));
    const user = setup();
    await fill(user);
    expect(screen.getByLabelText('From account')).toHaveValue(source.id);
    expect(screen.getByLabelText('To account')).toHaveValue(destination.id);
    expect(within(screen.getByLabelText('From account')).getAllByRole('option')).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: /^Transfer funds$/ }));
    const region = await screen.findByRole('region', { name: /^Transfer confirmation$/ });
    expect(within(region).getByRole('article', { name: /^Outgoing transfer$/ })).toHaveTextContent('Sent: 0.25 units');
    expect(within(region).getByRole('article', { name: /^Outgoing transfer$/ })).toHaveTextContent('Updated balance: 0.75 units');
    expect(within(region).getByRole('article', { name: /^Incoming transfer$/ })).toHaveTextContent('Received: 0.25 units');
    expect(region).toHaveTextContent('Updated balance: 0.25 units');
    expect(region).toHaveTextContent('Reference TEST-1');
    expect(region).toHaveTextContent('COMPLETED');
    const request = fetch.mock.calls[2][1]!;
    expect(JSON.parse(request.body as string)).toEqual({ sourceAccountId: source.id, destinationAccountId: destination.id, amount: '0.25', reference: 'TEST-1' });
    expect(request.headers).toEqual({ Authorization: 'Bearer owned-session', 'Content-Type': 'application/json', 'Idempotency-Key': expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/) });
  });

  it.each(['network', 'server', 'unreadable'])('retains both selectors, exact body and key after ambiguous %s outcome', async kind => {
    const secondConfirmed: PostingResult = {
      reference: 'TEST-2',
      accounts: [{ ...source, balanceCents: 50 }, { ...destination, balanceCents: 50 }],
      transactions: [
        { ...confirmed.transactions[0], id: 14, reference: 'TEST-2', balanceAfterCents: 50 },
        { ...confirmed.transactions[1], id: 15, reference: 'TEST-2', balanceAfterCents: 50 },
      ],
    };
    const fetch = reads().mockImplementationOnce(async () => {
      if (kind === 'network') throw new TypeError('timeout');
      if (kind === 'unreadable') return new Response('broken', { status: 201 });
      return response({ code: 'INTERNAL_ERROR', message: 'Try again later.', fields: {} }, 500);
    }).mockImplementationOnce(async () => response(confirmed, 201))
      .mockImplementationOnce(async () => response(secondConfirmed, 201));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: /^Transfer funds$/ }));
    await screen.findByRole('button', { name: /^Retry same transfer$/ });
    for (const label of ['From account', 'To account', 'Amount in units', 'Reference']) expect(screen.getByLabelText(label)).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^New transfer$/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Retry same transfer$/ }));
    await screen.findByRole('region', { name: /^Transfer confirmation$/ });
    expect(fetch.mock.calls[3][1]).toEqual(fetch.mock.calls[2][1]);
    await user.click(screen.getByRole('button', { name: /^New transfer$/ }));
    expect(screen.getByText(/Current balance: 0.75 units/)).toBeVisible();
    expect(screen.getByText(/Current balance: 0.25 units/)).toBeVisible();
    await fill(user, '0.25', 'TEST-2');
    await user.click(screen.getByRole('button', { name: /^Transfer funds$/ }));
    await screen.findByRole('heading', { name: /^Reference TEST-2$/ });
    const region = screen.getByRole('region', { name: 'Transfer confirmation' });
    const outgoing = within(region).getByRole('article', { name: 'Outgoing transfer' });
    expect(outgoing).toHaveTextContent(source.id);
    expect(outgoing).toHaveTextContent('Sent: 0.25 units');
    expect(outgoing).toHaveTextContent('COMPLETED');
    expect(outgoing).toHaveTextContent('Updated balance: 0.50 units');
    const incoming = within(region).getByRole('article', { name: 'Incoming transfer' });
    expect(incoming).toHaveTextContent(destination.id);
    expect(incoming).toHaveTextContent('Received: 0.25 units');
    expect(incoming).toHaveTextContent('COMPLETED');
    expect(incoming).toHaveTextContent('Updated balance: 0.50 units');
    expect((fetch.mock.calls[4][1]!.headers as Record<string, string>)['Idempotency-Key'])
      .not.toBe((fetch.mock.calls[2][1]!.headers as Record<string, string>)['Idempotency-Key']);
  });

  it('disables duplicate clicks while a transfer is pending', async () => {
    let resolve!: (value: Response) => void;
    const fetch = reads().mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: /^Transfer funds$/ }));
    expect(screen.getByRole('button', { name: /^Transferring…$/ })).toBeDisabled();
    expect(screen.getByLabelText('From account')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /^Transferring…$/ }));
    expect(fetch).toHaveBeenCalledTimes(3);
    await act(async () => { resolve(response(confirmed, 201)); });
    await screen.findByRole('region', { name: /^Transfer confirmation$/ });
  });

  it.each(['0', '-1', '+1', '1.001', '1e2', ' 1', '1 ', '.50', '10000000000'])('blocks invalid amount %s without a transfer request', async amount => {
    const fetch = reads();
    const user = setup();
    await fill(user, amount);
    await user.click(screen.getByRole('button', { name: /^Transfer funds$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('positive decimal');
    expect(screen.getByLabelText('Amount in units')).toHaveAttribute('aria-invalid', 'true');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('associates identical-account and reference validation with the correct fields', async () => {
    const fetch = reads();
    const user = setup();
    await fill(user, '0.25', 'HAS SPACE');
    await user.selectOptions(screen.getByLabelText('To account'), source.id);
    await user.click(screen.getByRole('button', { name: /^Transfer funds$/ }));
    expect(screen.getByLabelText('To account')).toHaveAttribute('aria-describedby', 'destinationAccountId-error');
    expect(screen.getByLabelText('Reference')).toHaveAttribute('aria-describedby', 'reference-error');
    expect(screen.getByText('Choose a different destination account.')).toHaveAttribute('role', 'alert');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(['ACCOUNT_FROZEN', 'INSUFFICIENT_FUNDS', 'BALANCE_LIMIT', 'DUPLICATE_REFERENCE', 'IDEMPOTENCY_CONFLICT'])('shows definitive %s rejection without a false confirmation', async code => {
    reads([source, { ...destination, status: 'FROZEN' }])
      .mockImplementationOnce(async () => response({ code, message: `Rejected: ${code}`, fields: {} }, 409));
    const user = setup();
    await fill(user);
    expect(within(screen.getByLabelText('To account')).getByRole('option', { name: /Savings.*Frozen/ })).toBeVisible();
    expect(screen.getByText(/Frozen: transfers will be rejected/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: /^Transfer funds$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(code);
    expect(screen.getByLabelText('Reference')).toBeEnabled();
    expect(screen.getByLabelText('Reference')).toHaveValue('TEST-1');
    expect(screen.queryByRole('region', { name: /^Transfer confirmation$/ })).not.toBeInTheDocument();
  });

  it.each([0, 1])('offers account creation when only %s accounts exist', async count => {
    reads(count === 0 ? [] : [source]);
    setup();
    await screen.findByRole('heading', { name: count === 0 ? /^Create an account first$/ : /^Add a second account$/ });
    expect(screen.getByRole('link', { name: /^Create account$/ })).toHaveAttribute('href', '/accounts/new');
    expect(screen.queryByLabelText('Amount in units')).not.toBeInTheDocument();
  });

  it('shows loading without invented selectors and recovers account-load errors', async () => {
    let resolve!: (value: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async () => response(identity))
      .mockImplementationOnce(() => new Promise<Response>(done => { resolve = done; }))
      .mockImplementationOnce(async () => response({ items: [source, destination], totalBalanceCents: 100 }));
    const user = setup();
    await screen.findByText('Loading your accounts…');
    expect(screen.queryByLabelText('From account')).not.toBeInTheDocument();
    await act(async () => { resolve(response({ code: 'UNAVAILABLE', message: 'Accounts unavailable.', fields: {} }, 503)); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Accounts unavailable.');
    await user.click(screen.getByRole('button', { name: /^Retry accounts$/ }));
    await screen.findByLabelText('From account');
  });

  it('navigates from the working dashboard transfer link', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => String(input).endsWith('/auth/me')
      ? response(identity) : response({ items: [source, destination], totalBalanceCents: 100 }));
    const user = setup('/dashboard');
    await screen.findByRole('article', { name: /^Account A1001$/ });
    await user.click(screen.getByRole('link', { name: /^Transfer between accounts$/ }));
    await screen.findByLabelText('From account');
    expect(window.location.pathname).toBe('/transfers/new');
  });

  it('denies unauthenticated route access', async () => {
    sessionStorage.clear();
    const fetch = vi.spyOn(globalThis, 'fetch');
    setup();
    await screen.findByRole('heading', { name: /^Welcome back\.$/ });
    expect(fetch).not.toHaveBeenCalled();
  });
});
