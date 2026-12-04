/** Own the single application router and compact public shell. */
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import HomePage from './HomePage';
import StatusPage from './StatusPage';
import SignupPage from './auth/SignupPage';

/** Route only implemented pages and give unknown URLs a working home link. */
export default function App() {
  return (
    <BrowserRouter>
      <header className="site-header">
        <Link className="brand" to="/">Ledger</Link>
      </header>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/status" element={<StatusPage />} />
        <Route path="*" element={
          <main className="page">
            <h1>Page not found</h1>
            <Link to="/">Return to Ledger</Link>
          </main>
        } />
      </Routes>
    </BrowserRouter>
  );
}
