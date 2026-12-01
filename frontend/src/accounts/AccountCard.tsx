/** Render owned balances and provenance in quiet account cards with detail navigation. */
import type { Account } from '../types';
import { Link } from 'react-router-dom';
const statuses = { ACTIVE: 'account-active', FROZEN: 'account-frozen' };

/** Differentiate frozen and zero-balance accounts without implying unavailable actions. */
export function AccountCard({ account }: { account: Account }) {
  return (
    <article className={`account-card ${statuses[account.status]} ${account.balance === '0.00' ? 'account-empty' : ''}`}
      aria-labelledby={`account-${account.id}`}>
      <div className="account-topline">
        <p className="help">Account · ****{account.id.slice(-4)}</p>
        <span className="account-status" role="status">{account.status === 'ACTIVE' ? 'Active' : 'Frozen'}</span>
      </div>
      <h3 id={`account-${account.id}`}>
        <Link to={`/accounts/${encodeURIComponent(account.id)}`}>{account.name}</Link>
      </h3>
      <p className="account-balance">{account.balance}</p>
      <p className="help">Legacy customer {account.customerId} · {account.customerName}</p>
      {account.status === 'FROZEN' && <p className="help">Frozen account · balance retained</p>}
      {account.balance === '0.00' && <p className="help">No funds held</p>}
      <Link to={`/transactions/new?accountId=${encodeURIComponent(account.id)}`}>Move money · {account.name}</Link>
    </article>
  );
}
