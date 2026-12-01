/** Sign in through the real session API with accessible, retryable feedback. */
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { ApiError, login } from '../api';
import { setToken } from './session';
import type { LoginRequest } from '../types';

/** Collect credentials and enter the private route only after backend issuance. */
export default function LoginPage() {
  const demoEnabled = import.meta.env.VITE_DEMO_ENABLED !== 'false';
  const demoEmail = import.meta.env.VITE_DEMO_EMAIL || 'demo@ledger.example';
  const demoPassword = import.meta.env.VITE_DEMO_PASSWORD || 'LedgerDemo!2026';
  const [values, setValues] = useState<LoginRequest>({ email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const feedback = typeof location.state?.feedback === 'string' ? location.state.feedback : '';
  /** Validate the form without trimming a password or claiming unconfirmed access. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const invalid: Record<string, string> = {};
    if (!values.email.trim()) invalid.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()) || values.email.trim().length > 254) {
      invalid.email = 'Enter a valid email address';
    }
    if (!values.password.trim() || values.password.length < 12 || values.password.length > 128) {
      invalid.password = 'Password must be 12–128 characters';
    }
    setErrors(invalid);
    setError('');
    if (Object.keys(invalid).length) return;
    setLoading(true);
    try {
      const result = await login(values);
      setToken(result.token);
      navigate('/dashboard', { replace: true });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Sign-in could not be completed.');
      if (failure instanceof ApiError) setErrors(failure.errors);
    } finally { setLoading(false); }
  }
  return (
    <section className="signup" aria-labelledby="login-title">
      <div>
        <p className="eyebrow">Welcome back</p>
        <h1 id="login-title">Your Ledger, privately.</h1>
        <p className="lead">Sign in with your registered profile. Your session is private to this browser tab.</p>
        <Link to="/signup">Create your profile</Link>
        {demoEnabled && (
          <aside aria-labelledby="demo-title">
            <h2 id="demo-title">Try the demonstration</h2>
            <p>Fictional data only. Email: <strong>{demoEmail}</strong></p>
            <p>Password: <strong>{demoPassword}</strong></p>
            <p>On A1001, deposit 250.00 and withdraw 100.00. Transfer 50.00 to your own A1005 account.</p>
            <p>A1004 is frozen: postings are rejected. A withdrawal larger than the available balance is rejected without changing history.</p>
            <p>Sign in as other@ledger.example with the same demo password to see an independent zero-balance account with empty history.</p>
          </aside>
        )}
      </div>
      <div className="card">
        <form onSubmit={submit} noValidate aria-busy={loading}>
          <h2>Sign in</h2>
          {feedback && <p role="alert" className="error">{feedback}</p>}
          {(['email', 'password'] as const).map(field => (
            <div className="field" key={field}>
              <label htmlFor={`login-${field}`}>{field === 'email' ? 'Email' : 'Password'}</label>
              <input id={`login-${field}`} type={field === 'email' ? 'email' : 'password'}
                autoComplete={field === 'email' ? 'email' : 'current-password'} required aria-required="true"
                maxLength={field === 'email' ? 254 : 128} disabled={loading} value={values[field]}
                aria-invalid={Boolean(errors[field])} aria-describedby={errors[field] ? `login-${field}-error` : undefined}
                onChange={event => setValues(current => ({ ...current, [field]: event.target.value }))} />
              {errors[field] && <p id={`login-${field}-error`} className="error" role="alert">{errors[field]}</p>}
            </div>
          ))}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="button" type="submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
          <p className="help" role="status" aria-live="polite">{loading ? 'Verifying your credentials…' : 'All fields are required.'}</p>
        </form>
      </div>
    </section>
  );
}
