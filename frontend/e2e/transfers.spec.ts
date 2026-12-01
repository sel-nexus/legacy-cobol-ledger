/** Exercise own-account transfers through real mobile UI, network responses and balance readback. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { AccountOverview, PostingResult, TransferRequest } from '../src/types';

test.use({ viewport: { width: 390, height: 844 } });

/** Capture all browser errors except resource logs for the explicitly asserted 409 responses. */
function errorsFor(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', message => {
    if (message.type() === 'error' && !/^Failed to load resource: the server responded with a status of 409 \(Conflict\)$/.test(message.text())) errors.push(message.text());
  });
  page.on('pageerror', error => errors.push(error.message));
  return errors;
}
/** Navigate once, then sign in and open the dashboard solely through visible controls. */
async function login(page: Page, email: string): Promise<AccountOverview> {
  await page.goto('/');
  await page.getByRole('link', { name: /^Sign in$/ }).click();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026');
  const signedIn = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^Sign in$/ }).click();
  expect((await signedIn).status()).toBe(200);
  const loaded = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/v1/accounts') && r.request().method() === 'GET');
  await page.getByRole('link', { name: /^View your accounts$/ }).click();
  const response = await loaded;
  expect(response.status()).toBe(200);
  await expect(page.getByRole('heading', { name: /^Account overview$/ })).toBeVisible();
  return response.json();
}
/** Submit the real transfer form and inspect exact body, authentication, key and status. */
async function transfer(page: Page, body: TransferRequest, status: number) {
  await page.getByLabel('From account', { exact: true }).selectOption(body.sourceAccountId);
  await page.getByLabel('To account', { exact: true }).selectOption(body.destinationAccountId);
  await page.getByLabel('Amount in units').fill(body.amount);
  await page.getByLabel('Reference', { exact: true }).fill(body.reference);
  const posted = page.waitForResponse(r => r.url().endsWith('/api/v1/transfers') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^Transfer funds$/ }).click();
  const response = await posted;
  expect(response.status()).toBe(status);
  expect(response.request().postDataJSON()).toEqual(body);
  expect(response.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
  expect(response.request().headers().authorization).toMatch(/^Bearer .+/);
  return response;
}
/** Format confirmed cents exactly as the UI does. */
function units(cents: number): string {
  return `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} units`;
}

test('transfers exact cents, confirms both history legs, rejects duplicates and reads both balances', async ({ page }) => {
  const errors = errorsFor(page);
  const before = await login(page, 'asha@example.com');
  const source = before.items.find(a => a.id === 'A1001')!;
  const destination = before.items.find(a => a.id === 'ASHA-SAVINGS')!;
  expect(source.status).toBe('ACTIVE');
  expect(destination.status).toBe('ACTIVE');
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const body = { sourceAccountId: source.id, destinationAccountId: destination.id, amount: '0.30', reference: `E2ET-${suffix}` };
  await page.getByRole('link', { name: /^Transfer between accounts$/ }).click();
  await expect(page.getByRole('heading', { name: /^Transfer between accounts$/ })).toBeVisible();
  await expect(page.getByLabel('From account')).toBeVisible();
  await expect(page.getByLabel('To account')).toBeVisible();
  const sent = await transfer(page, body, 201);
  const result: PostingResult = await sent.json();
  expect(result.accounts).toHaveLength(2);
  expect(result.transactions).toHaveLength(2);
  expect(result.reference).toBe(body.reference);
  expect(result.transactions[0]).toMatchObject({ accountId: source.id, type: 'TRANSFER_OUT', amountCents: 30, reference: body.reference, status: 'COMPLETED', balanceAfterCents: source.balanceCents - 30 });
  expect(result.transactions[1]).toMatchObject({ accountId: destination.id, type: 'TRANSFER_IN', amountCents: 30, reference: body.reference, status: 'COMPLETED', balanceAfterCents: destination.balanceCents + 30 });
  expect(result.transactions[0].id).not.toBe(result.transactions[1].id);
  expect(result.transactions[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(result.transactions[1].date).toBe(result.transactions[0].date);
  const confirmation = page.getByRole('region', { name: /^Transfer confirmation$/ });
  await expect(confirmation).toContainText(body.reference);
  for (const [index, label] of ['Outgoing transfer', 'Incoming transfer'].entries()) {
    const leg = result.transactions[index];
    const article = confirmation.getByRole('article', { name: label, exact: true });
    await expect(article).toContainText(leg.accountId);
    await expect(article).toContainText(leg.date);
    await expect(article).toContainText('COMPLETED');
    await expect(article).toContainText(units(leg.amountCents));
    await expect(article).toContainText(`Updated balance: ${units(leg.balanceAfterCents)}`);
  }
  await page.getByRole('button', { name: /^New transfer$/ }).click();
  const duplicate = await transfer(page, body, 409);
  expect((await duplicate.json()).code).toBe('DUPLICATE_REFERENCE');
  await expect(page.getByRole('alert')).toContainText('already been used');
  await expect(confirmation).toHaveCount(0);
  const overdraft = await transfer(page, { ...body, amount: '9999999999.99', reference: `E2TO-${suffix}` }, 409);
  expect((await overdraft.json()).code).toBe('INSUFFICIENT_FUNDS');
  await expect(page.getByRole('alert')).toContainText('Insufficient funds');
  const readback = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/v1/accounts') && r.request().method() === 'GET');
  await page.getByRole('link', { name: /^Back to accounts$/ }).click();
  const overview: AccountOverview = await (await readback).json();
  expect(overview.totalBalanceCents).toBe(before.totalBalanceCents);
  for (const account of result.accounts) {
    expect(overview.items.find(a => a.id === account.id)?.balanceCents).toBe(account.balanceCents);
    await expect(page.getByRole('article', { name: `Account ${account.id}`, exact: true })).toContainText(units(account.balanceCents));
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('creates a second owned account and rejects frozen source and destination without moving either balance', async ({ page }) => {
  const errors = errorsFor(page);
  const before = await login(page, 'dina@example.com');
  const frozen = before.items.find(a => a.id === 'A1004')!;
  expect(frozen.status).toBe('FROZEN');
  await page.getByRole('link', { name: /^Create account$/ }).click();
  const label = `Transfer-${crypto.randomUUID().slice(0, 8)}`;
  await page.getByLabel('Account label').fill(label);
  const createdResponse = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^Create account$/ }).click();
  const created = await createdResponse;
  expect(created.status()).toBe(201);
  const active = await created.json();
  await page.getByRole('link', { name: /^View your accounts$/ }).click();
  await page.getByRole('link', { name: /^Transfer between accounts$/ }).click();
  for (const sourceFrozen of [true, false]) {
    const response = await transfer(page, {
      sourceAccountId: sourceFrozen ? frozen.id : active.id,
      destinationAccountId: sourceFrozen ? active.id : frozen.id,
      amount: '0.01', reference: `E2TF-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`,
    }, 409);
    expect((await response.json()).code).toBe('ACCOUNT_FROZEN');
    await expect(page.getByRole('alert')).toContainText('Frozen accounts');
    await expect(page.getByRole('region', { name: /^Transfer confirmation$/ })).toHaveCount(0);
  }
  const readback = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/v1/accounts') && r.request().method() === 'GET');
  await page.getByRole('link', { name: /^Back to accounts$/ }).click();
  const overview: AccountOverview = await (await readback).json();
  expect(overview.items.find(a => a.id === frozen.id)?.balanceCents).toBe(frozen.balanceCents);
  expect(overview.items.find(a => a.id === active.id)?.balanceCents).toBe(0);
  expect(overview.totalBalanceCents).toBe(before.totalBalanceCents);
  expect(errors).toEqual([]);
});
