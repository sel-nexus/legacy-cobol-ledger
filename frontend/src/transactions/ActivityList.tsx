/** Render completed activity with URL-backed filters and journal-order paging. */
import { useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { HistoryPage, TransactionLeg } from '../types';
import { listHistory } from './transactionsApi';

const labels: Record<TransactionLeg['type'], string> = {
  DEPOSIT: 'Deposit', WITHDRAW: 'Withdrawal', TRANSFER_IN: 'Incoming transfer', TRANSFER_OUT: 'Outgoing transfer',
};

/** Display exact safe integer cents using the established fictional currency. */
function units(cents: number): string {
  return `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} units`;
}

/** Show either a full account statement or a compact dashboard timeline.
 * Notes: A prefix keeps dashboard account filters independent of activity filters.
 */
export function ActivityList({ accountId = '', title = 'Account statement', prefix = '', timeline = false }: {
  accountId?: string; title?: string; prefix?: string; timeline?: boolean;
}) {
  const id = useId();
  const [params, setParams] = useSearchParams();
  const q = params.get(`${prefix}q`) ?? '';
  const type = params.get(`${prefix}type`) ?? '';
  const pageText = params.get(`${prefix}page`) ?? '0';
  const sizeText = params.get(`${prefix}size`) ?? '20';
  const page = /^\d+$/.test(pageText) && Number(pageText) <= 2147483647 ? Number(pageText) : 0;
  const size = /^\d+$/.test(sizeText) && Number(sizeText) >= 1 && Number(sizeText) <= 100 ? Number(sizeText) : 20;
  const [search, setSearch] = useState(q);
  const [data, setData] = useState<HistoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => { setSearch(q); }, [q]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    setData(null);
    listHistory(accountId, q, type, page, size).then(result => {
      if (active) setData(result);
    }).catch(failure => {
      if (active) setError(failure instanceof Error ? failure.message : 'Unable to load activity. Try again.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [accountId, q, type, page, size, revision]);

  /** Change only this activity view's URL state, resetting pagination on filter changes. */
  function update(key: string, value: string, reset = true) {
    const next = new URLSearchParams(params);
    if (value) next.set(`${prefix}${key}`, value); else next.delete(`${prefix}${key}`);
    if (reset) next.delete(`${prefix}page`);
    setParams(next);
  }
  /** Submit literal search without trimming meaningful search characters. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    update('q', search);
  }
  /** Clear statement filters without erasing unrelated dashboard state. */
  function clear() {
    const next = new URLSearchParams(params);
    for (const key of ['q', 'type', 'page']) next.delete(`${prefix}${key}`);
    setParams(next);
  }
  const filtered = Boolean(q || type);
  return (
    <section className="activity" aria-labelledby={`${id}-title`} aria-busy={loading}>
      <h2 id={`${id}-title`}>{title}</h2>
      <p className="hint">Most recent journal entry first. Dates are preserved as recorded.</p>
      <form className="account-filters" aria-label={`${title} filters`} onSubmit={submit}>
        <div>
          <label htmlFor={`${id}-search`}>Search activity</label>
          <input id={`${id}-search`} type="search" maxLength={100} value={search}
            placeholder="Reference or account ID" onChange={event => setSearch(event.target.value)} />
        </div>
        <div>
          <label htmlFor={`${id}-type`}>Transaction type</label>
          <select id={`${id}-type`} value={type} onChange={event => update('type', event.target.value)}>
            <option value="">All types</option>
            {Object.entries(labels).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <button className="button button-secondary" type="submit">Search activity</button>
        {filtered && <button className="button button-secondary" type="button" onClick={clear}>Clear activity filters</button>}
      </form>
      {loading && <p role="status" className="account-state muted">Loading activity…</p>}
      {error && (
        <div className="account-state">
          <p role="alert" className="error">{error}</p>
          <button className="button button-secondary" onClick={() => setRevision(value => value + 1)}>Retry activity</button>
        </div>
      )}
      {!loading && data && data.items.length === 0 && (
        <p role="status" className="account-state muted">
          {filtered
            ? 'No matching activity. Try a different search or clear the filters.'
            : page > 0
              ? 'No activity on this page. Return to the previous page.'
              : 'No history yet. Completed movements will appear here.'}
        </p>
      )}
      {data && data.items.length > 0 && (
        <ol className={timeline ? 'activity-rows activity-timeline' : 'activity-rows'} aria-label={`${title} entries`}>
          {data.items.map(leg => (
            <li key={leg.id}>
              <article aria-label={`Journal ${leg.id}`} className="activity-row">
                <div className="activity-row-heading">
                  <h3>{labels[leg.type]}</h3>
                  <time dateTime={leg.date}>{leg.date}</time>
                  <span role="status" className="status-badge status-active">{leg.status}</span>
                </div>
                <dl className="activity-fields">
                  <div>
                    <dt>Account</dt>
                    <dd>
                      <Link to={`/accounts/${encodeURIComponent(leg.accountId)}`}>{leg.accountId}</Link>
                    </dd>
                  </div>
                  <div>
                    <dt>Reference</dt>
                    <dd>{leg.reference}</dd>
                  </div>
                  <div>
                    <dt>Type</dt>
                    <dd>{leg.type}</dd>
                  </div>
                  <div>
                    <dt>Amount</dt>
                    <dd>{units(leg.amountCents)}</dd>
                  </div>
                  <div>
                    <dt>Balance after</dt>
                    <dd>{units(leg.balanceAfterCents)}</dd>
                  </div>
                  <div>
                    <dt>Journal ID</dt>
                    <dd>{leg.id}</dd>
                  </div>
                </dl>
              </article>
            </li>
          ))}
        </ol>
      )}
      {data && (
        <nav className="activity-paging" aria-label={`${title} pagination`}>
          <button className="button button-secondary" disabled={loading || page === 0}
            onClick={() => update('page', String(page - 1), false)}>Previous activity</button>
          <p role="status">{data.totalElements} entries · Page {page + 1} of {Math.max(1, data.totalPages)}</p>
          <button className="button button-secondary" disabled={loading || page + 1 >= data.totalPages}
            onClick={() => update('page', String(page + 1), false)}>Next activity</button>
          <div>
            <label htmlFor={`${id}-size`}>Entries per page</label>
            <select id={`${id}-size`} value={size} onChange={event => update('size', event.target.value)}>
              {[...new Set([1, 20, 50, 100, size])].sort((a, b) => a - b).map(value => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </div>
        </nav>
      )}
    </section>
  );
}
