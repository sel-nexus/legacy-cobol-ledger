/** Exercise registration through the real browser, API and PostgreSQL-backed service. */
import { test, expect } from '@playwright/test';

test('home to registration displays the backend-created identity', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  const email = `browser-${crypto.randomUUID()}@example.com`;
  await page.goto('/');
  await page.getByRole('link', { name: 'Create your profile' }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await page.getByLabel('Name', { exact: true }).fill('Browser Customer');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('Browser password 123!');
  let responseObserved = false;
  const responsePromise = page.waitForResponse(response =>
    response.url().endsWith('/api/v1/auth/register') && response.request().method() === 'POST').then(response => { responseObserved = true; return response; });
  await page.getByRole('button', { name: 'Create profile', exact: true }).click();
  // Observe the actual BCrypt-backed request in flight, never a fulfilled/mock response.
  await expect(page.getByRole('status')).toHaveText('Saving your registration…');
  await expect(page.getByRole('button', { name: 'Creating profile…', exact: true })).toBeDisabled();
  await expect(page.locator('form')).toHaveAttribute('aria-busy', 'true');
  await expect(page.getByLabel('Email', { exact: true })).toBeDisabled();
  expect(responseObserved, 'Pending UI must be observed before the live registration response').toBe(false);
  const response = await responsePromise;
  expect(response.status()).toBe(201);
  const created = await response.json();
  expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(created.email).toBe(email);
  expect(created).not.toHaveProperty('passwordHash');
  await expect(page.getByRole('status')).toContainText(created.name);
  await expect(page.getByRole('status')).toContainText(created.email);
  await expect(page.getByRole('status')).toContainText('Registration does not sign you in');
  expect(errors).toEqual([]);
});
