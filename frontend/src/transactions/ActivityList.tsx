/** Render exact journal facts in a keyboard-scrollable shared ledger table. */
import { Link } from 'react-router-dom';
import type { HistoryRecord } from '../types';
const types = { DEPOSIT: { label: 'Deposit', className: 'type-deposit' }, WITHDRAW: { label: 'Withdrawal', className: 'type-withdraw' }, TRANSFER: { label: 'Transfer', className: 'type-transfer' } };

/** Keep dates, types, amounts and both transfer accounts readable without duplicating movements. */
export function ActivityList({ items, label = 'Transaction activity' }: { items: HistoryRecord[]; label?: string }) {
  if (!items.length) return <p className="help">No activity yet. Successful money movements will appear here.</p>;
  return (
    <div className="activity-overflow" role="region" aria-label={`${label} table`} tabIndex={0}>
      <table className="activity-table">
        <caption>{label} · newest first</caption>
        <thead>
          <tr>
            {['Date', 'Type', 'Amount', 'Reference', 'Status', 'Accounts'].map(title => (
              <th key={title} scope="col">{title}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map(item => (
            <tr key={item.id}>
              <td>
                <time dateTime={item.date}>{item.date}</time>
              </td>
              <td>
                <span className={`transaction-type ${types[item.type].className}`}>{types[item.type].label}</span>
              </td>
              <td className="activity-amount">{item.amount}</td>
              <td>{item.reference}</td>
              <td>
                <span className="account-status">Success</span>
              </td>
              <td>
                <Link
                  to={`/accounts/${encodeURIComponent(item.accountId)}`}
                  aria-label={`View account ending ${item.accountId.slice(-4)}`}
                >
                  ****{item.accountId.slice(-4)}
                </Link>
                {item.destinationId && (
                  <>
                    <span aria-label="to"> → </span>
                    <Link
                      to={`/accounts/${encodeURIComponent(item.destinationId)}`}
                      aria-label={`View destination ending ${item.destinationId.slice(-4)}`}
                    >
                      ****{item.destinationId.slice(-4)}
                    </Link>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
