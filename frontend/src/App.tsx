/** Own the single browser router and quiet public Ledger shell. */
import { BrowserRouter, Link, NavLink, Route, Routes } from 'react-router-dom';
import HomePage from './HomePage';
import SignupPage from './identity/SignupPage';

/** Route home and registration while keeping unimplemented features out of the interface. */
export default function App() {
  return (
    <BrowserRouter>
      <div className="shell">
        <a className="help" href="#main">Skip to content</a>
        <header className="site-header">
          <Link className="brand" to="/" aria-label="Ledger home">ledger.</Link>
          <nav aria-label="Main navigation">
            <NavLink to="/" end>Home</NavLink>
            <NavLink to="/signup">Sign up</NavLink>
          </nav>
        </header>
        <main id="main" tabIndex={-1}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="*" element={<HomePage />} />
          </Routes>
        </main>
        <footer className="site-footer">Ledger · Clear records, considered decisions.</footer>
      </div>
    </BrowserRouter>
  );
}
