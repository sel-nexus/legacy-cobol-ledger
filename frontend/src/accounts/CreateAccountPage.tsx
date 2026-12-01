/** Collect a display name and show only server-confirmed, private zero-balance creation. */
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api';
import { getToken } from '../identity/session';
import type { Account } from '../types';
import { createAccount } from './api';

/** Render an accessible creation form with pending, validation, recovery and confirmation states. */
export default function CreateAccountPage() {
  const [name, setName] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [created, setCreated] = useState<Account | null>(null);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  /** Send only a validated name and suppress responses after unmount or authority change. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || created) return;
    const invalid = !name.trim() ? 'Account name is required' :
      name.length > 100 ? 'Account name must be at most 100 characters' : '';
    setFieldError(invalid);
    setError('');
    if (invalid) return;
    const token = getToken();
    setLoading(true);
    try {
      const account = await createAccount(name.trim());
      if (active.current && getToken() === token) setCreated(account);
    } catch (failure) {
      if (active.current && getToken() === token) {
        setError(failure instanceof Error ? failure.message : 'Account creation could not be confirmed. Check your accounts before trying again.');
        if (failure instanceof ApiError) setFieldError(failure.errors.name ?? '');
      }
    } finally { if (active.current) setLoading(false); }
  }
  return (
    <section className="signup" aria-labelledby="create-account-title">
      <div>
        <p className="eyebrow">Your accounts</p>
        <h1 id="create-account-title">Create an account.</h1>
        <p className="lead">Give your account a useful name. It starts active with a zero balance, privately associated with your profile.</p>
        <Link to="/dashboard">Back to accounts</Link>
      </div>
      <div className="card">
        {created ? (
          <div className="confirmation" role="status" aria-live="polite">
            <h2>Account created</h2>
            <p><strong>{created.name}</strong> is ready.</p>
            <p>Account {created.id}</p>
            <p>{created.customerName} · Active · Balance {created.balance}</p>
            <Link className="button" to="/dashboard">Go to dashboard</Link>
          </div>
        ) : (
          <form noValidate onSubmit={submit} aria-busy={loading}>
            <h2>Name your account</h2>
            <div className="field">
              <label htmlFor="create-account-name">Account name</label>
              <input id="create-account-name" name="name" required aria-required="true" maxLength={100}
                value={name} disabled={loading} aria-invalid={Boolean(fieldError)}
                aria-describedby={fieldError ? 'create-account-name-error' : 'create-account-name-help'}
                onChange={event => setName(event.target.value)} />
              <p id="create-account-name-help" className="help">Up to 100 characters. For example, “Rainy day”.</p>
              {fieldError && <p id="create-account-name-error" className="error" role="alert">{fieldError}</p>}
            </div>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="button" type="submit" disabled={loading}>{loading ? 'Creating account…' : 'Create account'}</button>
            <p className="help" role="status" aria-live="polite">{loading ? 'Saving your account…' : 'No opening deposit is required.'}</p>
          </form>
        )}
      </div>
    </section>
  );
}
