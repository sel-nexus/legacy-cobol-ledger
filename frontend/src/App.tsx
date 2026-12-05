/** Own the single router and shared authenticated identity boundary. */
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import HomePage from './HomePage';
import StatusPage from './StatusPage';
import SignupPage from './auth/SignupPage';
import LoginPage from './auth/LoginPage';
import DashboardPage from './accounts/DashboardPage';
import CreateAccountPage from './accounts/CreateAccountPage';
import AccountDetailPage from './accounts/AccountDetailPage';
import MovementPage from './transactions/MovementPage';
import TransferPage from './transfers/TransferPage';
import { SessionProvider, useSession } from './auth/useSession';

/** Deny protected rendering until saved sessions have been validated server-side. */
function ProtectedHome({ dashboard = false, createAccount = false, movement = false, transfer = false, detail = false }: { dashboard?: boolean; createAccount?: boolean; movement?: boolean; transfer?: boolean; detail?: boolean }) {
  const session = useSession();
  if (session.user) return (
    detail ? <AccountDetailPage />
      : transfer ? <TransferPage />
      : movement ? <MovementPage />
      : createAccount ? <CreateAccountPage />
      : dashboard ? <DashboardPage />
      : <HomePage {...session} />
  );
  if (session.loading) return (
    <main className="page">
      <p role="status">Checking your session…</p>
    </main>
  );
  if (session.error) {
    return (
      <main className="page">
        <p role="alert" className="error">{session.error}</p>
        <button className="button button-primary" onClick={session.retry}>Retry session check</button>
      </main>
    );
  }
  return <Navigate to="/login" replace />;
}

/** Keep the root public, forwarding confirmed identities to their protected home. */
function PublicHome() {
  const session = useSession();
  return session.user ? <Navigate to="/session" replace /> : <HomePage />;
}

/** Keep account navigation and session revocation available throughout the portal. */
function PortalHeader() {
  const session = useSession();
  const location = useLocation();
  const profile = location.pathname === '/session' || location.pathname === '/home';
  return (
    <header className="site-header">
      <Link className="brand" to="/">Ledger</Link>
      <nav aria-label="Portal navigation">
        <Link to="/status">Service status</Link>
        {session.user && !profile && (
          <button className="button button-secondary" onClick={session.signOut} disabled={session.loading}>Sign out</button>
        )}
      </nav>
    </header>
  );
}

/** Route only implemented pages and keep unknown URLs recoverable. */
export default function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <PortalHeader />
        <Routes>
          <Route path="/" element={<PublicHome />} />
          <Route path="/status" element={<StatusPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/session" element={<ProtectedHome />} />
          <Route path="/home" element={<ProtectedHome />} />
          <Route path="/dashboard" element={<ProtectedHome dashboard />} />
          <Route path="/accounts/new" element={<ProtectedHome createAccount />} />
          <Route path="/accounts/:accountId" element={<ProtectedHome detail />} />
          <Route path="/movements/new" element={<ProtectedHome movement />} />
          <Route path="/transfers/new" element={<ProtectedHome transfer />} />
          <Route
            path="*"
            element={
              <main className="page">
                <h1>Page not found</h1>
                <Link to="/">Return to Ledger</Link>
              </main>
            }
          />
        </Routes>
      </SessionProvider>
    </BrowserRouter>
  );
}
