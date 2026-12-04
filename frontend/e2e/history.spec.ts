/** Verify real mobile statement journeys, posting readback and linked transfer activity. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import type { Account, HistoryPage, PostingResult, TransactionLeg } from '../src/types';

test.use({ viewport: { width: 390, height: 844 } });

/** Capture unexpected browser errors without mocking any network or persistence. */
function errorsFor(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  return errors;
}
/** Format confirmed integer cents as the production UI does. */
function units(cents: number): string {
  return `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} units`;
}
/** Wait for a real history response matching the current journey's scope. */
function historyResponse(page: Page, accountId: string, q?: string) {
  return page.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/api/v1/transactions') && response.request().method() === 'GET'
      && url.searchParams.get('accountId') === accountId && (q === undefined || url.searchParams.get('q') === q);
  });
}
/** Sign in from one initial navigation and enter the dashboard by visible links. */
async function login(page: Page, email = 'asha@example.com') {
  await page.goto('/');
  await page.getByRole('link', { name: /^Sign in$/ }).click();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026');
  const signedIn = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/login') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^Sign in$/ }).click();
  expect((await signedIn).status()).toBe(200);
  const activity = historyResponse(page, '');
  await page.getByRole('link', { name: /^View your accounts$/ }).click();
  const response = await activity;
  expect(response.status()).toBe(200);
  expect(response.request().headers().authorization).toMatch(/^Bearer .+/);
  await expect(page.getByRole('region', { name: /^Recent activity$/ })).toBeVisible();
}
/** Open actual account detail from its dashboard card and assert network-backed snapshot and history. */
async function detail(page: Page, accountId: string): Promise<HistoryPage> {
  const snapshotResponse = page.waitForResponse(r => new URL(r.url()).pathname.endsWith(`/api/v1/accounts/${encodeURIComponent(accountId)}`));
  const statementResponse = historyResponse(page, accountId);
  await page.getByRole('article', { name: new RegExp(`^Account ${accountId}$`) })
    .getByRole('link', { name: new RegExp(`^View details for ${accountId}$`) }).click();
  const response = await snapshotResponse;
  expect(response.status()).toBe(200);
  const account: Account = await response.json();
  const snapshot = page.getByRole('region', { name: /^Account snapshot$/ });
  await expect(snapshot).toContainText(account.id);
  await expect(snapshot).toContainText(account.customerName);
  await expect(snapshot).toContainText(units(account.balanceCents));
  await expect(snapshot).toContainText(`Opening balance: ${units(account.openingCents)}`);
  const statement = await statementResponse;
  expect(statement.status()).toBe(200);
  return statement.json();
}
/** Compare every rendered journal field with the actual response. */
async function assertLeg(page: Page, leg: TransactionLeg) {
  const row = page.getByRole('article', { name: new RegExp(`^Journal ${leg.id}$`) });
  await expect(row).toContainText(leg.accountId);
  await expect(row).toContainText(leg.type);
  await expect(row).toContainText(leg.reference);
  await expect(row).toContainText(leg.date);
  await expect(row).toContainText(leg.status);
  await expect(row).toContainText(units(leg.amountCents));
  await expect(row).toContainText(units(leg.balanceAfterCents));
}

test('shows preserved seed statement, literal search, paging and a new deposit readback', async ({ page }) => {
  const errors = errorsFor(page);
  await login(page);
  await detail(page, 'A1001');
  const statement = page.getByRole('region', { name: /^Account statement$/ });
  const seeded = historyResponse(page, 'A1001', 'SEED-');
  await statement.getByLabel('Search activity').fill('SEED-');
  await statement.getByRole('button', { name: /^Search activity$/ }).click();
  const seedPage: HistoryPage = await (await seeded).json();
  expect(seedPage.items.map(leg => leg.reference)).toEqual(['SEED-002', 'SEED-001']);
  expect(seedPage.items.map(leg => leg.date)).toEqual(['2026-11-02', '2026-11-01']);
  expect(seedPage.items.map(leg => leg.balanceAfterCents)).toEqual([100000, 120000]);
  for (const leg of seedPage.items) await assertLeg(page, leg);
  const resized = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/v1/transactions') && new URL(r.url()).searchParams.get('size') === '1');
  await statement.getByLabel('Entries per page').selectOption('1');
  expect((await resized).status()).toBe(200);
  await expect(statement.getByRole('button', { name: /^Next activity$/ })).toBeEnabled();
  const next = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/v1/transactions') && new URL(r.url()).searchParams.get('page') === '1');
  await statement.getByRole('button', { name: /^Next activity$/ }).click();
  expect((await next).status()).toBe(200);
  await expect(statement.getByRole('article')).toContainText('SEED-001');
  const empty = historyResponse(page, 'A1001', '%');
  await statement.getByLabel('Search activity').fill('%');
  await statement.getByRole('button', { name: /^Search activity$/ }).click();
  expect(((await (await empty).json()) as HistoryPage).totalElements).toBe(0);
  await expect(statement).toContainText('No matching activity');
  expect(new URL(page.url()).searchParams.get('page')).toBeNull();
  await page.getByRole('link', { name: /^Deposit or withdraw$/ }).click();
  await expect(page.getByLabel('Account', { exact: true })).toHaveValue('A1001');
  await page.getByLabel('Amount in units').fill('0.25');
  const reference = `HIST-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
  await page.getByLabel('Reference', { exact: true }).fill(reference);
  const posted = page.waitForResponse(r => r.url().endsWith('/api/v1/transactions') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^Post movement$/ }).click();
  const response = await posted;
  expect(response.status()).toBe(201);
  const result: PostingResult = await response.json();
  await page.getByRole('link', { name: /^Back to accounts$/ }).click();
  await detail(page, 'A1001');
  const readback = historyResponse(page, 'A1001', reference);
  await page.getByLabel('Search activity').fill(reference);
  await page.getByRole('button', { name: /^Search activity$/ }).click();
  const found: HistoryPage = await (await readback).json();
  expect(found.items).toEqual(result.transactions);
  await assertLeg(page, found.items[0]);
  const typed = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/v1/transactions')
    && new URL(r.url()).searchParams.get('type') === 'DEPOSIT');
  await page.getByLabel('Transaction type').selectOption('DEPOSIT');
  expect((await typed).status()).toBe(200);
  await expect(page.getByRole('article', { name: new RegExp(`^Journal ${found.items[0].id}$`) })).toContainText('DEPOSIT');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('reads both linked transfer legs in dashboard activity and each actual account statement', async ({ page }) => {
  const errors = errorsFor(page);
  await login(page);
  await page.getByRole('link', { name: /^Transfer between accounts$/ }).click();
  await page.getByLabel('From account').selectOption('A1001');
  await page.getByLabel('To account').selectOption('ASHA-SAVINGS');
  await page.getByLabel('Amount in units').fill('0.01');
  const reference = `HISTT-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
  await page.getByLabel('Reference', { exact: true }).fill(reference);
  const posted = page.waitForResponse(r => r.url().endsWith('/api/v1/transfers') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^Transfer funds$/ }).click();
  const response = await posted;
  expect(response.status()).toBe(201);
  const result: PostingResult = await response.json();
  await page.getByRole('link', { name: /^Back to accounts$/ }).click();
  const recent = page.getByRole('region', { name: /^Recent activity$/ });
  const linkedResponse = historyResponse(page, '', reference);
  await recent.getByLabel('Search activity').fill(reference);
  await recent.getByRole('button', { name: /^Search activity$/ }).click();
  const linked: HistoryPage = await (await linkedResponse).json();
  expect(linked.items).toEqual([...result.transactions].reverse());
  for (const leg of linked.items) await assertLeg(page, leg);
  for (const leg of result.transactions) {
    await detail(page, leg.accountId);
    const filteredResponse = historyResponse(page, leg.accountId, reference);
    await page.getByLabel('Search activity').fill(reference);
    await page.getByRole('button', { name: /^Search activity$/ }).click();
    const filtered: HistoryPage = await (await filteredResponse).json();
    expect(filtered.items).toEqual([leg]);
    await assertLeg(page, leg);
    await page.getByRole('link', { name: /^Back to accounts$/ }).click();
  }
  expect(errors).toEqual([]);
});

test('keeps migrated frozen statements readable without movement actions', async ({ page }) => {
  const errors = errorsFor(page);
  await login(page, 'dina@example.com');
  await detail(page, 'A1004');
  const snapshot = page.getByRole('region', { name: /^Account snapshot$/ });
  await expect(snapshot.getByRole('status')).toHaveText('Frozen');
  await expect(snapshot).toContainText('your statement remains readable');
  await expect(snapshot.getByRole('link')).toHaveCount(0);
  await expect(page.getByRole('region', { name: /^Account statement$/ })).toBeVisible();
  expect(errors).toEqual([]);
});
