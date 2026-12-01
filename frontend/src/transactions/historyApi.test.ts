/** Exercise history validation through the real network boundary. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { listHistory } from './historyApi';
import { clearSession, getToken, setToken } from '../identity/session';
const item = { id: 'journal-id', accountId: 'A1001', destinationId: null, date: '2026-01-01', type: 'DEPOSIT', amount: '0.01', reference: 'REF_1', status: 'SUCCESS' };
const body = { items: [item], total: 1, page: 0, size: 20 };
beforeEach(() => setToken('A'.repeat(43)));
afterEach(() => clearSession());
it('encodes literal intersection filters, sends authority and projects only safe facts', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ...body, items: [{ ...item, ownerId: 'secret', payload_hash: 'hidden' }] })));
  expect(await listHistory('A1001', '100% & _', 'DEPOSIT')).toEqual(body);
  expect(fetch.mock.calls[0][0]).toBe('/api/v1/transactions?accountId=A1001&query=100%25+%26+_&type=DEPOSIT&page=0&size=20');
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get('Authorization')).toBe(`Bearer ${'A'.repeat(43)}`);
});
it.each([null, {}, { ...body, total: -1 }, { ...body, page: 1 }, { ...body, size: 101 }, { ...body, items: null },
  { ...body, items: [item, item], total: 2 }, ...[
    { amount: 1 }, { amount: '0.00' }, { amount: '1e2' }, { amount: '-1.00' }, { type: 'OTHER' }, { status: 'FAILED' },
    { reference: 'bad ref' }, { date: '2026-02-30' }, { date: 'invalid' }, { accountId: '' }, { destinationId: 'A1002' },
    { type: 'TRANSFER', destinationId: null }, { type: 'TRANSFER', destinationId: 'A1001' },
  ].map(patch => ({ ...body, items: [{ ...item, ...patch }] }))])('rejects malformed history %j', async value => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(value)));
  await expect(listHistory()).rejects.toThrow('incomplete history details');
});
it('accepts one transfer in its destination view and rejects wrong account or type responses', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ...body, items: [{ ...item, type: 'TRANSFER', destinationId: 'A1002' }] })));
  expect((await listHistory('A1002')).items[0].destinationId).toBe('A1002');
  await expect(listHistory('foreign')).rejects.toThrow('incomplete history');
  await expect(listHistory('', '', 'DEPOSIT')).rejects.toThrow('incomplete history');
});
it('accepts an empty out-of-range window with its original count', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ items: [], total: 3, page: 2, size: 20 })));
  expect((await listHistory('', '', '', 2)).total).toBe(3);
});
it('reports transport failures and clears expired protected authority', async () => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(new Response(JSON.stringify({ message: 'Sign in' }), { status: 401 }));
  await expect(listHistory()).rejects.toThrow('Unable to connect');
  await expect(listHistory()).rejects.toThrow('Sign in');
  expect(getToken()).toBeNull();
});
