/** Exercise signup and its real API client through the mocked transport boundary. */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import SignupPage from './SignupPage';

/** Render signup with the navigation context it uses in production. */
function setup() {
  render(<MemoryRouter><SignupPage /></MemoryRouter>);
  return userEvent.setup();
}
/** Fill the minimal valid registration form. */
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Full name'), 'Asha');
  await user.type(screen.getByLabelText('Email'), 'ASHA@example.com');
  await user.type(screen.getByLabelText('Password'), 'safe-password-123');
}

describe('SignupPage', () => {
  it('renders labels and blocks missing input with associated corrections', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const user = setup();
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(screen.getByLabelText('Full name')).toHaveAttribute('aria-describedby', 'name-error');
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getAllByRole('alert')).toHaveLength(3);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('shows API identity success and clears the password', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ id: 'identity', name: 'Asha', email: 'asha@example.com' }), { status: 201 }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Profile created for Asha (asha@example.com).');
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Profile created' })).toBeDisabled();
  });
  it('shows loading and prevents repeated submission while the transport is pending', async () => {
    let resolve!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(done => { resolve = done; }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(screen.getByRole('button', { name: 'Creating profile…' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Saving your profile securely…');
    resolve(new Response(JSON.stringify({ id: 'identity', name: 'Asha', email: 'asha@example.com' }), { status: 201 }));
    await screen.findByText('Profile created for Asha (asha@example.com).');
  });
  it('preserves input on conflict and associates the server email correction', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ code: 'EMAIL_EXISTS', message: 'This email is already registered.', fields: { email: 'Choose a different email.' } }), { status: 409 }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    await screen.findByText('This email is already registered.');
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-describedby', 'email-error');
    expect(screen.getByLabelText('Password')).toHaveValue('safe-password-123');
    expect(screen.getByRole('button', { name: 'Create profile' })).toBeEnabled();
    await user.clear(screen.getByLabelText('Email'));
    expect(screen.queryByText('Choose a different email.')).not.toBeInTheDocument();
  });
  it('offers retry after network failure', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('network'));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    await screen.findByText('Unable to reach Ledger. Check your connection and try again.');
    expect(screen.getByRole('button', { name: 'Create profile' })).toBeEnabled();
  });
  it('handles unreadable and unstructured server errors safely', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('not-json', { status: 502 }))
      .mockResolvedValueOnce(new Response('{}', { status: 500 }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    await screen.findByText('Ledger returned an unreadable response. Try again later.');
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    await screen.findByText('Unable to complete the request. Try again.');
  });
  it.each(['short', 'a'.repeat(73), 'é'.repeat(37)])('blocks invalid password length or byte count', async password => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const user = setup();
    await user.type(screen.getByLabelText('Full name'), 'Asha');
    await user.type(screen.getByLabelText('Email'), 'asha@example.com');
    await user.type(screen.getByLabelText('Password'), password);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('blocks invalid email and oversized names', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const user = setup();
    await user.type(screen.getByLabelText('Full name'), 'a'.repeat(41));
    await user.type(screen.getByLabelText('Email'), 'not-email');
    await user.type(screen.getByLabelText('Password'), 'safe-password-123');
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Full name')).toHaveAttribute('aria-invalid', 'true');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('renders server-provided names as text, never executable markup', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ id: 'identity', name: '<script>alert(1)</script>', email: 'asha@example.com' }), { status: 201 }));
    const user = setup();
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Create profile' }));
    await screen.findByText('Profile created for <script>alert(1)</script> (asha@example.com).');
    expect(document.querySelector('script')).toBeNull();
  });
});
