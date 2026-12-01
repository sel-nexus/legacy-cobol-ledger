/** Show server-owned accounts with shareable filters and recoverable asynchronous states. */
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getToken } from '../identity/session';
import type { Account, HistoryPage } from '../types';
import { listAccounts, totalBalance } from './api';
import { AccountCard } from './AccountCard';
import { listHistory } from '../transactions/historyApi';
import { ActivityList } from '../transactions/ActivityList';

/** Fetch the current URL selection; suppress stale responses after filter or authority changes. */
export default function DashboardPage() {
  const [activity, setActivity] = useState<HistoryPage | null>(null);
  const [activityError, setActivityError] = useState('');
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityAttempt, setActivityAttempt] = useState(0);
  const [params, setParams] = useSearchParams();
  const query = params.get('query') ?? '';
  const status = params.get('status') ?? '';
  const [search, setSearch] = useState(query);
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => setSearch(query), [query]);
  useEffect(() => {
    let active = true;
    const token = getToken();
    setLoading(true);
    setAccounts(null);
    setError('');
    listAccounts(query, status).then(items => {
      if (active && getToken() === token) setAccounts(items);
    }).catch(failure => {
      if (active && getToken() === token) setError(failure instanceof Error ? failure.message : 'Unable to load accounts.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [query, status, attempt]);
  useEffect(() => {
    let active = true;
    const token = getToken();
    setActivity(null); setActivityError(''); setActivityLoading(true);
    listHistory('', '', '', 0, 5).then(value => {
      if (active && getToken() === token) setActivity(value);
    }).catch(failure => {
      if (active && getToken() === token) setActivityError(failure instanceof Error ? failure.message : 'Unable to load recent activity.');
    }).finally(() => { if (active) setActivityLoading(false); });
    return () => { active = false; };
  }, [activityAttempt]);
  /** Preserve unrelated URL parameters while changing a navigable filter. */
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next);
  }
  return (
    <section className="dashboard" aria-labelledby="accounts-title">
      <div className="dashboard-heading">
        <div>
          <p className="eyebrow">Your accounts</p>
          <h1 id="accounts-title">Balance, in perspective.</h1>
          <p className="help">A private overview. Original customer records remain part of each account.</p>
        </div>
        {accounts && (
          <div className="balance-summary">
            <p className="help">{query || status ? 'Matching balance' : 'Total balance'}</p>
            <p className="summary-number">{totalBalance(accounts)}</p>
            <p className="help">{accounts.length} {accounts.length === 1 ? 'account' : 'accounts'} · includes frozen balances</p>
          </div>
        )}
      </div>
      <form className="account-filters" onSubmit={event => { event.preventDefault(); filter('query', search.trim()); }}>
        <div className="field">
          <label htmlFor="account-search">Search accounts</label>
          <input id="account-search" type="search" maxLength={100} placeholder="Name or customer record"
            value={search} onChange={event => setSearch(event.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="account-status">Account status</label>
          <select id="account-status" value={status} onChange={event => filter('status', event.target.value)}>
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="FROZEN">Frozen</option>
          </select>
        </div>
        <button className="button" type="submit">Search</button>
      </form>
      <div aria-busy={loading}>
        {loading && <p role="status" className="account-feedback">Loading your accounts…</p>}
        {error && (
          <div className="account-feedback">
            <p role="alert" className="error">{error}</p>
            <button className="button button-quiet" onClick={() => setAttempt(value => value + 1)}>Retry accounts</button>
          </div>
        )}
        {accounts && accounts.length === 0 && (
          <div className="account-feedback">
            <h2>{query || status ? 'No matching accounts' : 'No accounts yet'}</h2>
            <p className="help">
              {query || status ? 'Try a different name or status.' : 'Your profile is ready. Create your first account with a zero balance.'}
            </p>
            {!query && !status && <Link className="button" to="/accounts/new">Create your first account</Link>}
            {(query || status) && <button className="button button-quiet" onClick={() => setParams({})}>Clear filters</button>}
          </div>
        )}
        {accounts && accounts.length > 0 && (
          <div className="account-grid">
            {accounts.map(account => <AccountCard key={account.id} account={account} />)}
          </div>
        )}
      </div>
      <section className="recent-activity" aria-labelledby="recent-title" aria-busy={activityLoading}>
        <div className="activity-heading">
          <h2 id="recent-title">Recent activity</h2>
          <Link to="/transactions">View all history</Link>
        </div>
        <p className="help">Your latest five successful movements, across all accounts.</p>
        {activityLoading && <p role="status">Loading recent activity…</p>}
        {activityError && (
          <div className="account-feedback">
            <p role="alert" className="error">{activityError}</p>
            <button className="button button-quiet" onClick={() => setActivityAttempt(value => value + 1)}>Retry recent activity</button>
          </div>
        )}
        {activity && <ActivityList items={activity.items} label="Recent activity" />}
        {activity && !activity.items.length && <Link to="/transactions/new">Make a money movement</Link>}
      </section>
    </section>
  );
}
