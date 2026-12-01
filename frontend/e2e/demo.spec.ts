/** Demo hints must lead to real seeded state; balances are read dynamically after earlier suite mutations. */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

test('hinted demo login, frozen rejection and independent empty account', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => {
    if (message.type() !== 'error') return;
    // Suppress only Chromium's resource diagnostic on this explicitly rejected endpoint.
    const expected = new URL(message.location().url || '/', page.url() || 'http://localhost').pathname === '/api/v1/transactions'
      && /^Failed to load resource: the server responded with a status of 422(?: \(.*\))?$/.test(message.text());
    if (!expected) errors.push(message.text());
  });
  page.on('pageerror', error => errors.push(error.message));
  const email = process.env.DEMO_EMAIL ?? 'demo@ledger.example';
  const password = process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026';
  await page.goto('/login');
  const hints = page.getByRole('complementary');
  await expect(hints.getByRole('heading', { name: 'Try the demonstration' })).toBeVisible();
  await expect(hints.getByText(email, { exact: true })).toBeVisible();
  await expect(hints.getByText(password, { exact: true })).toBeVisible();
  await expect(hints).toContainText('deposit 250.00 and withdraw 100.00');
  await expect(hints).toContainText('Transfer 50.00 to your own A1005');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  const accountRead = page.waitForResponse(response => response.url().endsWith('/api/v1/accounts') && response.request().method() === 'GET');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const accounts = await accountRead;
  expect(accounts.status()).toBe(200);
  const seeded = (await accounts.json()).items as { id: string; balance: string; status: string }[];
  expect(seeded.map(account => [account.id, account.status])).toEqual([
    ['A1001', 'ACTIVE'], ['A1002', 'ACTIVE'], ['A1003', 'ACTIVE'], ['A1004', 'FROZEN'], ['A1005', 'ACTIVE'],
  ]);
  for (const account of seeded) {
    await expect(page.locator(`article[aria-labelledby="account-${account.id}"]`).locator('.account-balance')).toHaveText(account.balance);
  }
  await expect(page.getByRole('article')).toHaveCount(5);
  const frozen = page.locator('article').filter({ has: page.locator('#account-A1004') });
  await expect(frozen.getByRole('status')).toHaveText('Frozen');
  await expect(frozen.locator('.account-balance')).toHaveText('5000.00');
  await frozen.getByRole('link', { name: 'Move money · Dina Patel account' }).click();
  await expect(page.getByLabel('Account', { exact: true })).toHaveValue('A1004');
  await page.getByLabel('Amount', { exact: true }).fill('1.00');
  await page.getByLabel('Reference', { exact: true }).fill(`D${randomUUID().replaceAll('-', '').slice(0, 23)}`);
  const rejectionRead = page.waitForResponse(response => response.url().endsWith('/api/v1/transactions') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Confirm posting' }).click();
  const rejection = await rejectionRead;
  expect(rejection.status()).toBe(422);
  expect((await rejection.json()).message).toMatch(/frozen/i);
  await expect(page.getByRole('alert')).toContainText('frozen');
  await expect(page.getByRole('heading', { name: 'Posting confirmed' })).toHaveCount(0);
  const reread = page.waitForResponse(response => response.url().endsWith('/api/v1/accounts') && response.request().method() === 'GET');
  await page.getByRole('link', { name: 'Return to accounts', exact: true }).click();
  expect((await (await reread).json()).items).toEqual(seeded);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('Email', { exact: true }).fill('other@ledger.example');
  await page.getByLabel('Password', { exact: true }).fill(password);
  const independentRead = page.waitForResponse(response => response.url().endsWith('/api/v1/accounts') && response.request().method() === 'GET');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const independent = await independentRead;
  expect(independent.status()).toBe(200);
  expect((await independent.json()).items).toMatchObject([{ id: 'DEMO-OTHER', balance: '0.00', status: 'ACTIVE' }]);
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByText('No funds held', { exact: true })).toBeVisible();
  await expect(page.locator('#account-A1001')).toHaveCount(0);
  const historyRead = page.waitForResponse(response => response.url().includes('/api/v1/transactions?') && response.request().method() === 'GET');
  await page.getByRole('link', { name: 'History', exact: true }).click();
  const history = await historyRead;
  expect(history.status()).toBe(200);
  expect(await history.json()).toMatchObject({ items: [], total: 0 });
  await expect(page.getByRole('heading', { name: 'No transactions yet' })).toBeVisible();
  expect(errors).toEqual([]);
});
