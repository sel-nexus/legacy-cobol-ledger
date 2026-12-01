/** Verify real seeded account responses, filters, persistence and anonymous routing without mocks. */
import { expect, test } from '@playwright/test';

test('demo home to private accounts, URL filters, reload and anonymous boundary', async ({ page, browser }) => {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('link', { name: 'Sign in', exact: true }).first().click();
  await page.getByLabel('Email', { exact: true }).fill('demo@ledger.example');
  await page.getByLabel('Password', { exact: true }).fill('LedgerDemo!2026');
  const initial = page.waitForResponse(response => response.url().endsWith('/api/v1/accounts') && response.request().method() === 'GET');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const response = await initial;
  expect(response.status()).toBe(200);
  const body = await response.json();
  // Migration baselines belong to API tests; live browser balances may include earlier postings.
  expect(body.items.map((account: { id: string }) => account.id)).toEqual(['A1001', 'A1002', 'A1003', 'A1004', 'A1005']);
  const totalCents = body.items.reduce((sum: bigint, account: { balance: string }) => sum + BigInt(account.balance.replace('.', '')), 0n);
  const total = `${totalCents / 100n}.${String(totalCents % 100n).padStart(2, '0')}`;
  await expect(page.locator('.summary-number')).toHaveText(total);
  for (const account of body.items) {
    await expect(page.locator(`article[aria-labelledby="account-${account.id}"]`).locator('.account-balance')).toHaveText(account.balance);
  }
  await expect(page.getByRole('article')).toHaveCount(5);
  await expect(page.getByText('Legacy customer C1004 · Dina Patel')).toBeVisible();
  const frozen = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/accounts' && response.request().method() === 'GET' && url.searchParams.get('status') === 'FROZEN';
  });
  await page.getByLabel('Account status').selectOption('FROZEN');
  expect((await (await frozen).json()).items.map((account: { id: string }) => account.id)).toEqual(['A1004']);
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(page.getByText('5000.00', { exact: true })).toHaveCount(2);
  await page.getByLabel('Search accounts').fill('Dina');
  const searched = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/accounts' && response.request().method() === 'GET' &&
      url.searchParams.get('query') === 'Dina' && url.searchParams.get('status') === 'FROZEN';
  });
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  expect((await (await searched).json()).items[0].customerName).toBe('Dina Patel');
  await expect(page).toHaveURL(/status=FROZEN&query=Dina/);
  const reloaded = page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/v1/accounts' && response.request().method() === 'GET' &&
      url.searchParams.get('query') === 'Dina' && url.searchParams.get('status') === 'FROZEN';
  });
  await page.reload();
  expect((await (await reloaded).json()).items[0].balance).toBe('5000.00');
  await expect(page.getByLabel('Search accounts')).toHaveValue('Dina');
  await expect(page.getByLabel('Account status')).toHaveValue('FROZEN');
  await expect(page.getByRole('article')).toHaveCount(1);
  await page.getByRole('link', { name: 'Your profile', exact: true }).click();
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByText('demo@ledger.example', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole('link', { name: 'Accounts', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('article')).toHaveCount(0);
  const anonymous = await browser.newContext();
  const anonymousPage = await anonymous.newPage();
  anonymousPage.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  anonymousPage.on('pageerror', error => errors.push(error.message));
  await anonymousPage.goto(new URL('/dashboard', page.url()).href);
  await expect(anonymousPage).toHaveURL(/\/login$/);
  expect((await anonymous.request.get(new URL('/api/v1/accounts', page.url()).href)).status()).toBe(401);
  await anonymous.close();
  expect(errors).toEqual([]);
});
