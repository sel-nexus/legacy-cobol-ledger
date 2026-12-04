/** Verify readiness states through the rendered public page with a mocked network boundary. */
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StatusPage } from './StatusPage';

afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('public readiness', () => {
  it('renders the healthy API status and requests no financial data', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"status":"UP"}', { status: 200 }));
    render(<StatusPage />);
    expect(await screen.findByRole('heading', { name: 'Service is available' })).toBeVisible();
    expect(screen.getByText('UP')).toBeVisible();
    expect(fetch).toHaveBeenCalledWith('/api/health', expect.objectContaining({ headers: { Accept: 'application/json' } }));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link', { name: /account/i })).not.toBeInTheDocument();
  });

  it('keeps loading visible until the asynchronous request resolves', async () => {
    let resolve!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(done => { resolve = done; }));
    render(<StatusPage />);
    expect(screen.getByRole('status')).toHaveTextContent('Checking service…');
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    expect(screen.queryByText('UP')).not.toBeInTheDocument();
    await act(async () => { resolve(new Response('{"status":"UP"}')); });
    expect(await screen.findByText('UP')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
  });

  it('reports a failed HTTP request and recovers after a user retries', async () => {
    const user = userEvent.setup();
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
      .mockResolvedValueOnce(new Response('{"status":"UP"}'));
    render(<StatusPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('HTTP 503');
    expect(screen.getByText('Not confirmed')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Check again' }));
    expect(await screen.findByText('UP')).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports network errors without showing a healthy result', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Unable to reach the service.'));
    render(<StatusPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to reach the service.');
    expect(screen.queryByText('UP')).not.toBeInTheDocument();
  });

  it.each(['{"status":"DOWN"}', '{}', 'null', 'not json'])('rejects unhealthy or malformed payload %s', async payload => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(payload));
    render(<StatusPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Service check failed');
    expect(screen.getByText('Not confirmed')).toBeVisible();
  });

  it('fetches from the configured same-origin API path', async () => {
    vi.stubEnv('VITE_API_BASE_URL', '/gateway/');
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"status":"UP"}'));
    render(<StatusPage />);
    expect(await screen.findByText('UP')).toBeVisible();
    expect(fetch).toHaveBeenCalledWith('/gateway/api/health', expect.any(Object));
  });

  it('rejects a cross-origin API configuration without sending a request', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://other.example');
    const fetch = vi.spyOn(globalThis, 'fetch');
    render(<StatusPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('same-origin path');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('times out a stalled health request with a useful retry message', async () => {
    vi.useFakeTimers();
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
    }));
    render(<StatusPage />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(screen.getByRole('alert')).toHaveTextContent('timed out');
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
  });
});
