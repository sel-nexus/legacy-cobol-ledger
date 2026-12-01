/** Collect registration details and render backend-confirmed identity feedback. */
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, register } from '../api';
import type { RegistrationRequest, User } from '../types';

/** Render a labeled registration form with validation, pending and retryable error states. */
export default function SignupPage() {
  const [values, setValues] = useState<RegistrationRequest>({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [created, setCreated] = useState<User | null>(null);

  /** Validate current inputs before sending them, then show only a backend-confirmed success. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const invalid: Record<string, string> = {};
    if (!values.name.trim()) invalid.name = 'Name is required';
    else if (values.name.trim().length > 100) invalid.name = 'Name must be at most 100 characters';
    if (!values.email.trim()) invalid.email = 'Email is required';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()) || values.email.trim().length > 254) invalid.email = 'Enter a valid email address';
    if (values.password.length < 12 || values.password.length > 128 || !values.password.trim()) invalid.password = 'Password must be 12–128 characters';
    setErrors(invalid);
    setError('');
    if (Object.keys(invalid).length) return;
    setLoading(true);
    try {
      setCreated(await register(values));
      setValues({ name: '', email: '', password: '' });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Registration could not be completed. Please try again.');
      if (failure instanceof ApiError) setErrors(failure.errors);
    } finally { setLoading(false); }
  }

  return (
    <section className="signup" aria-labelledby="signup-title">
      <div>
        <p className="eyebrow">Get started</p>
        <h1 id="signup-title">A place for your accounts.</h1>
        <p className="lead">Create your Ledger customer profile. Clear records begin with a simple first step.</p>
        <Link to="/">Back to Ledger</Link>
        <p>
          <Link to="/login">Already registered? Sign in</Link>
        </p>
      </div>
      <div className="card">
        {created ? (
          <div className="confirmation" role="status" aria-live="polite">
            <h2>Registration complete</h2>
            <p>Welcome, {created.name}. Your profile is registered as <strong>{created.email}</strong>.</p>
            <Link to="/login">Sign in to Ledger</Link>
            <p className="help">
              Your next step is to sign in with this email and password to continue.
              Registration does not sign you in.
            </p>
          </div>
        ) : (
          <form onSubmit={submit} noValidate aria-busy={loading}>
            <h2>Create your profile</h2>
            {(['name', 'email', 'password'] as const).map(field => (
              <div className="field" key={field}>
                <label htmlFor={field}>{field === 'name' ? 'Name' : field === 'email' ? 'Email' : 'Password'}</label>
                <input id={field} name={field} type={field === 'password' ? 'password' : field === 'email' ? 'email' : 'text'}
                  autoComplete={field === 'password' ? 'new-password' : field} required aria-required="true"
                  maxLength={field === 'name' ? 100 : field === 'email' ? 254 : 128}
                  minLength={field === 'password' ? 12 : undefined}
                  disabled={loading} value={values[field]} aria-invalid={Boolean(errors[field])}
                  aria-describedby={errors[field] ? `${field}-error` : field === 'password' ? 'password-help' : undefined}
                  onChange={event => setValues(current => ({ ...current, [field]: event.target.value }))} />
                {field === 'password' && <p id="password-help" className="help">Use 12–128 characters. You can paste from a password manager.</p>}
                {errors[field] && <p id={`${field}-error`} className="error" role="alert">{errors[field]}</p>}
              </div>
            ))}
            {error && <p className="error" role="alert">{error}</p>}
            <button className="button" disabled={loading} type="submit">{loading ? 'Creating profile…' : 'Create profile'}</button>
            <p className="help" role="status" aria-live="polite">{loading ? 'Saving your registration…' : 'All fields are required.'}</p>
          </form>
        )}
      </div>
    </section>
  );
}
