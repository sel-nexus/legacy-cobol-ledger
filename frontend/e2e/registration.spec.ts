/** Verify real registration, persistent duplicates and validation through visible navigation. */
import { test, expect } from '@playwright/test';

test('registers an identity and rejects a normalized duplicate after navigation', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    // Exclude only the resource diagnostic for the duplicate endpoint asserted below.
    const expectedConflict = [ 'Failed to load resource: the server responded with a status of 409 (Conflict)', 'Failed to load resource: the server responded with a status of 409 ()' ].includes(message.text())
      && message.location().url.endsWith('/api/v1/auth/register');
    if (message.type() === 'error' && !expectedConflict) errors.push(message.text());
  });
  const email = `signup-${crypto.randomUUID()}@example.com`;
  await page.goto('/');
  await page.getByRole('link', { name: 'Create your profile' }).click();
  await page.getByLabel('Full name').fill('Registration journey');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('safe-password-123');
  let releaseRegistration!: () => void;
  let registrationIntercepted!: () => void;
  const registrationGate = new Promise<void>(resolve => { releaseRegistration = resolve; });
  const registrationPending = new Promise<void>(resolve => { registrationIntercepted = resolve; });
  await page.route('**/api/v1/auth/register', async route => {
    registrationIntercepted();
    await registrationGate;
    await route.continue();
  }, { times: 1 });
  const created = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/register') && response.status() === 201);
  await page.getByRole('button', { name: 'Create profile', exact: true }).click();
  await registrationPending;
  try {
    await expect(page.locator('form')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('button', { name: 'Creating profile…', exact: true })).toBeDisabled();
    for (const label of ['Full name', 'Email', 'Password']) {
      await expect(page.getByLabel(label, { exact: true })).toBeDisabled();
    }
    await expect(page.getByRole('status')).toHaveText('Saving your profile securely…');
  } finally { releaseRegistration(); }
  const response = await created;
  const identity = await response.json();
  expect(identity.id).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByRole('status')).toContainText(`Profile created for ${identity.name} (${identity.email}).`);
  await expect(page.locator('form')).toHaveAttribute('aria-busy', 'false');
  await page.getByRole('link', { name: 'Back to Ledger' }).click();
  await page.getByRole('link', { name: 'Create your profile' }).click();
  await page.getByLabel('Full name').fill('Second identity');
  await page.getByLabel('Email', { exact: true }).fill(email.toUpperCase());
  await page.getByLabel('Password', { exact: true }).fill('other-password-123');
  const conflict = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/register') && response.status() === 409);
  await page.getByRole('button', { name: 'Create profile', exact: true }).click();
  expect((await (await conflict).json()).code).toBe('EMAIL_EXISTS');
  await expect(page.getByLabel('Email', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('This email is already registered.').first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('registration-duplicate.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('blocks invalid registration and associates corrections with fields', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto('/signup');
  await page.getByRole('button', { name: 'Create profile', exact: true }).click();
  await expect(page.getByLabel('Full name')).toHaveAttribute('aria-describedby', 'name-error');
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Use 12–72 characters.', { exact: true })).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill('not-an-email');
  await page.getByRole('button', { name: 'Create profile', exact: true }).click();
  await expect(page.getByText('Enter a valid email address of at most 254 characters.')).toBeVisible();
  expect(errors).toEqual([]);
});
