/** Offer public entry or confirmed session identity, without invented account features. */
import { Link } from 'react-router-dom';
import type { User } from './types';

/** Describe the identity and sign-out action supplied by the session boundary. */
interface HomeProps { user?: User | null; loading?: boolean; error?: string; signOut?: () => Promise<void> }

/** Introduce Ledger or show only the authenticated customer's identity. */
export default function HomePage({ user, loading, error, signOut }: HomeProps = {}) {
  if (user) {
    return (
      <main className="page home-intro">
        <p className="section-label">LEDGER / YOUR PROFILE</p>
        <h1>Welcome, {user.name}.</h1>
        <p className="muted">Signed in as {user.email}.</p>
        <p><Link to="/dashboard">View your accounts</Link></p>
        <button className="button button-primary" onClick={signOut} disabled={loading}>
          {loading ? 'Signing out…' : 'Sign out'}
        </button>
        {loading && <p role="status">Revoking your session securely…</p>}
        {error && <p role="alert" className="error">{error}</p>}
      </main>
    );
  }
  return (
    <main className="page home-intro">
      <p className="section-label">LEDGER / ACCOUNT MANAGEMENT</p>
      <h1>Clarity, from the first step.</h1>
      <p className="muted">Start with a Ledger profile. A considered workspace for managing your accounts.</p>
      <Link className="button button-primary" to="/signup">Create your profile</Link>
      <p><Link to="/login">Sign in</Link></p>
    </main>
  );
}
