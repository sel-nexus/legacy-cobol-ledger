/** Create an owned account and confirm the returned snapshot without dead detail links. */
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api';
import type { Account } from '../types';
import { createAccount } from './accountsApi';

/** Keep the label editable on rejection and block duplicate in-flight submissions. */
export default function CreateAccountPage() {
  const [label, setLabel] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [account, setAccount] = useState<Account | null>(null);
  const pending = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const previous = document.title;
    document.title = 'Create an account | Ledger';
    return () => { document.title = previous; };
  }, []);
  useEffect(() => {
    if (fieldError && !loading) input.current?.focus();
  }, [fieldError, loading]);

  /** Validate the trimmed label and show only a server-confirmed account. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const normalized = label.trim();
    setError('');
    setFieldError('');
    if (!normalized || normalized.length > 40) {
      setFieldError('Use an account label of 1–40 characters.');
      input.current?.focus();
      return;
    }
    pending.current = true;
    setLoading(true);
    try {
      setAccount(await createAccount({ label: normalized }));
    } catch (failure) {
      if (failure instanceof ApiError && failure.body.fields.label) {
        setFieldError(failure.body.fields.label);

      }
      setError(failure instanceof Error ? failure.message : 'Unable to create an account. Try again.');
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }

  return (
    <main className="page signup-layout">
      <div>
        <p className="section-label">LEDGER / NEW ACCOUNT</p>
        <h1>Create an account</h1>
        <p className="muted">Give your account a name that helps you recognize it. It starts active, with a zero balance.</p>
        <Link to="/dashboard">Back to your accounts</Link>
      </div>
      <section className="form-panel" aria-label={account ? 'Created account' : 'Account creation'}>
        {account ? (
          <div>
            <p className="success" role="status">Account created.</p>
            <h2 className="created-label">{account.label}</h2>
            <p className="account-id">{account.id}</p>
            <p className="muted">{account.customerName}</p>
            <span className="status-badge status-active">{account.status === 'ACTIVE' ? 'Active' : 'Frozen'}</span>
            <p className="account-balance">{(account.balanceCents / 100).toFixed(2)} units</p>
            <p className="hint">Opening balance: {(account.openingCents / 100).toFixed(2)} units</p>
            <p><Link className="button button-primary" to="/dashboard">View your accounts</Link></p>
          </div>
        ) : (
          <form onSubmit={submit} noValidate aria-busy={loading}>
            <div className="field">
              <label htmlFor="create-account-label">Account label</label>
              <input ref={input} id="create-account-label" name="label" type="text" autoComplete="off" value={label}
                required aria-required="true" aria-invalid={Boolean(fieldError)}
                aria-describedby={fieldError ? 'account-label-hint account-label-error' : 'account-label-hint'}
                disabled={loading} onChange={event => { setLabel(event.target.value); setFieldError(''); }} />
              <p className="hint" id="account-label-hint">1–40 characters after trimming. For example, Everyday savings.</p>
              {fieldError && <p role="alert" className="field-error" id="account-label-error">{fieldError}</p>}
            </div>
            <button className="button button-primary" type="submit" disabled={loading}>
              {loading ? 'Creating account…' : 'Create account'}
            </button>
            <div className="feedback" aria-live="polite">
              {loading && <p role="status" className="muted">Creating your account…</p>}
              {error && <p role="alert" className="error">{error}</p>}
            </div>
          </form>
        )}
      </section>
    </main>
  );
}
