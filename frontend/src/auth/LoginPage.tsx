/** Provide an accessible sign-in flow using the existing Ledger form language. */
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../api';
import type { LoginRequest } from '../types';
import { login } from './authApi';
import { useSession } from './useSession';

/** Validate credential syntax and BCrypt's byte limit before network submission. */
function validate(values: LoginRequest): Record<string, string> {
  const fields: Record<string, string> = {};
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()) || values.email.trim().length > 254) {
    fields.email = 'Enter a valid email address of at most 254 characters.';
  }
  if (!values.password.trim() || values.password.length < 12 || values.password.length > 72) {
    fields.password = 'Use 12–72 characters.';
  } else if (new TextEncoder().encode(values.password).length > 72) {
    fields.password = 'Use at most 72 UTF-8 bytes.';
  }
  return fields;
}

/** Sign in with server-issued identity and show recoverable loading and error states. */
export default function LoginPage() {
  const session = useSession();
  const navigate = useNavigate();
  const [values, setValues] = useState<LoginRequest>({ email: '', password: '' });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  /** Accept only the real login result and clear password state after success. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const errors = validate(values);
    setFields(errors);
    setError('');
    if (Object.keys(errors).length) return;
    setLoading(true);
    try {
      const result = await login(values);
      session.accept(result);
      setValues(previous => ({ ...previous, password: '' }));
      navigate('/session', { replace: true });
    } catch (failure) {
      if (failure instanceof ApiError) setFields(failure.body.fields);
      setError(failure instanceof Error ? failure.message : 'Unable to sign in. Try again.');
    } finally { setLoading(false); }
  }

  return (
    <main className="page signup-layout">
      <section aria-labelledby="login-title">
        <p className="section-label">LEDGER / SIGN IN</p>
        <h1 id="login-title">Welcome back.</h1>
        <p className="muted">Sign in securely with your Ledger profile.</p>
        {import.meta.env.VITE_SEED_ON_STARTUP === 'true' ? (
          <div className="demo-hints">
            <label htmlFor="demo-account">Demo account</label>
            <select id="demo-account" defaultValue="" onChange={event => {
              const email = event.target.value;
              if (email) setValues({ email, password: 'LedgerDemo!2026' });
            }}>
              <option value="">Choose a demo customer</option>
              {['Asha Rao', 'Ben Carter', 'Carlos Silva', 'Dina Patel', 'Emma Wilson'].map((name, index) => {
                const email = ['asha', 'ben', 'carlos', 'dina', 'emma'][index] + '@example.com';
                return <option key={email} value={email}>{name} · Customer · {email}</option>;
              })}
            </select>
            <p className="muted">
              Demo import is enabled. Use asha@example.com, ben@example.com, carlos@example.com,
              dina@example.com or emma@example.com.
            </p>
            <p className="hint">
              Default dummy demo password:{' '}
              <code>LedgerDemo!2026</code>
              . If the operator changed DEMO_PASSWORD before import, use that value instead.
              Each profile sees only its own accounts.
            </p>
          </div>
        ) : (
          <p className="muted">Use the email and password you registered. Demo profiles are not available yet.</p>
        )}
        <Link to="/signup">Create your profile</Link>
      </section>
      <section className="form-panel" aria-labelledby="form-title">
        <h2 id="form-title">Sign in to Ledger</h2>
        <form noValidate onSubmit={submit} aria-busy={loading}>
          {(['email', 'password'] as const).map(field => (
            <div className="field" key={field}>
              <label htmlFor={field}>{field === 'email' ? 'Email' : 'Password'}</label>
              <input
                id={field}
                name={field}
                type={field}
                autoComplete={field === 'password' ? 'current-password' : 'email'}
                required
                aria-required="true"
                aria-invalid={Boolean(fields[field])}
                aria-describedby={fields[field] ? `${field}-error` : undefined}
                disabled={loading}
                value={values[field]}
                onChange={event => {
                  setValues(previous => ({ ...previous, [field]: event.target.value }));
                  setFields(previous => ({ ...previous, [field]: '' }));
                  setError('');
                }}
              />
              {fields[field] && <p className="field-error" id={`${field}-error`} role="alert">{fields[field]}</p>}
            </div>
          ))}
          <button className="button button-primary" type="submit" disabled={loading}>
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
          <div className="feedback" aria-live="polite">
            {loading && <p role="status" className="muted">Checking your credentials securely…</p>}
          </div>
          {error && <p role="alert" className="error">{error}</p>}
        </form>
      </section>
    </main>
  );
}
