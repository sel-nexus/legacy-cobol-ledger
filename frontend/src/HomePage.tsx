/** Introduce Ledger without fabricated balances, accounts or activity. */
import { Link } from 'react-router-dom';

/** Render the concise public entry and primary registration action. */
export default function HomePage() {
  return (
    <section className="home">
      <p className="eyebrow">Your account workspace</p>
      <h1>A clearer view.<br />A considered ledger.</h1>
      <p className="lead">Ledger brings account records and everyday money movements into one focused workspace. Begin with your customer profile.</p>
      <Link className="button" to="/signup">Create your profile</Link>
    <p><Link to="/login">Already registered? Sign in</Link></p>
    </section>
  );
}
