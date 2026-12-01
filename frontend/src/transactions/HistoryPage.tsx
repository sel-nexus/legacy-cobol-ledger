/** Provide shareable private history filters and bounded page navigation. */
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getToken } from '../identity/session';
import type { HistoryPage as HistoryResult } from '../types';
import { listHistory } from './historyApi';
import { ActivityList } from './ActivityList';

/** Fetch only server-filtered history and suppress late responses after selection or authority changes. */
export default function HistoryPage({ accountId: fixedAccount }: { accountId?: string }) {
  const [params, setParams] = useSearchParams();
  const query = params.get('query') ?? '';
  const type = params.get('type') ?? '';
  const accountId = fixedAccount ?? params.get('accountId') ?? '';
  const rawPage = params.get('page') ?? '0';
  const rawSize = params.get('size') ?? '20';
  const page = Number(rawPage);
  const size = Number(rawSize);
  const valid = /^\d+$/.test(rawPage) && /^\d+$/.test(rawSize) && page <= 1000000 && size >= 1 && size <= 100 &&
    query.length <= 100 && accountId.length <= 40 && ['', 'DEPOSIT', 'WITHDRAW', 'TRANSFER'].includes(type);
  const [search, setSearch] = useState(query);
  const [account, setAccount] = useState(accountId);
  const [result, setResult] = useState<HistoryResult | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { setSearch(query); setAccount(accountId); }, [query, accountId]);
  useEffect(() => {
    let active = true;
    const token = getToken();
    setResult(null); setError(''); setLoading(true);
    if (!valid) { setError('Choose valid history filters, page 0–1000000 and size 1–100.'); setLoading(false); return; }
    listHistory(accountId, query, type, page, size).then(value => {
      if (active && getToken() === token) setResult(value);
    }).catch(failure => {
      if (active && getToken() === token) setError(failure instanceof Error ? failure.message : 'Unable to load history.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accountId, query, type, page, size, valid, attempt]);
  /** Reset pagination for filter changes while preserving other navigable selections. */
  function change(values: Record<string, string>) {
    const next = new URLSearchParams(params);
    next.delete('page');
    Object.entries(values).forEach(([key, value]) => { if (value) next.set(key, value); else next.delete(key); });
    setParams(next);
  }
  return (
    <section className="history" aria-label={fixedAccount ? 'Account history' : 'Transaction history'}>
      {fixedAccount ? <h2>Account history</h2> : <h1>Transaction history</h1>}
      <p className="help">Successful movements only. Transfers appear once and belong to both accounts.</p>
      <form
        className="history-filters"
        onSubmit={event => {
          event.preventDefault();
          change({ query: search.trim(), ...(!fixedAccount ? { accountId: account.trim() } : {}) });
        }}
      >
        <div className="field">
          <label htmlFor="history-query">Search history</label>
          <input
            id="history-query"
            type="search"
            maxLength={100}
            placeholder="Reference or account name"
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
        </div>
        {!fixedAccount && (
          <div className="field">
            <label htmlFor="history-account">Account ID</label>
            <input id="history-account" maxLength={40} value={account} onChange={event => setAccount(event.target.value)} />
          </div>
        )}
        <div className="field">
          <label htmlFor="history-type">Transaction type</label>
          <select id="history-type" value={type} onChange={event => change({ type: event.target.value })}>
            <option value="">All types</option>
            <option value="DEPOSIT">Deposit</option>
            <option value="WITHDRAW">Withdrawal</option>
            <option value="TRANSFER">Transfer</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="history-size">Rows per page</label>
          <input id="history-size" type="number" min={1} max={100} value={rawSize} onChange={event => change({ size: event.target.value })} />
        </div>
        <button className="button" type="submit">Search history</button>
        <button
          className="button button-quiet"
          type="button"
          onClick={() => {
            setSearch('');
            setAccount(fixedAccount ?? '');
            setParams({});
          }}
        >
          Clear history filters
        </button>
      </form>
      <div aria-busy={loading}>
        {loading && <p role="status">Loading history…</p>}
        {error && (
          <div className="account-feedback">
            <p role="alert" className="error">{error}</p>
            {valid && <button className="button button-quiet" onClick={() => setAttempt(value => value + 1)}>Retry history</button>}
          </div>
        )}
        {result && (
          <>
            <p role="status">{result.total} matching {result.total === 1 ? 'transaction' : 'transactions'} · Page {page + 1}</p>
            {!result.items.length && (
              <div className="account-feedback">
                <h3>{query || type || accountId || page ? 'No matching transactions' : 'No transactions yet'}</h3>
                <p className="help">
                  {page ? 'Return to an earlier page or clear the filters.' : 'Try another filter or make your first successful money movement.'}
                </p>
                <Link to={`/transactions/new${accountId ? `?accountId=${encodeURIComponent(accountId)}` : ''}`}>Move money</Link>
              </div>
            )}
            {!!result.items.length && <ActivityList items={result.items} />}
            <nav className="history-pagination" aria-label="History pagination">
              <button className="button button-quiet" disabled={page === 0} onClick={() => change({ page: String(page - 1) })}>Previous page</button>
              <button
                className="button button-quiet"
                disabled={(page + 1) * size >= result.total || page >= 1000000}
                onClick={() => change({ page: String(page + 1) })}
              >
                Next page
              </button>
            </nav>
          </>
        )}
      </div>
    </section>
  );
}
