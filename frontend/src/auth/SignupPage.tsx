/** Provide a focused, accessible registration flow without implying sign-in. */
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api';
import type { RegistrationRequest, User } from '../types';
import { register } from './authApi';

/** Validate the shared identity rules before sending a request. */
function validate(values: RegistrationRequest): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!values.name.trim() || values.name.trim().length > 40) errors.name = 'Enter a name of 1–40 characters.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim()) || values.email.trim().length > 254) {
    errors.email = 'Enter a valid email address of at most 254 characters.';
  }
  if (!values.password.trim() || values.password.length < 12 || values.password.length > 72) {
    errors.password = 'Use 12–72 characters.';
  } else if (new TextEncoder().encode(values.password).length > 72) {
    errors.password = 'Use at most 72 UTF-8 bytes.';
  }
  return errors;
}

/** Render labelled fields with recoverable errors and durable-creation feedback. */
export default function SignupPage() {
  const [values, setValues] = useState<RegistrationRequest>({ name: '', email: '', password: '' });
  const [fields, setFields] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<User | null>(null);

  /** Block invalid submissions and display the actual API result. */
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || created) return;
    const errors = validate(values);
    setFields(errors);
    setError('');
    if (Object.keys(errors).length) return;
    setLoading(true);
    try {
      const user = await register(values);
      setCreated(user);
      setValues(previous => ({ ...previous, password: '' }));
    } catch (failure) {
      if (failure instanceof ApiError) setFields(failure.body.fields);
      setError(failure instanceof Error ? failure.message : 'Unable to create your profile. Try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="page signup-layout">
      <section aria-labelledby="signup-title">
        <p className="section-label">LEDGER / REGISTRATION</p>
        <h1 id="signup-title">A clear place to start.</h1>
        <p className="muted">Create your Ledger profile with your name, email and a strong password.</p>
        <p className="muted">Registration creates your identity, not a financial account or a signed-in session.</p>
        <Link to="/">Back to Ledger</Link>
        <p><Link to="/login">Already registered? Sign in</Link></p>
      </section>
      <section className="form-panel" aria-labelledby="form-title">
        <h2 id="form-title">Create your profile</h2>
        <form noValidate onSubmit={submit} aria-busy={loading}>
          {(['name', 'email', 'password'] as const).map(field => (
            <div className="field" key={field}>
              <label htmlFor={field}>{field === 'name' ? 'Full name' : field === 'email' ? 'Email' : 'Password'}</label>
              <input
                id={field}
                name={field}
                type={field === 'name' ? 'text' : field}
                autoComplete={field === 'password' ? 'new-password' : field}
                required
                aria-required="true"
                aria-invalid={Boolean(fields[field])}
                aria-describedby={fields[field] ? `${field}-error` : field === 'password' ? 'password-hint' : undefined}
                disabled={loading || Boolean(created)}
                value={values[field]}
                onChange={event => {
                  setValues(previous => ({ ...previous, [field]: event.target.value }));
                  setFields(previous => ({ ...previous, [field]: '' }));
                  setError('');
                }}
              />
              {field === 'password' && <p className="hint" id="password-hint">12–72 characters, up to 72 UTF-8 bytes.</p>}
              {fields[field] && <p className="field-error" id={`${field}-error`} role="alert">{fields[field]}</p>}
            </div>
          ))}
          <button className="button button-primary" type="submit" disabled={loading || Boolean(created)}>
            {loading ? 'Creating profile…' : created ? 'Profile created' : 'Create profile'}
          </button>
          <div className="feedback" aria-live="polite">
            {loading && <p role="status" className="muted">Saving your profile securely…</p>}
            {created && <p role="status" className="success">Profile created for {created.name} ({created.email}).</p>}
          </div>
          {error && <p role="alert" className="error">{error}</p>}
          {created && <Link className="button button-primary" to="/login">Sign in to Ledger</Link>}
        </form>
      </section>
    </main>
  );
}
