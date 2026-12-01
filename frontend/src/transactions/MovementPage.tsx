/** Present owned posting intent and explicit confirmed, rejected or uncertain outcomes. */
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { listAccounts } from '../accounts/api';
import { ApiError } from '../api';
import { getToken, subscribeSession } from '../identity/session';
import type { Account, Movement, MovementRequest } from '../types';
import { moneyCents, postMovement } from './api';

/** Extend the ledger form grammar without automatic financial retries. */
export default function MovementPage() {
  const [params] = useSearchParams();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState('');
  const [destinationId, setDestinationId] = useState('');
  const [type, setType] = useState<MovementRequest['type']>('DEPOSIT');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Movement | null>(null);
  const intent = useRef<MovementRequest | null>(null);
  const submitting = useRef(false);
  const authority = useRef(0);
  const queryAccount = params.get('accountId');
  const appliedQuery = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const unsubscribe = subscribeSession(() => {
      authority.current += 1;
      submitting.current = false;
      setPending(false);
      edit();
      setAccounts([]);
      setAccountId('');
      setDestinationId('');
      setAmount('');
      setReference('');
      setType('DEPOSIT');
      appliedQuery.current = undefined;
      setAttempt(value => value + 1);
    });
    return () => { authority.current += 1; unsubscribe(); };
  }, []);
  useEffect(() => {
    let active = true;
    const token = getToken();
    const generation = authority.current;
    const current = () => active && authority.current === generation && getToken() === token;
    setLoading(true); setLoadError('');
    listAccounts().then(items => {
      if (!current()) return;
      setAccounts(items);
    }).catch(failure => { if (current()) setLoadError(failure instanceof Error ? failure.message : 'Unable to load your accounts.'); })
      .finally(() => { if (current()) setLoading(false); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    if (loading || loadError || pending) return;
    if (appliedQuery.current === queryAccount && accounts.some(item => item.id === accountId)) return;
    const selectedId = accounts.some(item => item.id === queryAccount) ? queryAccount! : accounts[0]?.id ?? '';
    appliedQuery.current = queryAccount;
    if (selectedId !== accountId) {
      edit();
      setAccountId(selectedId);
      setDestinationId('');
    }
  }, [queryAccount, accounts, accountId, loading, loadError, pending]);
  /** Invalidate a key on every edit, even if the user later returns to old values. */
  function edit() {
    intent.current = null; setResult(null); setError(''); setErrors({}); setUncertain(false);
  }
  /** Submit one intended payload and retain its key for unchanged explicit retries. */
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || result) return;
    const invalid: Record<string, string> = {};
    if (!accounts.some(item => item.id === accountId)) invalid.accountId = 'Choose one of your accounts.';
    if (type === 'TRANSFER' && (!accounts.some(item => item.id === destinationId) || destinationId === accountId)) invalid.destinationId = 'Choose a different owned destination account.';
    if (moneyCents(amount) === null) invalid.amount = 'Enter a positive amount up to 9999999999.99 with at most two decimal places.';
    if (!/^[A-Za-z0-9_-]{1,24}$/.test(reference)) invalid.reference = 'Use 1–24 ASCII letters, digits, underscores or hyphens.';
    setErrors(invalid); setError('');
    if (Object.keys(invalid).length) return;
    if (!intent.current) intent.current = { accountId, ...(type === 'TRANSFER' ? { destinationId } : {}), type, amount, reference, requestKey: crypto.randomUUID() };
    const token = getToken();
    const generation = authority.current;
    const current = () => authority.current === generation && getToken() === token;
    submitting.current = true; setPending(true);
    try {
      const saved = await postMovement(intent.current);
      if (!current()) return;
      setResult(saved); setUncertain(false);
      setAccounts(items => items.map(item => saved.balances[item.id] !== undefined ? { ...item, balance: saved.balances[item.id] } : item));
    } catch (failure) {
      if (!current()) return;
      const knownRejection = failure instanceof ApiError && [400, 401, 404, 409, 422].includes(failure.status);
      setUncertain(!knownRejection);
      setError((knownRejection ? 'Posting rejected. ' : 'Outcome uncertain. No automatic retry was made. Retry unchanged details with the same request key. ') +
        (failure instanceof Error ? failure.message : 'Unable to confirm this posting.'));
    } finally {
      if (current()) { submitting.current = false; setPending(false); }
    }
  }
  const selected = accounts.find(item => item.id === accountId);
  return (
    <section className="signup movement" aria-labelledby="movement-title">
      <div className="auth-intro">
        <p className="eyebrow">Money movement</p>
        <h1 id="movement-title">Deposit, withdraw or transfer.</h1>
        <p>Exact amounts. A unique reference. A clear record of every successful posting.</p>
        <Link to="/dashboard">Return to accounts</Link>
      </div>
      <div className="card">
        {loading && <p role="status">Loading your accounts…</p>}
        {loadError && (
          <div>
            <p role="alert" className="error">{loadError}</p>
            <button className="button" onClick={() => setAttempt(value => value + 1)}>Reload accounts</button>
          </div>
        )}
        {!loading && !loadError && accounts.length === 0 && (
          <div>
            <p>No accounts yet. Create an account before moving money.</p>
            <Link to="/accounts/new">Create an account</Link>
          </div>
        )}
        {!loading && !loadError && accounts.length > 0 && (
          <form onSubmit={submit} noValidate>
            <fieldset disabled={pending || !!result}>
              <label htmlFor="movement-account">Account</label>
              <select id="movement-account" value={accountId} aria-required="true" aria-invalid={!!errors.accountId}
                aria-describedby={errors.accountId ? 'account-error' : undefined}
                onChange={event => {
                  edit();
                  setAccountId(event.target.value);
                  setDestinationId('');
                }}
              >
                {accounts.map(item => <option key={item.id} value={item.id}>{item.id} · {item.name} · {item.status}</option>)}
              </select>
              {errors.accountId && <p id="account-error" className="error" role="alert">{errors.accountId}</p>}
              {selected && (
                <p className="help">
                  Current balance: {selected.balance} ·{' '}
                  {selected.status === 'FROZEN' ? 'Frozen — postings will be rejected' : 'Active'}
                </p>
              )}
              <label htmlFor="movement-type">Posting type</label>
              <select
                id="movement-type"
                value={type}
                aria-required="true"
                onChange={event => {
                  edit();
                  setType(event.target.value as MovementRequest['type']);
                }}
              >
                <option value="DEPOSIT">Deposit</option>
                <option value="WITHDRAW">Withdraw</option>
                <option value="TRANSFER">Transfer</option>
              </select>
              {type === 'TRANSFER' && (
                <>
                  <label htmlFor="movement-destination">Destination account</label>
                  <select id="movement-destination" value={destinationId} aria-required="true" aria-invalid={!!errors.destinationId}
                    aria-describedby={errors.destinationId ? 'destination-error' : 'destination-help'}
                    onChange={event => { edit(); setDestinationId(event.target.value); }}>
                    <option value="">Choose destination</option>
                    {accounts.filter(item => item.id !== accountId).map(item => (
                      <option key={item.id} value={item.id}>{item.id} · {item.name} · {item.status}</option>
                    ))}
                  </select>
                  <p id="destination-help" className="help">Transfer only between your distinct accounts. Both must be active.</p>
                  {accounts.find(item => item.id === destinationId) && (
                    <p className="help">
                      Destination balance: {accounts.find(item => item.id === destinationId)!.balance}
                    </p>
                  )}
                  {errors.destinationId && <p id="destination-error" className="error" role="alert">{errors.destinationId}</p>}
                  {accounts.length < 2 && <Link to="/accounts/new">Create a destination account</Link>}
                </>
              )}
              <label htmlFor="movement-amount">Amount</label>
              <input id="movement-amount" inputMode="decimal" value={amount} aria-required="true" aria-invalid={!!errors.amount}
                aria-describedby={errors.amount ? 'amount-error' : 'amount-help'} onChange={event => { edit(); setAmount(event.target.value); }} />
              <p id="amount-help" className="help">Decimal amount, up to two fractional digits. No fees or currency conversion.</p>
              {errors.amount && <p id="amount-error" className="error" role="alert">{errors.amount}</p>}
              <label htmlFor="movement-reference">Reference</label>
              <input id="movement-reference" value={reference} maxLength={24} aria-required="true" aria-invalid={!!errors.reference}
                aria-describedby={errors.reference ? 'reference-error' : 'reference-help'} onChange={event => { edit(); setReference(event.target.value); }} />
              <p id="reference-help" className="help">Unique across the ledger: 1–24 letters, digits, _ or -.</p>
              {errors.reference && <p id="reference-error" className="error" role="alert">{errors.reference}</p>}
            </fieldset>
            {error && <p className="error" role="alert">{error}</p>}
            {!result && (
              <button className="button" disabled={pending} type="submit">
                {pending ? 'Posting…' : uncertain ? 'Retry unchanged posting' : 'Confirm posting'}
              </button>
            )}
            {pending && <p role="status">Waiting for the ledger. Do not submit again.</p>}
            {result && (
              <div role="status" aria-live="polite">
                <h2>Posting confirmed</h2>
                <p>
                  {result.type === 'DEPOSIT' ? 'Deposit' : result.type === 'TRANSFER' ? 'Transfer' : 'Withdrawal'}
                  {' of '}{result.amount} · {result.status}
                </p>
                <p>
                  Reference: <strong>{result.reference}</strong>
                </p>
                {result.type === 'TRANSFER' && <p>Source: {result.accountId} → Destination: {result.destinationId}</p>}
                {result.type === 'TRANSFER' && <p>Destination balance: <strong>{result.balances[result.destinationId!]}</strong></p>}
                <p>{result.type === 'TRANSFER' ? 'Source balance' : 'Account balance'}: <strong>{result.balances[result.accountId]}</strong></p>
                <p className="help">{result.date} · Saved result; a retry returns this original balance snapshot.</p>
                <Link to="/dashboard">Return to dashboard</Link>
                <button
                  className="button button-quiet"
                  type="button"
                  onClick={() => { edit(); setAmount(''); setReference(''); }}
                >
                  New posting
                </button>
              </div>
            )}
          </form>
        )}
      </div>
    </section>
  );
}
