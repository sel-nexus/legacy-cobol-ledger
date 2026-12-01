/** Show an owned account and reuse its fixed-account private history view. */
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { listAccounts } from './api';
import { getToken } from '../identity/session';
import type { Account } from '../types';
import HistoryPage from '../transactions/HistoryPage';

/** Resolve only owned account DTOs; never show history when the account is missing or foreign. */
export default function AccountDetailPage() {
  const { accountId = '' } = useParams();
  const [account, setAccount] = useState<Account | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const token = getToken();
    setAccount(null); setError(''); setLoading(true);
    listAccounts().then(items => {
      if (!active || getToken() !== token) return;
      const owned = items.find(item => item.id === accountId);
      if (owned) setAccount(owned); else setError('Account not found. Return to your owned accounts.');
    }).catch(failure => {
      if (active && getToken() === token) setError(failure instanceof Error ? failure.message : 'Unable to load account.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accountId, attempt]);
  return (
    <section className="account-detail" aria-label="Account details" aria-busy={loading}>
      <Link to="/dashboard">Return to accounts</Link>
      {loading && <p role="status">Loading account details…</p>}
      {error && (
        <div className="account-feedback">
          <p role="alert" className="error">{error}</p>
          <button className="button button-quiet" onClick={() => setAttempt(value => value + 1)}>Retry account details</button>
        </div>
      )}
      {account && (
        <>
          <div className="dashboard-heading">
            <div>
              <p className="eyebrow">Account · ****{account.id.slice(-4)}</p>
              <h1>{account.name}</h1>
              <p className="help">{account.customerName} · {account.status === 'ACTIVE' ? 'Active' : 'Frozen — money movements will be rejected'}</p>
            </div>
            <div className="balance-summary">
              <p className="help">Current balance</p>
              <p className="summary-number">{account.balance}</p>
              <Link to={`/transactions/new?accountId=${encodeURIComponent(account.id)}`}>Move money · {account.name}</Link>
            </div>
          </div>
          <HistoryPage accountId={account.id} />
        </>
      )}
    </section>
  );
}
