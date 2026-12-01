/** Own the single browser router and quiet public Ledger shell. */
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import HomePage from './HomePage';
import SignupPage from './identity/SignupPage';
import LoginPage from './identity/LoginPage';
import DashboardPage from './accounts/DashboardPage';
import CreateAccountPage from './accounts/CreateAccountPage';
import MovementPage from './transactions/MovementPage';
import HistoryPage from './transactions/HistoryPage';
import AccountDetailPage from './accounts/AccountDetailPage';
import { useEffect, useState } from 'react';
import { ApiError, me, logout } from './api';
import { getToken, subscribeSession } from './identity/session';
import type { User } from './types';

/** Route home and registration while keeping unimplemented features out of the interface. */
export default function App() {
  return (
    <BrowserRouter>
      <RouteTitle />
      <div className="shell">
        <a className="help" href="#main">Skip to content</a>
        <header className="site-header">
          <Link className="brand" to="/" aria-label="Ledger home">ledger.</Link>
          <nav aria-label="Main navigation">
            <NavLink to="/" end>Home</NavLink>
            <NavLink to="/signup">Sign up</NavLink>
            <NavLink to="/login">Sign in</NavLink>
            <NavLink to="/dashboard">Accounts</NavLink>
            <NavLink to="/accounts/new">Create account</NavLink>
            <NavLink to="/transactions/new">Move money</NavLink>
            <NavLink to="/transactions" end>History</NavLink>
            <NavLink to="/me">Your profile</NavLink>
          </nav>
        </header>
        <main id="main" tabIndex={-1}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/dashboard" element={<SessionHome overview />} />
            <Route path="/accounts/new" element={<SessionHome creation />} />
            <Route path="/transactions/new" element={<SessionHome posting />} />
            <Route path="/transactions" element={<SessionHome history />} />
            <Route path="/accounts/:accountId" element={<SessionHome detail />} />
            <Route path="/me" element={<SessionHome />} />
            <Route path="*" element={<HomePage />} />
          </Routes>
        </main>
        <footer className="site-footer">Ledger · Clear records, considered decisions.</footer>
      </div>
    </BrowserRouter>
  );
}

/** Keep the browser tab label aligned with the current route, without customer data. */
function RouteTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    const titles: Record<string, string> = {
      '/signup': 'Create profile',
      '/login': 'Sign in',
      '/dashboard': 'Accounts',
      '/accounts/new': 'Create account',
      '/transactions/new': 'Move money',
      '/transactions': 'Transaction history',
      '/me': 'Your profile',
    };
    const title = titles[pathname] ?? (pathname.startsWith('/accounts/') ? 'Account details' : null);
    document.title = title ? `${title} · Ledger` : 'Ledger · Clear records';
  }, [pathname]);
  return null;
}

/** Verify browser access before showing the owner's identity, never fabricated financial data. */
function SessionHome({
  overview = false, creation = false, posting = false, history = false, detail = false,
}: {
  overview?: boolean;
  creation?: boolean;
  posting?: boolean;
  history?: boolean;
  detail?: boolean;
}) {
  const navigate = useNavigate();
  const [token, setToken] = useState(getToken);
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  useEffect(() => subscribeSession(() => { setUser(null); setToken(getToken()); setSigningOut(false); }), []);
  useEffect(() => {
    let active = true;
    setUser(null);
    setError('');
    setLoading(true);
    if (token) {
      me().then(owner => { if (active && getToken() === token) setUser(owner); })
        .catch(failure => {
          if (active && !(failure instanceof ApiError && failure.status === 401)) {
            setError(failure instanceof Error ? failure.message : 'Unable to verify your session.');
          }
        }).finally(() => { if (active) setLoading(false); });
    } else setLoading(false);
    return () => { active = false; };
  }, [token, attempt]);
  /** Finish sign-out feedback only if no replacement login has taken authority. */
  async function signOut() {
    const requestToken = getToken();
    setSigningOut(true);
    let feedback = '';
    try { await logout(); }
    catch (failure) {
      feedback = 'Browser access cleared. Remote revocation could not be confirmed. ' +
        (failure instanceof Error ? failure.message : 'Please try again later.');
    } finally {
      const currentToken = getToken();
      if (currentToken && currentToken !== requestToken) return;
      setUser(null);
      setSigningOut(false);
      navigate('/login', { replace: true, state: { feedback } });
    }
  }
  if (!token) return <Navigate to="/login" replace />;
  return (
    <section className={overview || history || detail ? 'private-workspace' : 'home'} aria-labelledby="session-title">
      {!overview && !creation && !posting && !history && !detail && <p className="eyebrow">Private profile</p>}
      {!overview && !creation && !posting && !history && !detail && <h1 id="session-title">Your session</h1>}
      {loading && <p role="status">Verifying your session…</p>}
      {error && (
        <div>
          <p className="error" role="alert">{error}</p>
          <button className="button" onClick={() => setAttempt(value => value + 1)}>Try again</button>
        </div>
      )}
      {user && (
        <div>
          <h2 id={overview || creation || posting || history || detail ? 'session-title' : undefined}>Welcome, {user.name}.</h2>
          <p>Signed in as <strong>{user.email}</strong>.</p>
          <p className="help">Your registered identity is verified. Sign out to revoke this tab’s access.</p>
        </div>
      )}
      {overview && user && <DashboardPage />}
      {creation && user && <CreateAccountPage />}
      {posting && user && <MovementPage />}
      {history && user && <HistoryPage />}
      {detail && user && <AccountDetailPage />}
      <button className="button button-quiet" onClick={signOut} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
    </section>
  );
}
