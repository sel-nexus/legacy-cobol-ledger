/** Render the public readiness check without customer data or identity controls. */
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, CircleCheck, CircleAlert, RefreshCw, ShieldCheck } from 'lucide-react';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/source-sans-3/400.css';
import '@fontsource/source-sans-3/600.css';

interface HealthResponse { status: 'UP' }
type Readiness = { kind: 'loading' } | { kind: 'ready'; health: HealthResponse } | { kind: 'error'; message: string };

const styles = `
.ledger-status { --background: oklch(97% .01 165); --surface: white; --foreground: #183b32;
  --foreground-muted: #526a62; --primary: #154c40; --border: #d6e3dc; --ring: #267c66;
  --error: #982f2f; --error-surface: #fff1ef; --success-surface: #edf7f1;
  min-height: 100dvh; background: var(--background); color: var(--foreground);
  font: 400 18px/1.55 'Source Sans 3', sans-serif; padding: 0 24px; box-sizing: border-box; }
.ledger-status *, .ledger-status *::before, .ledger-status *::after { box-sizing: border-box; }
.ledger-status header { max-width: 1080px; margin: auto; padding: 28px 0; border-bottom: 1px solid var(--border);
  display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.ledger-status .brand { display: flex; align-items: center; gap: 12px; font: 700 24px 'Manrope', sans-serif; }
.ledger-status .brand svg { background: var(--primary); color: white; padding: 8px; width: 40px; height: 40px; border-radius: 12px; }
.ledger-status main { max-width: 720px; margin: auto; padding: 64px 0; }
.ledger-status .eyebrow { text-transform: uppercase; letter-spacing: .14em; font-size: 13px; font-weight: 600; }
.ledger-status h1 { font: 700 clamp(30px, 5vw, 40px)/1.2 'Manrope', sans-serif; letter-spacing: -.035em; margin: 12px 0 20px; }
.ledger-status .intro { color: var(--foreground-muted); max-width: 580px; margin-bottom: 32px; }
.ledger-status .panel { background: var(--surface); border: 1px solid var(--border); border-radius: 16px;
  padding: 32px; box-shadow: 0 10px 30px rgb(21 76 64 / .08); }
.ledger-status .result { display: flex; align-items: center; gap: 14px; padding: 20px; border-radius: 12px; background: var(--success-surface); }
.ledger-status .result.error { background: var(--error-surface); color: var(--error); }
.ledger-status h2 { font: 600 20px 'Manrope', sans-serif; margin: 0; }
.ledger-status .result p { margin: 4px 0 0; }
.ledger-status dl { margin: 24px 0; }
.ledger-status dl div { display: flex; justify-content: space-between; gap: 16px; padding: 12px 0; border-bottom: 1px solid var(--border); }
.ledger-status dt { color: var(--foreground-muted); }
.ledger-status dd { margin: 0; font-weight: 600; }
.ledger-status button { display: inline-flex; align-items: center; justify-content: center; gap: 10px;
  min-height: 48px; padding: 12px 20px; border: 0; border-radius: 12px; color: white;
  background: var(--primary); font: 600 16px 'Source Sans 3', sans-serif; cursor: pointer; }
.ledger-status button:hover:not(:disabled) { background: #103c32; }
.ledger-status button:focus-visible { outline: 3px solid var(--ring); outline-offset: 3px; }
.ledger-status button:disabled { opacity: .65; cursor: wait; }
.ledger-status .note { color: var(--foreground-muted); font-size: 16px; display: flex; align-items: flex-start; gap: 10px; margin-top: 24px; }
.ledger-status .note svg { flex-shrink: 0; margin-top: 3px; }
@media (max-width: 520px) { .ledger-status { padding: 0 16px; } .ledger-status main { padding: 40px 0; }
  .ledger-status .panel { padding: 20px; } .ledger-status header > span { font-size: 14px; }
  .ledger-status .result { padding: 16px; } }
`;

/** Fetch liveness and expose loading, failure and retry states accessibly. */
export function StatusPage() {
  const [state, setState] = useState<Readiness>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 10000);
    /** Validate the live API response; report failures without claiming readiness. */
    async function checkHealth() {
      setState({ kind: 'loading' });
      try {
        const configuredBase = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');
        // Registration uses a versioned prefix; liveness stays outside that namespace.
        const base = configuredBase.replace(/\/api\/v1$/, '');
        if (base && (!base.startsWith('/') || base.startsWith('//') || /[?#]/.test(base))) {
          throw new Error('The API base must be a same-origin path.');
        }
        const response = await fetch(`${base}/api/health`, { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (!response.ok) throw new Error(`The health check returned HTTP ${response.status}.`);
        const health: unknown = await response.json();
        if (!health || typeof health !== 'object' || !('status' in health) || health.status !== 'UP') {
          throw new Error('The service did not report a healthy status.');
        }
        if (active) setState({ kind: 'ready', health: { status: health.status } });
      } catch (error) {
        if (active) setState({ kind: 'error', message: controller.signal.aborted
          ? 'The health check timed out. Please try again.'
          : error instanceof Error ? error.message : 'Unable to reach the service. Please try again.' });
      } finally {
        window.clearTimeout(timeout);
      }
    }
    void checkHealth();
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [attempt]);

  const loading = state.kind === 'loading';
  return (
    <div className="ledger-status">
      <style>{styles}</style>
      <header>
        <div className="brand">
          <Activity aria-hidden="true" />
          <span>Ledger</span>
        </div>
        <span>Public service status</span>
      </header>
      <main>
        <p className="eyebrow">Runtime readiness</p>
        <h1>A clear view of availability.</h1>
        <p className="intro">Check whether the Ledger API is responding. This public check never requests your accounts or financial information.</p>
        <section className="panel" aria-label="Service availability" aria-busy={loading}>
          <div role={state.kind === 'error' ? 'alert' : 'status'} aria-live="polite"
            className={`result ${state.kind === 'error' ? 'error' : ''}`}>
            {state.kind === 'ready' ? <CircleCheck aria-hidden="true" />
              : state.kind === 'error' ? <CircleAlert aria-hidden="true" /> : <RefreshCw aria-hidden="true" />}
            <div>
              <h2>{loading ? 'Checking service…' : state.kind === 'ready' ? 'Service is available' : 'Service check failed'}</h2>
              <p>{state.kind === 'error' ? state.message : loading ? 'Waiting for a response from the API.' : 'The Ledger API is responding.'}</p>
            </div>
          </div>
          <dl>
            <div>
              <dt>API health</dt>
              <dd>{state.kind === 'ready' ? state.health.status : loading ? 'Checking' : 'Not confirmed'}</dd>
            </div>
            <div>
              <dt>Check scope</dt>
              <dd>Public liveness</dd>
            </div>
          </dl>
          <button disabled={loading} onClick={() => setAttempt(value => value + 1)}>
            <RefreshCw size={18} aria-hidden="true" />
            {loading ? 'Checking…' : 'Check again'}
          </button>
        </section>
        <p className="note">
          <ShieldCheck size={20} aria-hidden="true" />
          <span>Availability is not a confirmation of account access or transaction processing.</span>
        </p>
      </main>
    </div>
  );
}

export default StatusPage;

// Only the interim HTML entry opts into mounting; importing the page in a router does not mount it.
const container = typeof document === 'undefined' ? null : document.getElementById('root');
if (container?.dataset.standaloneStatus === 'true' && !import.meta.env.TEST) {
  createRoot(container).render(<StatusPage />);
}
