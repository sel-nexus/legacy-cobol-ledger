/** Validate posting outcomes before confirming financial changes. */
import { apiRequest, ApiError } from '../api';
import type { Movement, MovementRequest } from '../types';

/** Parse legacy money as cents without rounding; reject syntax, zero and values above the cap. */
export function moneyCents(value: string): bigint | null {
  if (!/^[0-9]{1,10}(\.[0-9]{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return cents > 0n && cents <= 999999999999n ? cents : null;
}

/** Submit once; a malformed success remains uncertain and retryable with the original key. */
export async function postMovement(request: MovementRequest): Promise<Movement> {
  const body = await apiRequest('/transactions', { method: 'POST', body: JSON.stringify(request) }) as Partial<Movement> | null;
  const transfer = request.type === 'TRANSFER';
  const validBalance = (value: unknown): value is string => typeof value === 'string' && /^[0-9]{1,10}\.[0-9]{2}$/.test(value);
  if (!body || typeof body.id !== 'string' || !body.id || body.accountId !== request.accountId ||
    body.type !== request.type || body.reference !== request.reference || body.status !== 'SUCCESS' ||
    typeof body.amount !== 'string' || !/^[0-9]{1,10}\.[0-9]{2}$/.test(body.amount) ||
    BigInt(body.amount.replace('.', '')) !== moneyCents(request.amount) ||
    typeof body.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.date) ||
    typeof body.createdAt !== 'string' || !Number.isFinite(Date.parse(body.createdAt)) ||
    !body.balances || typeof body.balances[request.accountId] !== 'string' ||
    !validBalance(body.balances[request.accountId]) ||
    (transfer ? !request.destinationId || request.destinationId === request.accountId || body.destinationId !== request.destinationId ||
      !validBalance(body.balances[request.destinationId]) : body.destinationId != null)) {
    throw new ApiError('Posting outcome could not be confirmed. Retry unchanged details to retrieve the original result.', 200);
  }
  const balances = { [request.accountId]: body.balances[request.accountId] };
  if (transfer) balances[request.destinationId!] = body.balances[request.destinationId!];
  return { ...(transfer ? { destinationId: request.destinationId } : {}), id: body.id, accountId: body.accountId, type: body.type, amount: body.amount,
    reference: body.reference, status: body.status, date: body.date, createdAt: body.createdAt,
    balances };
}
