/** Provide a focused own-account transfer workflow with immutable retry intent. */
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, SESSION_KEY } from '../api';
import { clearPending, pendingStorageKey, restorePending } from '../transactions/pendingIntent';
import { listAccounts } from '../accounts/accountsApi';
import type { Account, PostingResult, TransferRequest } from '../types';
import { postTransfer } from './transfersApi';

/** Format safe integer cents without changing submitted decimal text. */
function units(cents: number): string {
  return `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} units`;
}

/** Keep both selectors and exact text locked until an uncertain submission is confirmed. */
export default function TransferPage() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [sourceAccountId, setSource] = useState('');
  const [destinationAccountId, setDestination] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ambiguous, setAmbiguous] = useState(false);
  const [result, setResult] = useState<PostingResult | null>(null);
  const pending = useRef<{ body: TransferRequest; key: string } | null>(null);
  const inFlight = useRef(false);
  const sessionToken = useRef(sessionStorage.getItem(SESSION_KEY));
  const storageScope = useRef<string | null>(null);

  useEffect(() => {
    const previous = document.title;
    document.title = 'Transfer between accounts · Ledger';
    return () => { document.title = previous; };
  }, []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    (async () => {
      if (!sessionToken.current) throw new Error('Sign in before transferring.');
      const scope = await pendingStorageKey(sessionToken.current, 'transfer');
      if (!active) return null;
      storageScope.current = scope;
      const saved = restorePending<TransferRequest>(scope, 'transfer');
      if (saved) {
        pending.current = saved;
        setSource(saved.body.sourceAccountId);
        setDestination(saved.body.destinationAccountId);
        setAmount(saved.body.amount);
        setReference(saved.body.reference);
        setAmbiguous(true);
      }
      return listAccounts();
    })().then(value => {
      if (!value) return;
      if (!active) return;
      setAccounts(value.items);
      if (!pending.current) {
        setSource(value.items[0]?.id ?? '');
        setDestination(value.items[1]?.id ?? '');
      }
    }).catch(failure => {
      if (active) setLoadError(failure instanceof Error ? failure.message : 'Unable to load accounts.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  /** Validate owned selectors and exact text, then submit or replay the pending intent. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!storageScope.current || sessionToken.current !== sessionStorage.getItem(SESSION_KEY)) {
      setError('Your session changed. Sign in again before starting a transfer.');
      return;
    }
    const next: Record<string, string> = {};
    if (!accounts.some(a => a.id === sourceAccountId)) next.sourceAccountId = 'Choose an owned source account.';
    if (!accounts.some(a => a.id === destinationAccountId)) next.destinationAccountId = 'Choose an owned destination account.';
    else if (sourceAccountId === destinationAccountId) next.destinationAccountId = 'Choose a different destination account.';
    if (!/^[0-9]{1,10}(\.[0-9]{1,2})?$/.test(amount) || /\s/.test(amount) || !/[1-9]/.test(amount)) next.amount = 'Use a positive decimal amount with at most two decimal places.';
    if (!/^[A-Za-z0-9_-]{1,24}$/.test(reference) || /\s/.test(reference)) next.reference = 'Use 1–24 ASCII letters, digits, underscores or hyphens.';
    setFields(next);
    if (Object.keys(next).length) return;
    if (!pending.current) pending.current = { body: { sourceAccountId, destinationAccountId, amount, reference }, key: crypto.randomUUID() };
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      sessionStorage.setItem(storageScope.current, JSON.stringify(pending.current));
      const confirmed = await postTransfer(pending.current.body, pending.current.key);
      clearPending(storageScope.current, pending.current.key);
      setResult(confirmed);
      setAccounts(current => current.map(a => confirmed.accounts.find(updated => updated.id === a.id) ?? a));
      setAmbiguous(false);
      pending.current = null;
    } catch (failure) {
      const uncertain = !(failure instanceof ApiError) || failure.status >= 500;
      setAmbiguous(uncertain);
      setError(failure instanceof Error ? failure.message : 'Unable to complete the transfer.');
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

  /** Clear confirmed intent while retaining updated account snapshots for a new transfer. */
  function newTransfer() {
    pending.current = null;
    setResult(null);
    setAmount('');
    setReference('');
    setError('');
    setFields({});
    setAmbiguous(false);
  }
  const locked = busy || ambiguous;
  return (
    <main className="page movement">
      <Link to="/dashboard">Back to accounts</Link>
      <p className="section-label">LEDGER / OWN-ACCOUNT TRANSFER</p>
      <h1>Transfer between accounts</h1>
      <p className="muted">Move exact amounts between two of your own accounts. Both accounts must be active.</p>
      {loading && <p role="status">Loading your accounts…</p>}
      {loadError && (
        <div>
          <p role="alert" className="error">{loadError}</p>
          <button className="button button-secondary" onClick={() => setRevision(v => v + 1)}>Retry accounts</button>
        </div>
      )}
      {!loading && !loadError && accounts.length < 2 && (
        <section className="account-state">
          <h2>{accounts.length === 0 ? 'Create an account first' : 'Add a second account'}</h2>
          <p className="muted">Transfers require two distinct accounts that belong to you.</p>
          <Link className="button button-primary" to="/accounts/new">Create account</Link>
        </section>
      )}
      {!loading && !loadError && accounts.length >= 2 && !result && (
        <form className="form-panel" onSubmit={submit} noValidate aria-busy={busy}>
          {(['sourceAccountId', 'destinationAccountId'] as const).map(field => {
            const source = field === 'sourceAccountId';
            const selectedId = source ? sourceAccountId : destinationAccountId;
            const selected = accounts.find(a => a.id === selectedId);
            return (
              <div className="field" key={field}>
                <label htmlFor={`transfer-${field}`}>{source ? 'From account' : 'To account'}</label>
                <select id={`transfer-${field}`} name={field} value={selectedId} disabled={locked} aria-required="true"
                  aria-invalid={Boolean(fields[field])} aria-describedby={fields[field] ? `${field}-error` : `${field}-hint`}
                  onChange={e => (source ? setSource : setDestination)(e.target.value)}>
                  {accounts.map(a => (
                    <option key={a.id} value={a.id}>
                      {a.label} — {a.id} — {a.status === 'FROZEN' ? 'Frozen' : 'Active'}
                    </option>
                  ))}
                </select>
                <p id={`${field}-hint`} className="hint">
                  Current balance: {units(selected?.balanceCents ?? 0)}.{' '}
                  {selected?.status === 'FROZEN' && 'Frozen: transfers will be rejected.'}
                </p>
                {fields[field] && <p id={`${field}-error`} role="alert" className="field-error">{fields[field]}</p>}
              </div>
            );
          })}
          <div className="field">
            <label htmlFor="transfer-amount">Amount in units</label>
            <input
              id="transfer-amount"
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
            <label htmlFor="transfer-reference">Reference</label>
            <input
              id="transfer-reference"
              name="reference"
              type="text"
              autoComplete="off"
              value={reference}
              disabled={locked}
              aria-required="true"
              aria-invalid={Boolean(fields.reference)}
              aria-describedby={fields.reference ? 'reference-error' : 'reference-hint'}
              onChange={e => setReference(e.target.value)}
            />
            <p id="reference-hint" className="hint">1–24 ASCII letters, digits, underscores or hyphens. Case-sensitive and globally unique.</p>
            {fields.reference && <p id="reference-error" role="alert" className="field-error">{fields.reference}</p>}
          </div>
          {error && <p role="alert" className="error">{error}</p>}
          {ambiguous && <p role="status">The outcome is not confirmed. Retry this exact transfer safely; do not start another transfer.</p>}
          <button className="button button-primary" type="submit" disabled={busy}>
            {busy ? 'Transferring…' : ambiguous ? 'Retry same transfer' : 'Transfer funds'}
          </button>
        </form>
      )}
      {result && (
        <section aria-label="Transfer confirmation" className="account-state">
          <p role="status" className="success">Transfer completed.</p>
          <h2>Reference {result.reference}</h2>
          {result.transactions.map(leg => (
            <article key={leg.id} aria-label={leg.type === 'TRANSFER_OUT' ? 'Outgoing transfer' : 'Incoming transfer'}>
              <p>{leg.type === 'TRANSFER_OUT' ? 'Sent' : 'Received'}: {units(leg.amountCents)}</p>
              <p className="account-id">{leg.accountId} · {leg.date} · {leg.status}</p>
              <p className="account-balance">Updated balance: {units(leg.balanceAfterCents)}</p>
            </article>
          ))}
          <button className="button button-secondary" onClick={newTransfer}>New transfer</button>
          <p>
            <Link to="/dashboard">View updated accounts</Link>
          </p>
        </section>
      )}
    </main>
  );
}
