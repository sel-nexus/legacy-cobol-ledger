/** Exercise expiration timer cleanup through the real session provider and consumer. */
import { act, cleanup, configure, getConfig, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_KEY } from '../api';
import type { LoginResponse } from '../types';
import { SessionProvider, useSession } from './useSession';

const defaultAsyncWrapper = getConfig().asyncWrapper;

/** Expose public session actions and rendered identity without accessing internal state. */
function SessionConsumer({ sessions }: { sessions: LoginResponse[] }) {
  const session = useSession();
  return (
    <div>
      <p role="status">{session.user ? `Signed in as ${session.user.email}.` : 'Signed out.'}</p>
      {sessions.map((response, index) => (
        <button key={response.token} onClick={() => session.accept(response)}>
          Accept session {index + 1}
        </button>
      ))}
    </div>
  );
}

beforeEach(() => {
  sessionStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T12:00:00.000Z'));
  // Drain user-event's async work without Testing Library's real-clock wait.
  configure({ asyncWrapper: async callback => {
    const result = await callback();
    await vi.advanceTimersByTimeAsync(0);
    return result;
  } });
});

afterEach(() => {
  cleanup();
  configure({ asyncWrapper: defaultAsyncWrapper });
  vi.useRealTimers();
  sessionStorage.clear();
});

describe('SessionProvider expiration cleanup', () => {
  it('cancels an obsolete deadline so a replacement session lasts until its own expiry', async () => {
    const first: LoginResponse = {
      token: 'first-server-token',
      user: { id: 'first-user', name: 'Asha', email: 'asha@example.com' },
      expiresAt: new Date(Date.now() + 1_000).toISOString(),
    };
    const replacement: LoginResponse = {
      token: 'replacement-server-token',
      user: { id: 'replacement-user', name: 'Noor', email: 'noor@example.com' },
      expiresAt: new Date(Date.now() + 2_000).toISOString(),
    };
    render(
      <SessionProvider>
        <SessionConsumer sessions={[first, replacement]} />
      </SessionProvider>,
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    expect(screen.getByRole('status')).toHaveTextContent('Signed out.');
    await user.click(screen.getByRole('button', { name: 'Accept session 1' }));
    expect(screen.getByRole('status')).toHaveTextContent('Signed in as asha@example.com.');
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(first.token);

    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    await user.click(screen.getByRole('button', { name: 'Accept session 2' }));
    expect(screen.getByRole('status')).toHaveTextContent('Signed in as noor@example.com.');
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(replacement.token);
    expect(screen.getByRole('status')).toHaveTextContent('Signed in as noor@example.com.');

    await act(async () => { await vi.advanceTimersByTimeAsync(999); });
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(replacement.token);
    expect(screen.getByRole('status')).toHaveTextContent('Signed in as noor@example.com.');
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Signed out.');
  });

  it('cancels the expiration timer on unmount without deleting the saved token later', async () => {
    const session: LoginResponse = {
      token: 'unmounted-server-token',
      user: { id: 'identity', name: 'Asha', email: 'asha@example.com' },
      expiresAt: new Date(Date.now() + 1_000).toISOString(),
    };
    const view = render(
      <SessionProvider>
        <SessionConsumer sessions={[session]} />
      </SessionProvider>,
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(screen.getByRole('button', { name: 'Accept session 1' }));
    expect(screen.getByRole('status')).toHaveTextContent('Signed in as asha@example.com.');
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(session.token);
    expect(vi.getTimerCount()).toBe(1);

    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(sessionStorage.getItem(SESSION_KEY)).toBe(session.token);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
