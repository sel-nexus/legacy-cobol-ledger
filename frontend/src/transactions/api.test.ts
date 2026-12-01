/** Verify exact money and validated financial transport outcomes. */
import { describe, expect, it, vi } from 'vitest';
import { moneyCents, postMovement } from './api';
const request = { accountId: 'A1001', type: 'DEPOSIT' as const, amount: '0.10', reference: 'test-ref', requestKey: 'intent' };
const result = { id: 'journal', accountId: 'A1001', type: 'DEPOSIT', amount: '0.10', reference: 'test-ref', status: 'SUCCESS', date: '2026-01-01', createdAt: '2026-01-01T00:00:00Z', balances: { A1001: '100.10' } };

describe('posting API', () => {
  it.each(['0', '-1', '+1', '.1', '1.', '1e2', '1.001', '10000000000', ' 1', '1 ', '', 'NaN'])('rejects invalid money %s', value => expect(moneyCents(value)).toBeNull());
  it('preserves exact cents and upper boundary', () => {
    expect(moneyCents('0.10')).toBe(10n);
    expect(moneyCents('0000000001.2')).toBe(120n);
    expect(moneyCents('9999999999.99')).toBe(999999999999n);
  });
  it.each([200, 201])('validates and projects a saved outcome for status %s', async status => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ ...result, secret: 'discard' }), { status }));
    expect(await postMovement(request)).toEqual(result);
    expect(fetch).toHaveBeenCalledWith('/api/v1/transactions', expect.objectContaining({ method: 'POST', body: JSON.stringify(request) }));
  });
  it.each([{ ...result, amount: '0.11' }, { ...result, accountId: 'foreign' }, { ...result, balances: {} }, { ...result, status: 'REJECTED' }, {}])('rejects inconsistent success %j', async body => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status: 201 }));
    await expect(postMovement(request)).rejects.toThrow('could not be confirmed');
  });
  it.each([400, 404, 409, 422])('preserves explicit rejection %s', async status => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ message: 'Rejected', errors: {} }), { status }));
    await expect(postMovement(request)).rejects.toMatchObject({ status, message: 'Rejected' });
  });
  it('does not silently retry a network failure', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    await expect(postMovement(request)).rejects.toMatchObject({ status: 0 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  const transfer = { ...request, type: 'TRANSFER' as const, destinationId: 'A1002' };
  const transferred = { ...result, type: 'TRANSFER', destinationId: 'A1002', balances: { A1001: '99.90', A1002: '0.10' } };
  it.each([201, 200])('preserves dual balances for a transfer success/replay %s', async status => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(transferred), { status }));
    expect(await postMovement(transfer)).toEqual(transferred);
  });
  it.each([
    { ...transferred, destinationId: 'foreign' }, { ...transferred, destinationId: null },
    { ...transferred, balances: { A1001: '99.90' } },
    { ...transferred, balances: { A1001: '99.90', A1002: 1 } },
    { ...transferred, balances: { A1001: '99.90', A1002: '-1.00' } },
  ])('leaves inconsistent transfer response uncertain %j', async body => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status: 201 }));
    await expect(postMovement(transfer)).rejects.toThrow('could not be confirmed');
  });
  it.each([400, 404, 409, 422])('preserves transfer rejection %s and never retries silently', async status => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ message: 'Transfer rejected', errors: {} }), { status }));
    await expect(postMovement(transfer)).rejects.toMatchObject({ status });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

});
