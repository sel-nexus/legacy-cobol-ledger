/** Test registration feedback through the real typed client with network-boundary responses. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import SignupPage from './SignupPage';
import App from '../App';

/** Render the form within its navigation context. */
function setup() {
  render(
    <MemoryRouter>
      <SignupPage />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

/** Fill valid details using the accessible field labels. */
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Name', { exact: true }), 'Ada Customer');
  await user.type(screen.getByLabelText('Email', { exact: true }), 'ada@example.com');
  await user.type(screen.getByLabelText('Password', { exact: true }), 'correct password 123');
}

describe('SignupPage', () => {
  it('shows the backend-confirmed customer and sign-in guidance', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      id: 'customer-id', name: 'Ada Customer', email: 'ada@example.com',
    }), { status: 201 }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(await screen.findByText('Registration complete')).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('ada@example.com');
    expect(screen.getByRole('status')).toHaveTextContent('Registration does not sign you in');
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('associates required errors with fields and blocks invalid submissions', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(screen.getByText('Name is required')).toBeVisible();
    expect(screen.getByLabelText('Email', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Email', { exact: true })).toHaveAttribute('aria-describedby', 'email-error');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects an invalid email and short password before network activity', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const user = setup();
    await user.type(screen.getByLabelText('Name', { exact: true }), 'Ada');
    await user.type(screen.getByLabelText('Email', { exact: true }), 'bad-email');
    await user.type(screen.getByLabelText('Password', { exact: true }), 'short');
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(screen.getByText('Enter a valid email address')).toBeVisible();
    expect(screen.getByText('Password must be 12–128 characters')).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps a pending submission disabled and prevents duplicate requests', async () => {
    let resolve!: (response: Response) => void;
    const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(done => { resolve = done; }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(screen.getByRole('button', { name: 'Creating profile…' })).toBeDisabled();
    expect(screen.getByLabelText('Email', { exact: true })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Creating profile…' }));
    expect(fetch).toHaveBeenCalledTimes(1);
    resolve(new Response(JSON.stringify({ id: 'id', name: 'Ada', email: 'ada@example.com' }), { status: 201 }));
    expect(await screen.findByText('Registration complete')).toBeVisible();
  });

  it('renders duplicate-email feedback and enables correction', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      message: 'This email is already registered', errors: { email: 'Choose another email' },
    }), { status: 409 }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(await screen.findByText('This email is already registered')).toBeVisible();
    expect(screen.getByText('Choose another email')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create profile' })).toBeEnabled();
    expect(screen.getByLabelText('Email', { exact: true })).toHaveValue('ada@example.com');
  });

  it('shows a retryable network failure and never claims success', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline'));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(await screen.findByText('Unable to connect. Please try again.')).toBeVisible();
    expect(screen.queryByText('Registration complete')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create profile' })).toBeEnabled();
  });

  it('routes from the real home link to signup with one router', async () => {
    window.history.replaceState({}, '', '/');
    render(<App />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('link', { name: 'Create your profile' }));
    expect(await screen.findByRole('heading', { name: 'Create your profile' })).toBeVisible();
    expect(window.location.pathname).toBe('/signup');
  });
});
