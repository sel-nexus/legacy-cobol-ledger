/** Exercise posting UI through actual transport validation and visible user interactions. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, useNavigate } from 'react-router-dom';
import MovementPage from './MovementPage';
import type { MovementRequest } from '../types';
import { clearSession, setToken } from '../identity/session';

const accounts = [
  { id: 'A1001', name: 'Everyday', customerId: 'C1', customerName: 'Ada', status: 'ACTIVE', balance: '100.00' },
  { id: 'A1002', name: 'Reserve', customerId: 'C1', customerName: 'Ada', status: 'FROZEN', balance: '50.00' },
];
let postings: MovementRequest[];
let send: (request: MovementRequest) => Promise<Response>;
/** Return an exact successful snapshot matching the submitted intent. */
function success(request: MovementRequest) {
  return new Response(JSON.stringify({ id: 'journal', accountId: request.accountId, type: request.type,
    amount: '1.00', reference: request.reference, status: 'SUCCESS', date: '2026-01-01',
    createdAt: '2026-01-01T00:00:00Z', balances: { [request.accountId]: '101.00' } }), { status: 201 });
}
/** Mount with real router semantics and editable labeled controls. */
function setup(path = '/transactions/new') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <MovementPage />
      <QueryNavigation />
    </MemoryRouter>,
  );
  return userEvent.setup();
}
/** Change the mounted page's real URL, including browser-style back navigation. */
function QueryNavigation() {
  const navigate = useNavigate();
  return (
    <nav aria-label="Test account navigation">
      <Link to="?accountId=A1002">Reserve URL</Link>
      <Link to="?accountId=foreign">Foreign URL</Link>
      <Link to="?accountId=A1001&view=extra">Unrelated query</Link>
      <button onClick={() => navigate(-1)}>Back</button>
    </nav>
  );
}
/** Populate a valid posting after its owned accounts load. */
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByLabelText('Account');
  await user.type(screen.getByLabelText('Amount'), '1');
  await user.type(screen.getByLabelText('Reference'), 'unique-ref');
}

beforeEach(() => {
  postings = [];
  send = async request => success(request);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, options) => {
    if (String(input).includes('/accounts')) return new Response(JSON.stringify({ items: accounts }));
    const request = JSON.parse(options!.body as string) as MovementRequest;
    postings.push(request);
    return send(request);
  });
});

describe('MovementPage', () => {
  it('synchronizes changed URL accounts and Back while preserving other entered details', async () => {
    const user = setup('/transactions/new?accountId=A1001');
    await fill(user);
    await user.click(screen.getByRole('link', { name: 'Reserve URL' }));
    expect(screen.getByLabelText('Account')).toHaveValue('A1002');
    expect(screen.getByLabelText('Amount')).toHaveValue('1');
    expect(screen.getByLabelText('Reference')).toHaveValue('unique-ref');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Account')).toHaveValue('A1001');
    await user.selectOptions(screen.getByLabelText('Account'), 'A1002');
    await user.click(screen.getByRole('link', { name: 'Unrelated query' }));
    expect(screen.getByLabelText('Account')).toHaveValue('A1002');
    await user.click(screen.getByRole('link', { name: 'Foreign URL' }));
    expect(screen.getByLabelText('Account')).toHaveValue('A1001');
  });

  it.each(['success', 'rejection', 'network failure'])('ignores old authority posting %s after a token replacement', async outcome => {
    setToken('old-token');
    let finish!: (response: Response) => void;
    let fail!: (error: Error) => void;
    send = () => new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    await act(async () => { setToken('new-token'); });
    await screen.findByLabelText('Account');
    await act(async () => {
      if (outcome === 'network failure') fail(new TypeError('old offline'));
      else finish(outcome === 'success' ? success(postings[0]) :
        new Response(JSON.stringify({ message: 'Old customer rejection' }), { status: 422 }));
    });
    expect(screen.queryByText('Posting confirmed')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText(/Current balance: 100.00/)).toBeVisible();
    expect(screen.getByLabelText('Reference')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Confirm posting' })).toBeEnabled();
  });

  it('does not let an old response clear a newer authority posting lock', async () => {
    setToken('old-token');
    const finish: Array<(response: Response) => void> = [];
    send = () => new Promise(resolve => { finish.push(resolve); });
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    await act(async () => { setToken('new-token'); });
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    await act(async () => { finish[0](success(postings[0])); });
    expect(screen.queryByText('Posting confirmed')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Posting…' })).toBeDisabled();
    expect(screen.getByLabelText('Amount')).toBeDisabled();
    expect(postings[1].requestKey).not.toEqual(postings[0].requestKey);
    await act(async () => { finish[1](success(postings[1])); });
    expect(await screen.findByText('Posting confirmed')).toBeVisible();
  });

  it('discards a pending success after logout even if the old token is restored', async () => {
    setToken('old-token');
    let finish!: (response: Response) => void;
    send = () => new Promise(resolve => { finish = resolve; });
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    await act(async () => { clearSession(); setToken('old-token'); });
    await screen.findByLabelText('Account');
    await act(async () => { finish(success(postings[0])); });
    expect(screen.queryByText('Posting confirmed')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText(/Current balance: 100.00/)).toBeVisible();
  });

  it('loads owned accounts, submits deposit and renders reference/balance confirmation', async () => {
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(await screen.findByText('Posting confirmed')).toBeVisible();
    expect(screen.getByText('unique-ref')).toBeVisible();
    expect(screen.getByText('101.00')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Return to dashboard' })).toHaveAttribute('href', '/dashboard');
    expect(postings[0]).toMatchObject({ accountId: 'A1001', type: 'DEPOSIT', amount: '1', reference: 'unique-ref' });
    expect(postings[0].requestKey).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirm posting' })).not.toBeInTheDocument();
  });
  it('selects an owned account from the URL and submits a withdrawal', async () => {
    const user = setup('/transactions/new?accountId=A1002'); await fill(user);
    expect(screen.getByLabelText('Account')).toHaveValue('A1002');
    await user.selectOptions(screen.getByLabelText('Posting type'), 'WITHDRAW');
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    await screen.findByText('Posting confirmed');
    expect(postings[0]).toMatchObject({ accountId: 'A1002', type: 'WITHDRAW' });
    expect(screen.getByRole('option', { name: 'Transfer' })).toBeInTheDocument();
  });
  it('ignores foreign URL selection and validates missing fields', async () => {
    const user = setup('/transactions/new?accountId=foreign'); await screen.findByLabelText('Account');
    expect(screen.getByLabelText('Account')).toHaveValue('A1001');
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(screen.getByLabelText('Amount')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Reference')).toHaveAttribute('aria-invalid', 'true');
    expect(postings).toHaveLength(0);
  });
  it.each(['0', '-1', '1e2', '1.001', '10000000000'])('blocks invalid amount %s before transport', async amount => {
    const user = setup(); await screen.findByLabelText('Amount');
    await user.type(screen.getByLabelText('Amount'), amount);
    await user.type(screen.getByLabelText('Reference'), 'valid');
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('positive amount');
    expect(postings).toHaveLength(0);
  });
  it('blocks non-ASCII reference with a labeled field error', async () => {
    const user = setup(); await fill(user);
    await user.clear(screen.getByLabelText('Reference')); await user.type(screen.getByLabelText('Reference'), 'café');
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ASCII'); expect(postings).toHaveLength(0);
  });
  it('disables duplicate submission and all payload edits while pending', async () => {
    let finish!: (response: Response) => void;
    send = () => new Promise(resolve => { finish = resolve; });
    const user = setup(); await fill(user);
    await user.dblClick(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(screen.getByRole('button', { name: 'Posting…' })).toBeDisabled();
    expect(screen.getByLabelText('Amount')).toBeDisabled(); expect(postings).toHaveLength(1);
    finish(success(postings[0])); await screen.findByText('Posting confirmed');
  });
  it('retains one key for an explicit unchanged uncertain retry, without silent retry', async () => {
    send = async () => { throw new TypeError('offline'); };
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Outcome uncertain');
    expect(postings).toHaveLength(1);
    send = async request => success(request);
    await user.click(screen.getByRole('button', { name: 'Retry unchanged posting' }));
    await screen.findByText('Posting confirmed'); expect(postings[1]).toEqual(postings[0]);
  });
  it.each(['Amount', 'Reference', 'Account', 'Posting type'])('generates a new key after editing %s following uncertainty', async label => {
    send = async () => { throw new TypeError('offline'); };
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name: 'Confirm posting' })); await screen.findByRole('alert');
    if (label === 'Account') await user.selectOptions(screen.getByLabelText(label), 'A1002');
    else if (label === 'Posting type') await user.selectOptions(screen.getByLabelText(label), 'WITHDRAW');
    else { await user.clear(screen.getByLabelText(label)); await user.type(screen.getByLabelText(label), label === 'Amount' ? '1.00' : 'new-ref'); }
    await user.click(screen.getByRole('button', { name: 'Confirm posting' })); await screen.findByRole('alert');
    expect(postings).toHaveLength(2); expect(postings[1].requestKey).not.toEqual(postings[0].requestKey);
  });
  it('invalidates a saved key even after edits return to the original payload', async () => {
    send = async () => { throw new TypeError('offline'); };
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name: 'Confirm posting' })); await screen.findByRole('alert');
    await user.clear(screen.getByLabelText('Amount')); await user.type(screen.getByLabelText('Amount'), '2');
    await user.clear(screen.getByLabelText('Amount')); await user.type(screen.getByLabelText('Amount'), '1');
    await user.click(screen.getByRole('button', { name: 'Confirm posting' })); await screen.findByRole('alert');
    expect(postings[1].amount).toBe(postings[0].amount);
    expect(postings[1].requestKey).not.toEqual(postings[0].requestKey);
  });
  it('treats malformed success as uncertain and retries with the original key', async () => {
    send = async () => new Response('{}', { status: 201 });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Outcome uncertain');
    send = async request => success(request);
    await user.click(screen.getByRole('button', { name: 'Retry unchanged posting' }));
    await screen.findByText('Posting confirmed'); expect(postings[1]).toEqual(postings[0]);
  });
  it.each([409, 422])('shows explicit rejection %s without a confirmation or false balance update', async status => {
    send = async () => new Response(JSON.stringify({ message: status === 422 ? 'Account frozen' : 'Reference reused', errors: {} }), { status });
    const user = setup(); await fill(user);
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Posting rejected');
    expect(screen.queryByText('Posting confirmed')).not.toBeInTheDocument();
    expect(screen.getByText('Current balance: 100.00 · Active', { exact: true })).toBeVisible();
  });
  it('starts a separate intent after a confirmed posting', async () => {
    const user = setup(); await fill(user); await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    await screen.findByText('Posting confirmed'); await user.click(screen.getByRole('button', { name: 'New posting' }));
    await user.type(screen.getByLabelText('Amount'), '1'); await user.type(screen.getByLabelText('Reference'), 'next-ref');
    await user.click(screen.getByRole('button', { name: 'Confirm posting' })); await screen.findByText('Posting confirmed');
    expect(postings[1].requestKey).not.toEqual(postings[0].requestKey);
  });
  it('shows empty accounts with creation navigation', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(new Response(JSON.stringify({ items: [] })));
    setup(); expect(await screen.findByText(/No accounts yet/)).toBeVisible();
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/accounts/new');
  });
  it('shows loading and recovers a failed owned-account query on explicit reload', async () => {
    vi.mocked(globalThis.fetch).mockRejectedValueOnce(new TypeError('offline'));
    const user = setup(); expect(screen.getByRole('status')).toHaveTextContent('Loading your accounts');
    await screen.findByRole('alert'); await user.click(screen.getByRole('button', { name: 'Reload accounts' }));
    await waitFor(() => expect(screen.getByLabelText('Account')).toBeEnabled());
  });
  it('requires a distinct owned destination and excludes the source option', async () => {
    const user = setup(); await fill(user);
    await user.selectOptions(screen.getByLabelText('Posting type'), 'TRANSFER');
    expect(screen.getByLabelText('Destination account').querySelector('option[value="A1001"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('different owned destination');
    expect(postings).toHaveLength(0);
  });
  it('confirms both transfer balances and disables destination edits while waiting', async () => {
    let finish!: (response: Response) => void;
    send = () => new Promise(resolve => { finish = resolve; });
    const user = setup(); await fill(user);
    await user.selectOptions(screen.getByLabelText('Posting type'), 'TRANSFER');
    await user.selectOptions(screen.getByLabelText('Destination account'), 'A1002');
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(screen.getByLabelText('Destination account')).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for the ledger');
    const input = postings[0];
    finish(new Response(JSON.stringify({ id: 'transfer', ...input, amount: '1.00', status: 'SUCCESS',
      date: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', balances: { A1001: '99.00', A1002: '51.00' } }), { status: 201 }));
    await screen.findByText('Posting confirmed');
    expect(screen.getByText('99.00')).toBeVisible(); expect(screen.getByText('51.00')).toBeVisible();
    expect(screen.getByText(/Source: A1001/)).toHaveTextContent('Destination: A1002');
    expect(input).toMatchObject({ type: 'TRANSFER', destinationId: 'A1002' });
  });
  it.each(['frozen destination', 'insufficient funds', 'balance limit'])('shows transfer rejection for %s without changing either balance', async message => {
    send = async () => new Response(JSON.stringify({ message, errors: {} }), { status: 422 });
    const user = setup(); await fill(user);
    await user.selectOptions(screen.getByLabelText('Posting type'), 'TRANSFER');
    await user.selectOptions(screen.getByLabelText('Destination account'), 'A1002');
    await user.click(screen.getByRole('button', { name: 'Confirm posting' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByText(/Current balance: 100.00/)).toBeVisible();
    expect(screen.getByText('Destination balance: 50.00')).toBeVisible();
    expect(screen.queryByText('Posting confirmed')).not.toBeInTheDocument();
    expect(postings).toHaveLength(1);
  });
  it('replays an uncertain transfer only explicitly and invalidates its key after destination edits', async () => {
    send = async () => { throw new TypeError('offline'); };
    const user = setup(); await fill(user);
    await user.selectOptions(screen.getByLabelText('Posting type'), 'TRANSFER');
    await user.selectOptions(screen.getByLabelText('Destination account'), 'A1002');
    await user.click(screen.getByRole('button', { name: 'Confirm posting' })); await screen.findByRole('alert');
    expect(postings).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Retry unchanged posting' })); await screen.findByRole('alert');
    expect(postings[1]).toEqual(postings[0]);
    await user.selectOptions(screen.getByLabelText('Destination account'), '');
    await user.selectOptions(screen.getByLabelText('Destination account'), 'A1002');
    await user.click(screen.getByRole('button', { name: 'Confirm posting' })); await screen.findByRole('alert');
    expect(postings[2].requestKey).not.toEqual(postings[0].requestKey);
  });

});
