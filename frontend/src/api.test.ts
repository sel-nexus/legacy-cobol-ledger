/** Verify typed registration transport and safe error propagation at the network boundary. */
import { describe, expect, it, vi } from 'vitest';
import { register } from './api';

const request = { name: 'Ada', email: 'ada@example.com', password: 'correct password 123' };

describe('registration API client', () => {
  it('sends the shared contract and strips unsafe response fields', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      id: 'id', name: 'Ada', email: request.email, passwordHash: 'must-not-leak',
    }), { status: 201 }));
    expect(await register(request)).toEqual({ id: 'id', name: 'Ada', email: request.email });
    expect(fetch).toHaveBeenCalledWith('/api/v1/auth/register', expect.objectContaining({
      method: 'POST', body: JSON.stringify(request),
    }));
  });

  it('preserves server field errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      message: 'Invalid email', errors: { email: 'Enter a valid email address' },
    }), { status: 400 }));
    await expect(register(request)).rejects.toMatchObject({ status: 400, errors: { email: 'Enter a valid email address' } });
  });

  it('rejects unreadable JSON instead of reporting success', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('gateway error', { status: 502 }));
    await expect(register(request)).rejects.toThrow('unreadable response');
  });

  it('rejects a success response missing the persisted identity', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 201 }));
    await expect(register(request)).rejects.toThrow('incomplete registration details');
  });
});
