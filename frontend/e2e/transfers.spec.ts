/** Exercise own-account transfers through real desktop/mobile UI and isolated backend fixtures. */
import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Account, AccountOverview, HistoryPage, PostingResult, TransferRequest } from '../src/types';

/** Allow only one exact endpoint diagnostic during each asserted rejection window. */
function errorsFor(page: Page) {
  const errors: string[] = [];
  let rejection: { url: string; body: string; remaining: number; responseRemaining: number } | undefined;
  page.on('console', message => {
    if (message.type() !== 'error') return;
    if (rejection?.remaining && message.location().url === rejection.url
      && message.text() === 'Failed to load resource: the server responded with a status of 409 (Conflict)') {
      rejection.remaining--;
    } else errors.push(message.text());
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.status() >= 400 && !(rejection && response.url() === rejection.url
      && response.request().method() === 'POST' && response.status() === 409
      && rejection.responseRemaining-- > 0 && JSON.stringify(response.request().postDataJSON()) === rejection.body)) {
      errors.push(`${response.status()} ${response.url()}`);
    }
  });
  return { errors, beginRejection: (body: TransferRequest) => { rejection = { url: new URL('/api/v1/transfers', page.url()).href, body: JSON.stringify(body), remaining: 1, responseRemaining: 1 }; },
    endRejection: () => { rejection = undefined; } };
}
/** Register a unique owner, create accounts via API, and fund through real posting. */
async function customer(page: Page, count = 2, amount = '1000.00') {
  const email = `transfers-${crypto.randomUUID()}@example.com`;
  const password = process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026';
  const registered = await page.request.post('/api/v1/auth/register', { data: { name: 'Transfer test customer', email, password } });
  expect(registered.status()).toBe(201);
  const user = await registered.json();
  const signedIn = await page.request.post('/api/v1/auth/login', { data: { email, password } });
  expect(signedIn.status()).toBe(200);
  const headers = { Authorization: `Bearer ${(await signedIn.json()).token}` };
  const accounts: Account[] = [];
  for (let index = 0; index < count; index++) {
    const created = await page.request.post('/api/v1/accounts', { headers, data: { label: `Transfer fixture ${index + 1}` } });
    expect(created.status()).toBe(201);
    const account: Account = await created.json();
    expect(account).toMatchObject({ status: 'ACTIVE', openingCents: 0, balanceCents: 0 });
    accounts.push(account);
  }
  const funded = await page.request.post('/api/v1/transactions', {
    headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
    data: { accountId: accounts[0].id, type: 'DEPOSIT', amount, reference: `SETUP-${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}` },
  });
  expect(funded.status()).toBe(201);
  expect((await funded.json()).accounts[0].balanceCents).toBe(Number(amount) * 100);
  return { email, userId: user.id as string, accounts };
}
/** No freeze API exists: scope the test-only status update to this new owner in
 * Playwright's disposable real database. Never touch original demo accounts.
 * Requires psql and the same maintenance credentials as the backend.
 */
async function fixtureStatus(databaseName: unknown, ownerId: string, accountId: string, status: 'ACTIVE' | 'FROZEN') {
  if (typeof databaseName !== 'string' || !/^ledger_e2e_[0-9a-f]{32}$/.test(databaseName)
    || databaseName !== process.env.LEDGER_E2E_DB_NAME
    || !/^[0-9a-f-]{36}$/.test(ownerId) || !/^[A-Za-z0-9_-]{1,40}$/.test(accountId)
    || ['A1001', 'A1002', 'A1003', 'A1004', 'A1005', 'ASHA-SAVINGS'].includes(accountId)) {
    throw new Error('Refusing status fixture outside the isolated E2E owner/database');
  }
  const maintenance = process.env.DATABASE_URL;
  if (!maintenance?.startsWith('jdbc:postgresql://') || !process.env.DB_USERNAME || !process.env.DB_PASSWORD) {
    throw new Error('Frozen transfer fixture requires DATABASE_URL, DB_USERNAME and DB_PASSWORD');
  }
  const url = new URL(maintenance.slice(5));
  if (url.pathname !== '/postgres' || url.username || url.password) throw new Error('Expected maintenance database URL');
  const { stdout } = await promisify(execFile)('psql', ['--no-psqlrc', '--host', url.hostname, '--port', url.port || '5432',
    '--dbname', databaseName, '--set', 'ON_ERROR_STOP=1', '--tuples-only', '--no-align',
    '--command', `UPDATE accounts SET status = '${status}' WHERE id = '${accountId}' AND owner_id = '${ownerId}' RETURNING id;`],
  { env: { ...process.env, PGUSER: process.env.DB_USERNAME, PGPASSWORD: process.env.DB_PASSWORD } });
  expect(stdout.trim()).toBe(`${accountId}\nUPDATE 1`);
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
async function transfer(page: Page, body: TransferRequest, status: number, diagnostics: ReturnType<typeof errorsFor>) {
  await page.getByLabel('From account', { exact: true }).selectOption(body.sourceAccountId);
  await page.getByLabel('To account', { exact: true }).selectOption(body.destinationAccountId);
  await page.getByLabel('Amount in units').fill(body.amount);
  await page.getByLabel('Reference', { exact: true }).fill(body.reference);
  const posted = page.waitForResponse(r => r.url().endsWith('/api/v1/transfers') && r.request().method() === 'POST');
  if (status === 409) diagnostics.beginRejection(body);
  try {
    await page.getByRole('button', { name: /^Transfer funds$/ }).click();
    const response = await posted;
    expect(response.status()).toBe(status);
    expect(response.request().postDataJSON()).toEqual(body);
    expect(response.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.request().headers().authorization).toMatch(/^Bearer .+/);
    if (status === 409) {
      await response.finished();
      await expect(page.getByRole('alert')).toHaveText((await response.json()).message);
    }
    return response;
  } finally { diagnostics.endRejection(); }
}
/** Format confirmed cents exactly as the UI does. */
function units(cents: number): string {
  return `${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} units`;
}

test('transfers exact cents, confirms both history legs, rejects duplicates and reads both balances', async ({ page }) => {
  const errors = errorsFor(page);
  const fixture = await customer(page);
  const before = await login(page, fixture.email);
  const source = before.items.find(a => a.id === fixture.accounts[0].id)!;
  const destination = before.items.find(a => a.id === fixture.accounts[1].id)!;
  expect(source.status).toBe('ACTIVE');
  expect(destination.status).toBe('ACTIVE');
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const body = { sourceAccountId: source.id, destinationAccountId: destination.id, amount: '0.30', reference: `E2ET-${suffix}` };
  const snapshotResponse = page.waitForResponse(r => new URL(r.url()).pathname === `/api/v1/accounts/${source.id}` && r.request().method() === 'GET');
  const statementResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/transactions'
    && new URL(r.url()).searchParams.get('accountId') === source.id && r.request().method() === 'GET');
  await page.getByRole('article', { name: `Account ${source.id}`, exact: true })
    .getByRole('link', { name: `View details for ${source.id}`, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/accounts/${source.id}$`));
  const snapshot = await snapshotResponse;
  expect(snapshot.status()).toBe(200);
  expect(snapshot.request().headers().authorization).toMatch(/^Bearer .+/);
  const account: Account = await snapshot.json();
  expect(account).toEqual(source);
  const accountSnapshot = page.getByRole('region', { name: 'Account snapshot', exact: true });
  await expect(accountSnapshot).toContainText(account.id);
  await expect(accountSnapshot).toContainText(units(account.balanceCents));
  const statement = await statementResponse;
  expect(statement.status()).toBe(200);
  const history: HistoryPage = await statement.json();
  for (const leg of history.items) {
    await expect(page.getByRole('article', { name: `Journal ${leg.id}`, exact: true })).toContainText(leg.reference);
  }
  const transferAccounts = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/accounts' && r.request().method() === 'GET');
  await accountSnapshot.getByRole('link', { name: /^Transfer between accounts$/ }).click();
  await expect(page).toHaveURL(/\/transfers\/new$/);
  const loadedAccounts = await transferAccounts;
  expect(loadedAccounts.status()).toBe(200);
  expect(loadedAccounts.request().headers().authorization).toMatch(/^Bearer .+/);
  const ownedAccounts: AccountOverview = await loadedAccounts.json();
  expect(ownedAccounts.items).toContainEqual(source);
  expect(ownedAccounts.items).toContainEqual(destination);
  for (const owned of ownedAccounts.items) {
    for (const label of ['From account', 'To account']) {
      await expect(page.getByLabel(label).locator(`option[value="${owned.id}"]`)).toHaveText(`${owned.label} — ${owned.id} — ${owned.status === 'FROZEN' ? 'Frozen' : 'Active'}`);
    }
  }
  await expect(page.getByRole('heading', { name: /^Transfer between accounts$/ })).toBeVisible();
  await expect(page.getByLabel('From account')).toBeVisible();
  await expect(page.getByLabel('To account')).toBeVisible();
  const sent = await transfer(page, body, 201, errors);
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
  const duplicate = await transfer(page, body, 409, errors);
  expect((await duplicate.json()).code).toBe('DUPLICATE_REFERENCE');
  await expect(page.getByRole('alert')).toContainText('already been used');
  await expect(confirmation).toHaveCount(0);
  const overdraft = await transfer(page, { ...body, amount: '9999999999.99', reference: `E2TO-${suffix}` }, 409, errors);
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
  expect(errors.errors).toEqual([]);
});

test('creates a second owned account and rejects frozen source and destination without moving either balance', async ({ page }, testInfo) => {
  const errors = errorsFor(page);
  const fixture = await customer(page, 1, '5000.00');
  const databaseName: unknown = testInfo.config.metadata.databaseName;
  await fixtureStatus(databaseName, fixture.userId, fixture.accounts[0].id, 'FROZEN');
  try {
  const before = await login(page, fixture.email);
  const frozen = before.items.find(a => a.id === fixture.accounts[0].id)!;
  expect(frozen.status).toBe('FROZEN');
  expect(before.items).toHaveLength(1);
  expect(frozen.balanceCents).toBe(500000);
  await page.getByRole('link', { name: /^Create account$/ }).click();
  const label = `Transfer-${crypto.randomUUID().slice(0, 8)}`;
  await page.getByLabel('Account label').fill(label);
  const createdResponse = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^Create account$/ }).click();
  const created = await createdResponse;
  expect(created.status()).toBe(201);
  const active = await created.json();
  expect(active).toMatchObject({ status: 'ACTIVE', openingCents: 0, balanceCents: 0 });
  await page.getByRole('link', { name: /^View your accounts$/ }).click();
  await page.getByRole('link', { name: /^Transfer between accounts$/ }).click();
  for (const sourceFrozen of [true, false]) {
    const response = await transfer(page, {
      sourceAccountId: sourceFrozen ? frozen.id : active.id,
      destinationAccountId: sourceFrozen ? active.id : frozen.id,
      amount: '0.01', reference: `E2TF-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`,
    }, 409, errors);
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
  expect(errors.errors).toEqual([]);
  } finally {
    await fixtureStatus(databaseName, fixture.userId, fixture.accounts[0].id, 'ACTIVE');
  }
});
