/** Offer the planned public entry without links to unfinished features. */
import { Link } from 'react-router-dom';

/** Introduce the available identity workflow concisely. */
export default function HomePage() {
  return (
    <main className="page home-intro">
      <p className="section-label">LEDGER / ACCOUNT MANAGEMENT</p>
      <h1>Clarity, from the first step.</h1>
      <p className="muted">Start with a Ledger profile. A considered workspace for managing your accounts.</p>
      <Link className="button button-primary" to="/signup">Create your profile</Link>
    </main>
  );
}
