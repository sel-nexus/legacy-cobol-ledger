/** Validate safe history projections before rendering exact journal facts. */
import { apiRequest, ApiError } from '../api';
import type { HistoryPage, HistoryRecord } from '../types';
import { moneyCents } from './api';

/** Retrieve a bounded journal window with literal URL-encoded filters and discard unknown fields. */
export async function listHistory(accountId = '', query = '', type = '', page = 0, size = 20): Promise<HistoryPage> {
  const params = new URLSearchParams();
  if (accountId) params.set('accountId', accountId);
  if (query) params.set('query', query);
  if (type) params.set('type', type);
  params.set('page', String(page));
  params.set('size', String(size));
  const body = await apiRequest(`/transactions?${params}`) as Partial<HistoryPage> | null;
  const invalid = () => new ApiError('The service returned incomplete history details.', 200);
  if (!body || !Array.isArray(body.items) || !Number.isSafeInteger(body.total) || body.total! < 0 ||
    body.page !== page || body.size !== size || size < 1 || size > 100 || page < 0 || page > 1000000 ||
    body.items.length > size || body.items.length !== Math.min(size, Math.max(0, body.total! - page * size))) throw invalid();
  const ids = new Set<string>();
  const items = body.items.map((item: HistoryRecord) => {
    if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id) ||
      typeof item.accountId !== 'string' || !item.accountId ||
      !['DEPOSIT', 'WITHDRAW', 'TRANSFER'].includes(item.type) || item.status !== 'SUCCESS' ||
      typeof item.amount !== 'string' || !/^[0-9]{1,10}\.[0-9]{2}$/.test(item.amount) || moneyCents(item.amount) === null ||
      typeof item.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) ||
      !Number.isFinite(Date.parse(item.date)) || new Date(item.date).toISOString().slice(0, 10) !== item.date ||
      typeof item.reference !== 'string' || !/^[A-Za-z0-9_-]{1,24}$/.test(item.reference) ||
      (item.type === 'TRANSFER' ? typeof item.destinationId !== 'string' || !item.destinationId || item.destinationId === item.accountId : item.destinationId !== null) ||
      (accountId && item.accountId !== accountId && item.destinationId !== accountId) || (type && item.type !== type)) throw invalid();
    ids.add(item.id);
    return { id: item.id, date: item.date, type: item.type, amount: item.amount, reference: item.reference,
      status: item.status, accountId: item.accountId, destinationId: item.destinationId };
  });
  return { items, total: body.total!, page, size };
}
