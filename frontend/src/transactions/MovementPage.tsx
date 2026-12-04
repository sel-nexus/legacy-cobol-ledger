/** Provide owned-account posting with immutable, retry-safe request intent. */
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError, SESSION_KEY } from '../api';
import { clearPending, pendingStorageKey, restorePending } from './pendingIntent';
import { listAccounts } from '../accounts/accountsApi';
import { postMovement } from './transactionsApi';
import type { Account, PostingRequest, PostingResult } from '../types';

/** Display integer cents as fictional ledger units. */
function units(cents: number): string {
  return `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} units`;
}

/** Keep an ambiguous request unchanged until replay confirms its outcome. */
export default function MovementPage() {
  const [params] = useSearchParams();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [accountId, setAccountId] = useState(params.get('accountId') ?? '');
  const [type, setType] = useState<PostingRequest['type']>('DEPOSIT');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ambiguous, setAmbiguous] = useState(false);
  const [result, setResult] = useState<PostingResult | null>(null);
  const pending = useRef<{ body: PostingRequest; key: string } | null>(null);
  const inFlight = useRef(false);
  const sessionToken = useRef(sessionStorage.getItem(SESSION_KEY));
  const storageScope = useRef<string | null>(null);
  useEffect(() => {
    const previous = document.title;
    document.title = 'Deposit or withdraw · Ledger';
    return () => { document.title = previous; };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    (async () => {
      if (!sessionToken.current) throw new Error('Sign in before posting.');
      const scope = await pendingStorageKey(sessionToken.current, 'movement');
      if (!active) return null;
      storageScope.current = scope;
      const saved = restorePending<PostingRequest>(scope, 'movement');
      if (saved) {
        pending.current = saved;
        setAccountId(saved.body.accountId);
        setType(saved.body.type);
        setAmount(saved.body.amount);
        setReference(saved.body.reference);
        setAmbiguous(true);
      }
      return listAccounts();
    })().then(value => {
      if (!value) return;
      if (!active) return;
      setAccounts(value.items);
      if (!pending.current) setAccountId(current => value.items.some(a => a.id === current) ? current : value.items[0]?.id ?? '');
    }).catch(failure => {
      if (active) setLoadError(failure instanceof Error ? failure.message : 'Unable to load accounts.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  /** Validate exact text, then submit or replay the identical pending request. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!storageScope.current || sessionToken.current !== sessionStorage.getItem(SESSION_KEY)) {
      setError('Your session changed. Sign in again before starting a movement.');
      return;
    }
    const next: Record<string, string> = {};
    if (!accounts.some(a => a.id === accountId)) next.accountId = 'Choose an owned account.';
    if (!/^[0-9]{1,10}(\.[0-9]{1,2})?$/.test(amount) || /\s/.test(amount) || !/[1-9]/.test(amount)) next.amount = 'Use a positive decimal amount with at most two decimal places.';
    if (!/^[A-Za-z0-9_-]{1,24}$/.test(reference) || /\s/.test(reference)) next.reference = 'Use 1–24 ASCII letters, digits, underscores or hyphens.';
    setFields(next);
    if (Object.keys(next).length) return;
    if (!pending.current) pending.current = { body: { accountId, type, amount, reference }, key: crypto.randomUUID() };
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      sessionStorage.setItem(storageScope.current, JSON.stringify(pending.current));
      const confirmed = await postMovement(pending.current.body, pending.current.key);
      clearPending(storageScope.current, pending.current.key);
      setResult(confirmed);
      setAccounts(current => current.map(a => confirmed.accounts.find(updated => updated.id === a.id) ?? a));
      setAmbiguous(false);
      pending.current = null;
    } catch (failure) {
      const uncertain = !(failure instanceof ApiError) || failure.status >= 500;
      setAmbiguous(uncertain);
      setError(failure instanceof Error ? failure.message : 'Unable to complete the movement.');
      if (failure instanceof ApiError) setFields(failure.body.fields);
      if (!uncertain) {
        clearPending(storageScope.current, pending.current!.key);
        pending.current = null;
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  /** Begin a deliberate new intent after confirmed success. */
  function newMovement() {
    pending.current = null;
    setResult(null);
    setAmount('');
    setReference('');
    setError('');
    setFields({});
  }
  const locked = busy || ambiguous;
  const selected = accounts.find(a => a.id === accountId);
  return (
    <main className="page movement">
      <Link to="/dashboard">Back to accounts</Link>
      <p className="section-label">LEDGER / MONEY MOVEMENT</p>
      <h1>Deposit or withdraw</h1>
      <p className="muted">Move exact amounts on your own accounts. Each reference can be used once.</p>
      {loading && <p role="status">Loading your accounts…</p>}
      {loadError && (
        <div>
          <p role="alert" className="error">{loadError}</p>
          <button className="button button-secondary" onClick={() => setRevision(v => v + 1)}>Retry accounts</button>
        </div>
      )}
      {!loading && !loadError && accounts.length === 0 && (
        <div className="account-state">
          <h2>Create an account first</h2>
          <p className="muted">You need an owned account before posting a movement.</p>
          <Link className="button button-primary" to="/accounts/new">Create account</Link>
        </div>
      )}
      {!loading && !loadError && accounts.length > 0 && !result && (
        <form className="form-panel" onSubmit={submit} noValidate aria-busy={busy}>
          <div className="field">
            <label htmlFor="movement-account">Account</label>
            <select id="movement-account" value={accountId} disabled={locked} aria-required="true"
              aria-invalid={Boolean(fields.accountId)} aria-describedby={fields.accountId ? 'account-error' : 'account-hint'}
              onChange={e => setAccountId(e.target.value)}>
              {accounts.map(a => (
                <option key={a.id} value={a.id}>
                  {a.label} — {a.id} — {a.status === 'FROZEN' ? 'Frozen' : 'Active'}
                </option>
              ))}
            </select>
            <p id="account-hint" className="hint">
              Current balance: {units(selected?.balanceCents ?? 0)}.{' '}
              {selected?.status === 'FROZEN' && 'Frozen: both deposits and withdrawals will be rejected.'}
            </p>
            {fields.accountId && <p id="account-error" role="alert" className="field-error">{fields.accountId}</p>}
          </div>
          <div className="field">
            <label htmlFor="movement-type">Movement</label>
            <select id="movement-type" name="type" value={type} disabled={locked} aria-required="true"
              aria-invalid={Boolean(fields.type)}
              aria-describedby={fields.type ? 'type-error' : undefined}
              onChange={e => setType(e.target.value as PostingRequest['type'])}>
              <option value="DEPOSIT">Deposit</option>
              <option value="WITHDRAW">Withdrawal</option>
            </select>
            {fields.type && <p id="type-error" role="alert" className="field-error">{fields.type}</p>}
          </div>
          <div className="field">
            <label htmlFor="movement-amount">Amount in units</label>
            <input
              id="movement-amount"
              name="amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              disabled={locked}
              aria-required="true"
              aria-invalid={Boolean(fields.amount)}
              aria-describedby={fields.amount ? 'amount-error' : 'amount-hint'}
              onChange={e => setAmount(e.target.value)}
            />
            <p id="amount-hint" className="hint">Positive decimal text, up to two decimal places. No rounding.</p>
            {fields.amount && <p id="amount-error" role="alert" className="field-error">{fields.amount}</p>}
          </div>
          <div className="field">
            <label htmlFor="movement-reference">Reference</label>
            <input
              id="movement-reference"
              name="reference"
              type="text"
              value={reference}
              disabled={locked}
              aria-required="true"
              autoComplete="off"
              aria-invalid={Boolean(fields.reference)}
              aria-describedby={fields.reference ? 'reference-error' : 'reference-hint'}
              onChange={e => setReference(e.target.value)}
            />
            <p id="reference-hint" className="hint">1–24 ASCII letters, digits, underscores or hyphens. Case-sensitive and globally unique.</p>
            {fields.reference && <p id="reference-error" role="alert" className="field-error">{fields.reference}</p>}
          </div>
          {error && <p role="alert" className="error">{error}</p>}
          {ambiguous && (
            <p role="status" className="hint">
              The outcome is not confirmed. Retry this exact request safely; do not start a second movement.
            </p>
          )}
          <button className="button button-primary" disabled={busy} type="submit">
            {busy ? 'Posting…' : ambiguous ? 'Retry same movement' : 'Post movement'}
          </button>
        </form>
      )}
      {result && (
        <section aria-label="Posting confirmation" className="account-state">
          <p role="status" className="success">Movement completed.</p>
          <h2>Reference {result.reference}</h2>
          {result.transactions.map(leg => (
            <article key={leg.id} aria-label="Created transaction">
              <p>{leg.type === 'DEPOSIT' ? 'Deposit' : 'Withdrawal'}: {units(leg.amountCents)}</p>
              <p className="account-id">{leg.accountId} · {leg.date} · {leg.status}</p>
              <p className="account-balance">Updated balance: {units(leg.balanceAfterCents)}</p>
            </article>
          ))}
          <button className="button button-secondary" onClick={newMovement}>New movement</button>
          <p>
            <Link to="/dashboard">View updated accounts</Link>
          </p>
        </section>
      )}
    </main>
  );
}
