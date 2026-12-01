/** Verify live deposits, withdrawals and financial rejection without mocking the ledger. */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

test('demo postings update the dashboard while overdraft and frozen postings leave it unchanged', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => {
    if (message.type() !== 'error') return;
    // Suppress only Chromium's resource diagnostic on this explicitly rejected endpoint.
    const expected = new URL(message.location().url || '/', page.url() || 'http://localhost').pathname === '/api/v1/transactions'
      && /^Failed to load resource: the server responded with a status of 422(?: \(.*\))?$/.test(message.text());
    if (!expected) errors.push(message.text());
  });
  page.on('pageerror', error => errors.push(error.message));
  const ref = () => `P${randomUUID().replaceAll('-', '').slice(0, 23)}`;
  await page.goto('/');
  await page.getByRole('link', { name: 'Sign in', exact: true }).first().click();
  await page.getByLabel('Email', { exact: true }).fill(process.env.DEMO_EMAIL ?? 'demo@ledger.example');
  await page.getByLabel('Password', { exact: true }).fill(process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const baselineRead = page.waitForResponse(response => response.url().includes('/api/v1/accounts') && response.request().method() === 'GET');
  await page.getByRole('link', { name: 'Move money', exact: true }).click();
  const baseline = (await (await baselineRead).json()).items as { id: string; balance: string; status: string }[];
  const original = baseline.find(account => account.id === 'A1001')!;
  expect(original).toBeTruthy();
  const frozen = baseline.find(account => account.status === 'FROZEN')!;
  expect(frozen).toBeTruthy();
  const cents = (value: string) => BigInt(value.replace('.', ''));
  const decimal = (value: bigint) => `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`;
  const depositBalance = decimal(cents(original.balance) + 25000n);
  const finalBalance = decimal(cents(original.balance) + 15000n);

  /** Submit labeled intent and inspect the real posting response before checking the UI. */
  async function post(accountId: string, type: string, amount: string, expectedStatus: number) {
    const reference = ref();
    await page.getByLabel('Account', { exact: true }).selectOption(accountId);
    await page.getByLabel('Posting type').selectOption(type);
    await page.getByLabel('Amount', { exact: true }).fill(amount);
    await page.getByLabel('Reference', { exact: true }).fill(reference);
    const responseRead = page.waitForResponse(response => response.url().endsWith('/api/v1/transactions') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Confirm posting' }).click();
    const response = await responseRead;
    expect(response.status()).toBe(expectedStatus);
    expect(response.request().postDataJSON()).toMatchObject({ accountId, type, amount, reference });
    const body = await response.json();
    if (expectedStatus === 201) {
      expect(body).toMatchObject({ accountId, type, reference, status: 'SUCCESS' });
      await expect(page.getByText('Posting confirmed', { exact: true })).toBeVisible();
      await expect(page.getByText(reference, { exact: true })).toBeVisible();
      await expect(page.getByText(body.balances[accountId], { exact: true })).toBeVisible();
    } else {
      await expect(page.getByRole('alert')).toContainText(body.message);
      await expect(page.getByText('Posting confirmed', { exact: true })).toHaveCount(0);
    }
    return body;
  }
  const deposited = await post('A1001', 'DEPOSIT', '250', 201);
  expect(deposited.balances.A1001).toBe(depositBalance);
  await page.getByRole('button', { name: 'New posting' }).click();
  const withdrawn = await post('A1001', 'WITHDRAW', '100', 201);
  expect(withdrawn.balances.A1001).toBe(finalBalance);
  await page.getByRole('button', { name: 'New posting' }).click();
  const overdraftAmount = decimal(cents(finalBalance) + 1n);
  expect(cents(overdraftAmount)).toBeLessThanOrEqual(999999999999n);
  const overdraft = await post('A1001', 'WITHDRAW', overdraftAmount, 422);
  expect(overdraft.message).toMatch(/insufficient funds/i);
  await expect(page.getByText(`Current balance: ${finalBalance} · Active`, { exact: true })).toBeVisible();
  const rejectedFrozen = await post(frozen.id, 'DEPOSIT', '1', 422);
  expect(rejectedFrozen.message).toMatch(/frozen/i);
  const dashboardRead = page.waitForResponse(response => response.url().includes('/api/v1/accounts') && response.request().method() === 'GET');
  await page.getByRole('link', { name: 'Return to accounts', exact: true }).click();
  const requery = (await (await dashboardRead).json()).items as typeof baseline;
  expect(requery.find(account => account.id === 'A1001')?.balance).toBe(finalBalance);
  expect(requery.find(account => account.id === frozen.id)?.balance).toBe(frozen.balance);
  await expect(page.locator('article').filter({ has: page.locator('#account-A1001') }).locator('.account-balance')).toHaveText(finalBalance);
  await expect(page.locator('article').filter({ has: page.locator(`#account-${frozen.id}`) }).locator('.account-balance')).toHaveText(frozen.balance);
  expect(errors).toEqual([]);
});
