/** Exercise owned transfers against live servers without mocks or repeated page navigation. */
import { test, expect } from '@playwright/test';
import type { Account, Movement } from '../src/types';

/** Compare decimal balances as exact cents, including zero. */
function cents(value: string): bigint { return BigInt(value.replace('.', '')); }
/** Format persisted cents without floating point rounding. */
function decimal(value: bigint): string { return `${value / 100n}.${String(value % 100n).padStart(2, '0')}`; }

test('demo customer transfers, sees both persisted balances and rejects unsafe transfers', async ({ page }) => {
  const errors: string[] = [];
  const expectedHttpErrors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    // Suppress only Chromium's resource diagnostic on this explicitly rejected endpoint.
    const expected = new URL(message.location().url || '/', page.url() || 'http://localhost').pathname === '/api/v1/transactions'
      && /^Failed to load resource: the server responded with a status of 422(?: \(.*\))?$/.test(message.text());
    if (expected) expectedHttpErrors.push(message.text());
    else errors.push(message.text());
  });
  await page.goto('/');
  await page.getByRole('link', { name: /sign in/i }).first().click();
  await page.getByLabel('Email', { exact: true }).fill(process.env.DEMO_EMAIL ?? 'demo@ledger.example');
  await page.getByLabel('Password', { exact: true }).fill(process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026');
  const loginResponse = page.waitForResponse(response => response.url().endsWith('/auth/login') && response.request().method() === 'POST');
  await page.getByRole('button', { name: /^sign in$/i }).click();
  const login = await (await loginResponse).json();
  expect(typeof login.token).toBe('string');
  await expect(page).toHaveURL(/dashboard/);
  const headers = { Authorization: `Bearer ${login.token}` };
  const api = async (): Promise<Account[]> => {
    const response = await page.request.get('/api/v1/accounts', { headers });
    expect(response.status()).toBe(200);
    return (await response.json()).items;
  };
  let accounts = await api();
  let eligible = accounts.filter(account => account.status === 'ACTIVE');
  if (eligible.length < 2) {
    await page.getByRole('link', { name: /create.*account|new account/i }).first().click();
    await page.getByLabel(/account name|display name/i).fill(`Transfer reserve ${Date.now()}`);
    const creation = page.waitForResponse(response => response.url().endsWith('/accounts') && response.request().method() === 'POST');
    await page.getByRole('button', { name: /create account/i }).click();
    expect((await creation).status()).toBe(201);
    await page.getByRole('link', { name: /dashboard|return to accounts|view.*accounts/i }).first().click();
    accounts = await api(); eligible = accounts.filter(account => account.status === 'ACTIVE');
  }
  expect(eligible.length).toBeGreaterThanOrEqual(2);
  const source = eligible.find(account => cents(account.balance) >= 1n)!;
  expect(source).toBeTruthy();
  const destination = eligible.find(account => account.id !== source.id && cents(account.balance) < 999999999999n)!;
  expect(destination).toBeTruthy();
  await page.getByRole('link', { name: /move money|money movement|deposit.*withdraw/i }).first().click();
  await page.getByLabel('Account', { exact: true }).selectOption(source.id);
  await page.getByLabel('Posting type').selectOption('TRANSFER');
  await expect(page.getByLabel('Destination account').locator(`option[value="${source.id}"]`)).toHaveCount(0);
  await page.getByLabel('Destination account').selectOption(destination.id);
  await page.getByLabel('Amount', { exact: true }).fill('0.01');
  const reference = `transfer-${Date.now()}`;
  await page.getByLabel('Reference', { exact: true }).fill(reference);
  const transferResponse = page.waitForResponse(response => response.url().endsWith('/transactions') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Confirm posting' }).click();
  const response = await transferResponse;
  expect(response.status()).toBe(201);
  const movement: Movement = await response.json();
  expect(movement.destinationId).toBe(destination.id);
  expect(movement.reference).toBe(reference);
  expect(movement.balances[source.id]).toBe(decimal(cents(source.balance) - 1n));
  expect(movement.balances[destination.id]).toBe(decimal(cents(destination.balance) + 1n));
  await expect(page.getByRole('heading', { name: 'Posting confirmed' })).toBeVisible();
  await expect(page.getByText(reference, { exact: true })).toBeVisible();
  const confirmation = page.getByRole('status').filter({ has: page.getByRole('heading', { name: 'Posting confirmed' }) });
  await expect(confirmation.getByText(`Source balance: ${movement.balances[source.id]}`, { exact: true })).toBeVisible();
  await expect(confirmation.getByText(`Destination balance: ${movement.balances[destination.id]}`, { exact: true })).toBeVisible();
  const after = await api();
  expect(after.find(account => account.id === source.id)!.balance).toBe(movement.balances[source.id]);
  expect(after.find(account => account.id === destination.id)!.balance).toBe(movement.balances[destination.id]);
  await page.getByRole('link', { name: 'Return to dashboard' }).click();
  for (const id of [source.id, destination.id]) {
    const card = page.locator(`article[aria-labelledby="account-${id}"]`);
    await expect(card).toContainText(`Account · ****${id.slice(-4)}`);
    await expect(card).toContainText(movement.balances[id]);
  }
  // Both account links in an actual transfer activity row must resolve owned details.
  for (const [account, label] of [[source, `View account ending ${source.id.slice(-4)}`], [destination, `View destination ending ${destination.id.slice(-4)}`]] as const) {
    const activityRow = page.getByRole('region', { name: 'Recent activity' }).getByRole('row').filter({ hasText: reference });
    await expect(activityRow).toContainText(movement.amount);
    const detailAccountsRead = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'GET');
    const detailHistoryRead = page.waitForResponse(r => r.url().includes('/api/v1/transactions?') && r.request().method() === 'GET');
    await activityRow.getByRole('link', { name: label, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/accounts/${account.id}$`));
    const detailAccounts = await detailAccountsRead;
    expect(detailAccounts.status()).toBe(200);
    expect((await detailAccounts.json()).items.find((item: Account) => item.id === account.id).balance).toBe(movement.balances[account.id]);
    await expect(page.getByRole('heading', { name: account.name, exact: true })).toBeVisible();
    await expect(page.locator('.account-detail > .dashboard-heading .summary-number')).toHaveText(movement.balances[account.id]);
    const detailHistory = await detailHistoryRead;
    expect(detailHistory.status()).toBe(200);
    const journal = await detailHistory.json();
    expect(journal.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: movement.id, reference, accountId: source.id, destinationId: destination.id })]));
    await expect(page.getByText(reference, { exact: true })).toBeVisible();
    const dashboardAccountsRead = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'GET');
    const dashboardActivityRead = page.waitForResponse(r => r.url().includes('/api/v1/transactions?') && r.request().method() === 'GET');
    await page.getByRole('link', { name: 'Return to accounts', exact: true }).click();
    expect((await dashboardAccountsRead).status()).toBe(200);
    expect((await dashboardActivityRead).status()).toBe(200);
    await expect(page.getByRole('region', { name: 'Recent activity' }).getByText(reference, { exact: true })).toBeVisible();
  }
  await page.getByRole('link', { name: /move money|money movement|deposit.*withdraw/i }).first().click();
  await page.getByLabel('Account', { exact: true }).selectOption(source.id);
  await page.getByLabel('Posting type').selectOption('TRANSFER');
  await page.getByLabel('Destination account').selectOption(destination.id);
  const insufficient = decimal(cents(movement.balances[source.id]) + 1n);
  await page.getByLabel('Amount', { exact: true }).fill(insufficient);
  await page.getByLabel('Reference', { exact: true }).fill(`reject-${Date.now()}`);
  const rejection = page.waitForResponse(response => response.url().endsWith('/transactions') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Confirm posting' }).click();
  expect((await rejection).status()).toBe(422);
  await expect(page.getByRole('alert')).toContainText('insufficient funds');
  await expect(page.getByRole('heading', { name: 'Posting confirmed' })).toHaveCount(0);
  const frozen = accounts.find(account => account.status === 'FROZEN');
  expect(frozen, 'Demo must provide a real frozen rejection scenario').toBeTruthy();
  await page.getByLabel('Destination account').selectOption(frozen!.id);
  await page.getByLabel('Amount', { exact: true }).fill('0.01');
  const frozenResponse = page.waitForResponse(response => response.url().endsWith('/transactions') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Confirm posting' }).click();
  expect((await frozenResponse).status()).toBe(422);
  await expect(page.getByRole('alert')).toContainText('frozen');
  // The form excludes same-account intent; also exercise the real server boundary without a mock.
  const same = await page.request.post('/api/v1/transactions', { headers, data: {
    accountId: source.id, destinationId: source.id, type: 'TRANSFER', amount: '0.01',
    reference: `same-${Date.now()}`, requestKey: `same-${Date.now()}`,
  } });
  expect(same.status()).toBe(400);
  expect((await same.json()).message).toMatch(/different|destination/i);
  const unchanged = await api();
  for (const id of [source.id, destination.id]) expect(unchanged.find(account => account.id === id)!.balance).toBe(movement.balances[id]);
  expect(unchanged.find(account => account.id === frozen!.id)!.balance).toBe(frozen!.balance);
  expect(errors).toEqual([]);
  expect(expectedHttpErrors.every(message => /400|422/.test(message))).toBe(true);
});
