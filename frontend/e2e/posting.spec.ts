/** Verify mobile posting journeys against real seeded accounts and network responses. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

/** Capture unexpected browser errors while allowing only the asserted business-conflict resource log. */
function errorsFor(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', message => {
    if (message.type() === 'error' && !/^Failed to load resource: the server responded with a status of 409 \(Conflict\)$/.test(message.text())) errors.push(message.text());
  });
  page.on('pageerror', error => errors.push(error.message));
  return errors;
}
/** Sign in through visible navigation after the sole initial goto. */
async function login(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026');
  const response = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const result = await response;
  expect(result.status()).toBe(200);
  const session = await result.json();
  await page.getByRole('link', { name: 'View your accounts', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Account overview' })).toBeVisible();
  return session;
}
/** Send a movement only through the actual form and assert real HTTP identity and status. */
async function movement(page: Page, account: string, type: 'DEPOSIT' | 'WITHDRAW', amount: string, reference: string, status: number) {
  await page.getByLabel('Account', { exact: true }).selectOption(account);
  await page.getByLabel('Movement', { exact: true }).selectOption(type);
  await page.getByLabel('Amount in units').fill(amount);
  await page.getByLabel('Reference', { exact: true }).fill(reference);
  const response = page.waitForResponse(r => r.url().endsWith('/api/v1/transactions') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Post movement', exact: true }).click();
  const result = await response;
  expect(result.status()).toBe(status);
  expect(result.request().postDataJSON()).toEqual({ accountId: account, type, amount, reference });
  expect(result.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  return result;
}

test('deposits and withdrawals confirm exact legs, reject overdraft and duplicate, and read back balances', async ({ page }) => {
  const errors = errorsFor(page);
  const session = await login(page, 'asha@example.com');
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const depositRef = `E2ED-${suffix}`;
  await page.getByRole('link', { name: 'Deposit or withdraw', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Deposit or withdraw' })).toBeVisible();
  const deposit = await movement(page, 'A1001', 'DEPOSIT', '0.30', depositRef, 201);
  const posted = await deposit.json();
  expect(deposit.request().headers().authorization).toBe(`Bearer ${session.token}`);
  expect(posted.transactions).toHaveLength(1);
  expect(posted.transactions[0]).toMatchObject({ accountId: 'A1001', type: 'DEPOSIT', amountCents: 30, reference: depositRef, status: 'COMPLETED' });
  const confirmed = page.getByRole('region', { name: 'Posting confirmation' });
  await expect(confirmed).toContainText(depositRef);
  await expect(confirmed).toContainText('Deposit: 0.30 units');
  await expect(confirmed).toContainText('COMPLETED');
  const afterDeposit = posted.accounts[0].balanceCents;
  await page.getByRole('button', { name: 'New movement', exact: true }).click();
  const withdrawal = await movement(page, 'A1001', 'WITHDRAW', '0.10', `E2EW-${suffix}`, 201);
  const withdrawn = await withdrawal.json();
  expect(withdrawn.accounts[0].balanceCents).toBe(afterDeposit - 10);
  await expect(confirmed).toContainText('Withdrawal: 0.10 units');
  await page.getByRole('button', { name: 'New movement', exact: true }).click();
  const overdraft = await movement(page, 'A1001', 'WITHDRAW', '9999999999.99', `E2EO-${suffix}`, 409);
  expect((await overdraft.json()).code).toBe('INSUFFICIENT_FUNDS');
  await expect(page.getByRole('alert')).toContainText('Insufficient funds');
  await expect(confirmed).toHaveCount(0);
  const duplicate = await movement(page, 'A1001', 'DEPOSIT', '0.30', depositRef, 409);
  expect((await duplicate.json()).code).toBe('DUPLICATE_REFERENCE');
  await expect(page.getByRole('alert')).toContainText('already been used');
  const readback = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/v1/accounts') && r.request().method() === 'GET');
  await page.getByRole('link', { name: 'Back to accounts', exact: true }).click();
  const overview = await (await readback).json();
  expect(overview.items.find((a: { id: string }) => a.id === 'A1001').balanceCents).toBe(afterDeposit - 10);
  const units = `${((afterDeposit - 10) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} units`;
  await expect(page.getByRole('article', { name: 'Account A1001', exact: true })).toContainText(units);
  expect(errors).toEqual([]);
});

test('frozen owned account rejects deposits and withdrawals without changing its balance', async ({ page }) => {
  const errors = errorsFor(page);
  await login(page, 'dina@example.com');
  await expect(page.getByRole('article', { name: 'Account A1004', exact: true })).toContainText('5,000.00 units');
  await page.getByRole('link', { name: 'Deposit or withdraw', exact: true }).click();
  await expect(page.getByRole('option', { name: /A1004.*Frozen/ })).toHaveCount(1);
  for (const type of ['DEPOSIT', 'WITHDRAW'] as const) {
    const reference = `E2EF-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const result = await movement(page, 'A1004', type, '0.01', reference, 409);
    expect((await result.json()).code).toBe('ACCOUNT_FROZEN');
    await expect(page.getByRole('alert')).toContainText('Frozen accounts');
    await expect(page.getByRole('region', { name: 'Posting confirmation' })).toHaveCount(0);
  }
  const readback = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/v1/accounts') && r.request().method() === 'GET');
  await page.getByRole('link', { name: 'Back to accounts', exact: true }).click();
  expect((await (await readback).json()).items[0].balanceCents).toBe(500000);
  await expect(page.getByRole('article', { name: 'Account A1004', exact: true })).toContainText('5,000.00 units');
  expect(errors).toEqual([]);
});
