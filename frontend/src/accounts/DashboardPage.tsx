/** Show owned balances with shareable filters and calm, recoverable states. */
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { AccountOverview } from '../types';
import { useSession } from '../auth/useSession';
import { listAccounts } from './accountsApi';
import { ActivityList } from '../transactions/ActivityList';

/** Display exact cents in the ledger's fictional units, without inventing a currency. */
function units(cents: number): string {
  return `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} units`;
}

/** Fetch only after the protected route establishes identity; discard stale filter responses. */
export default function DashboardPage() {
  const session = useSession();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const status = params.get('status') ?? '';
  const [search, setSearch] = useState(q);
  const [overview, setOverview] = useState<AccountOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => { setSearch(q); }, [q]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setOverview(null);
    listAccounts(q, status).then(result => {
      if (active) setOverview(result);
    }).catch(failure => {
      if (active) setError(failure instanceof Error ? failure.message : 'Unable to load accounts. Try again.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [q, status, revision, session.user?.id]);

  /** Commit search to browser history rather than hiding navigable state in memory. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = new URLSearchParams(params);
    if (search.trim()) next.set('q', search.trim()); else next.delete('q');
    setParams(next);
  }
  /** Update the status URL without discarding the current search. */
  function filter(value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set('status', value); else next.delete('status');
    setParams(next);
  }
  /** Clear account filters while retaining the independently shareable activity view. */
  function clearFilters() {
    const next = new URLSearchParams(params);
    next.delete('q');
    next.delete('status');
    setParams(next);
  }
  const filtered = Boolean(q || status);
  return (
    <main className="page dashboard">
      <div className="dashboard-heading">
        <div>
          <p className="section-label">LEDGER / YOUR ACCOUNTS</p>
          <h1>Account overview</h1>
          <p className="muted">Your balances, in one place. Signed in as {session.user?.name}.</p>
        </div>
        <Link to="/session">Your profile</Link>
      </div>
      <p>
        <Link to="/movements/new">Deposit or withdraw</Link>
      </p>
      <p>
        <Link to="/transfers/new">Transfer between accounts</Link>
      </p>
      <section className="balance-summary" aria-label="Total owned balance" aria-busy={loading}>
        <p className="muted">Total across your accounts</p>
        <p className="balance-number">{overview ? units(overview.totalBalanceCents) : '—'}</p>
        <p className="hint">Includes active and frozen accounts. Filters apply only to the cards below.</p>
      </section>
      <form className="account-filters" onSubmit={submit} aria-label="Account filters">
        <div>
          <label htmlFor="account-search">Search your accounts</label>
          <input id="account-search" type="search" maxLength={100} value={search}
            placeholder="Account ID, label or customer name"
            onChange={event => setSearch(event.target.value)} />
        </div>
        <div>
          <label htmlFor="account-status">Status</label>
          <select id="account-status" value={status} onChange={event => filter(event.target.value)}>
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="FROZEN">Frozen</option>
          </select>
        </div>
        <button className="button button-secondary" type="submit">Search</button>
        {filtered && <button className="button button-secondary" type="button" onClick={clearFilters}>Clear filters</button>}
      </form>
      <section aria-label="Owned accounts" aria-busy={loading}>
        {loading && (
          <div>
            <p role="status" className="muted">Loading your accounts…</p>
            <div className="account-grid" aria-hidden="true">
              <div className="account-skeleton" />
              <div className="account-skeleton" />
            </div>
          </div>
        )}
        {error && (
          <div className="account-state">
            <p role="alert" className="error">{error}</p>
            <button className="button button-secondary" onClick={() => setRevision(value => value + 1)}>Retry accounts</button>
          </div>
        )}
        {!loading && overview && overview.items.length === 0 && (
          <div className="account-state" role="status">
            <h2>{filtered ? 'No matching accounts' : 'Your first account starts here'}</h2>
            <p className="muted">
              {filtered
                ? 'Try a different search or clear the filters.'
                : 'Create your first account with a label of your choice and a zero opening balance.'}
            </p>
            {!filtered && <Link className="button button-primary" to="/accounts/new">Create account</Link>}
          </div>
        )}
        {!loading && overview && overview.items.length > 0 && (
          <div className="account-grid">
            {overview.items.map(account => (
              <article className="account-card" key={account.id} aria-label={`Account ${account.id}`}>
                <div className="account-card-heading">
                  <span className="account-id">{account.id}</span>
                  <span role="status" className={`status-badge status-${account.status.toLowerCase()}`}>
                    {account.status === 'FROZEN' ? 'Frozen' : 'Active'}
                  </span>
                </div>
                <h2>{account.label}</h2>
                <p className="muted">{account.customerName}</p>
                <p className="account-balance">{units(account.balanceCents)}</p>
                <p className="hint">Opening balance: {units(account.openingCents)}</p>
                {account.status === 'FROZEN' && <p className="hint">Frozen account. Money movements are unavailable.</p>}
                <p>
                  <Link to={`/accounts/${encodeURIComponent(account.id)}`}>View details for {account.id}</Link>
                </p>
              </article>
            ))}
          </div>
        )}
      </section>
      {!loading && overview && (overview.items.length > 0 || filtered) && (
        <p>
          <Link className="button button-primary" to="/accounts/new">Create account</Link>
        </p>
      )}
      {!loading && overview && <ActivityList title="Recent activity" prefix="activity_" timeline />}
    </main>
  );
}
