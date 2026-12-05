/** Show an actual owned snapshot and its complete, searchable statement. */
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Account } from '../types';
import { getAccount } from './accountsApi';
import { ActivityList } from '../transactions/ActivityList';

/** Format exact account cents in the existing fictional units. */
function units(cents: number): string {
  return `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} units`;
}

/** Deny statement rendering until the requested account is confirmed owned. */
export default function AccountDetailPage() {
  const { accountId = '' } = useParams();
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setAccount(null);
    getAccount(accountId).then(value => { if (active) setAccount(value); })
      .catch(failure => { if (active) setError(failure instanceof Error ? failure.message : 'Unable to load account.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accountId, revision]);
  useEffect(() => {
    const previous = document.title;
    document.title = `${accountId} statement · Ledger`;
    return () => { document.title = previous; };
  }, [accountId]);
  return (
    <main className="page account-detail">
      <Link to="/dashboard">Back to accounts</Link>
      <p className="section-label">LEDGER / ACCOUNT STATEMENT</p>
      <h1>{account ? account.label : 'Account detail'}</h1>
      {loading && <p role="status">Loading account…</p>}
      {error && (
        <div className="account-state">
          <p role="alert" className="error">{error}</p>
          <button className="button button-secondary" onClick={() => setRevision(value => value + 1)}>Retry account</button>
        </div>
      )}
      {account && (
        <>
          <section className="balance-summary" aria-label="Account snapshot">
            <p className="account-id">{account.id}</p>
            <p>{account.customerName}</p>
            <span
              role="status"
              className={`status-badge status-${account.status.toLowerCase()}`}
            >
              {account.status === 'FROZEN' ? 'Frozen' : 'Active'}
            </span>
            <p className="muted">Current balance</p>
            <p className="balance-number">{units(account.balanceCents)}</p>
            <p className="hint">Opening balance: {units(account.openingCents)}</p>
            {account.status === 'FROZEN' ? (
              <p className="hint">Frozen account. Money movements are unavailable; your statement remains readable.</p>
            ) : (
              <div className="account-actions">
                <Link
                  className="button button-primary"
                  to={`/movements/new?accountId=${encodeURIComponent(account.id)}`}
                >
                  Deposit or withdraw
                </Link>
                <Link to="/transfers/new">Transfer between accounts</Link>
              </div>
            )}
          </section>
          <ActivityList accountId={account.id} />
        </>
      )}
    </main>
  );
}
