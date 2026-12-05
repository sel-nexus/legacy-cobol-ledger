/** Verify posting journeys against real isolated owners and read-only frozen seed accounts. */
import { test, expect } from '@playwright/test';
import type { Page, Request } from '@playwright/test';
import type { AccountOverview, HistoryPage, PostingResult, PostingRequest } from '../src/types';

/** Capture errors; only one resource diagnostic from an asserted rejection window is expected. */
function errorsFor(page: Page) {
  const errors: string[] = [];
  let rejection: { url: string; body: string; remaining: number; responseRemaining: number } | undefined;
  let deliveryLoss: { url: string; remaining: number } | undefined;
  page.on('console', message => {
    if (message.type() !== 'error') return;
    if (rejection?.remaining && message.location().url === rejection.url
      && [ 'Failed to load resource: the server responded with a status of 409 (Conflict)', 'Failed to load resource: the server responded with a status of 409 ()' ].includes(message.text())) {
      rejection.remaining--;
    } else if (deliveryLoss?.remaining && message.location().url === deliveryLoss.url
      && message.text() === 'Failed to load resource: net::ERR_FAILED') {
      deliveryLoss.remaining--;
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
  return { errors, beginRejection: (body: object) => { rejection = { url: new URL('/api/v1/transactions', page.url()).href, body: JSON.stringify(body), remaining: 1, responseRemaining: 1 }; },
    endRejection: () => { rejection = undefined; },
    beginDeliveryLoss: (url: string) => { deliveryLoss = { url, remaining: 1 }; },
    endDeliveryLoss: () => { deliveryLoss = undefined; } };
}

/** Register a fresh owner and create/fund an account through the real API, never changing demo balances. */
async function customer(page: Page) {
  const email = `posting-${crypto.randomUUID()}@example.com`;
  const registered = await page.request.post('/api/v1/auth/register', {
    data: { name: 'Posting test customer', email, password: process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026' },
  });
  expect(registered.status()).toBe(201);
  const signedIn = await page.request.post('/api/v1/auth/login', {
    data: { email, password: process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026' },
  });
  expect(signedIn.status()).toBe(200);
  const session = await signedIn.json();
  const headers = { Authorization: `Bearer ${session.token}` };
  const created = await page.request.post('/api/v1/accounts', { headers, data: { label: 'Posting fixture' } });
  expect(created.status()).toBe(201);
  const account = await created.json();
  expect(account).toMatchObject({ status: 'ACTIVE', openingCents: 0, balanceCents: 0 });
  const funded = await page.request.post('/api/v1/transactions', {
    headers: { ...headers, 'Idempotency-Key': crypto.randomUUID() },
    data: { accountId: account.id, type: 'DEPOSIT', amount: '1000.00', reference: `SETUP-${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}` },
  });
  expect(funded.status()).toBe(201);
  expect((await funded.json()).accounts[0].balanceCents).toBe(100000);
  return { email, accountId: account.id as string, headers };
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
async function movement(page: Page, account: string, type: 'DEPOSIT' | 'WITHDRAW', amount: string, reference: string, status: number, diagnostics: ReturnType<typeof errorsFor>) {
  await page.getByLabel('Account', { exact: true }).selectOption(account);
  await page.getByLabel('Movement', { exact: true }).selectOption(type);
  await page.getByLabel('Amount in units').fill(amount);
  await page.getByLabel('Reference', { exact: true }).fill(reference);
  const response = page.waitForResponse(r => r.url().endsWith('/api/v1/transactions') && r.request().method() === 'POST');
  if (status === 409) diagnostics.beginRejection({ accountId: account, type, amount, reference });
  try {
    await page.getByRole('button', { name: 'Post movement', exact: true }).click();
    const result = await response;
    expect(result.status()).toBe(status);
    expect(result.request().postDataJSON()).toEqual({ accountId: account, type, amount, reference });
    expect(result.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    if (status === 409) {
      await result.finished();
      await expect(page.getByRole('alert')).toHaveText((await result.json()).message);
    }
    return result;
  } finally { diagnostics.endRejection(); }
}

test('deposits and withdrawals confirm exact legs, reject overdraft and duplicate, and read back balances', async ({ page }) => {
  const errors = errorsFor(page);
  const fixture = await customer(page);
  const accountId = fixture.accountId;
  const session = await login(page, fixture.email);
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const depositRef = `E2ED-${suffix}`;
  await page.getByRole('link', { name: 'Deposit or withdraw', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Deposit or withdraw' })).toBeVisible();
  const deposit = await movement(page, accountId, 'DEPOSIT', '0.30', depositRef, 201, errors);
  const posted = await deposit.json();
  expect(deposit.request().headers().authorization).toBe(`Bearer ${session.token}`);
  expect(posted.transactions).toHaveLength(1);
  expect(posted.transactions[0]).toMatchObject({ accountId, type: 'DEPOSIT', amountCents: 30, reference: depositRef, status: 'COMPLETED' });
  const confirmed = page.getByRole('region', { name: 'Posting confirmation' });
  await expect(confirmed).toContainText(depositRef);
  await expect(confirmed).toContainText('Deposit: 0.30 units');
  await expect(confirmed).toContainText('COMPLETED');
  const afterDeposit = posted.accounts[0].balanceCents;
  await page.getByRole('button', { name: 'New movement', exact: true }).click();
  const withdrawal = await movement(page, accountId, 'WITHDRAW', '0.10', `E2EW-${suffix}`, 201, errors);
  const withdrawn = await withdrawal.json();
  expect(withdrawn.accounts[0].balanceCents).toBe(afterDeposit - 10);
  await expect(confirmed).toContainText('Withdrawal: 0.10 units');
  await page.getByRole('button', { name: 'New movement', exact: true }).click();
  const overdraft = await movement(page, accountId, 'WITHDRAW', '9999999999.99', `E2EO-${suffix}`, 409, errors);
  expect((await overdraft.json()).code).toBe('INSUFFICIENT_FUNDS');
  await expect(page.getByRole('alert')).toContainText('Insufficient funds');
  await expect(confirmed).toHaveCount(0);
  const duplicate = await movement(page, accountId, 'DEPOSIT', '0.30', depositRef, 409, errors);
  expect((await duplicate.json()).code).toBe('DUPLICATE_REFERENCE');
  await expect(page.getByRole('alert')).toContainText('already been used');
  const readback = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/v1/accounts') && r.request().method() === 'GET');
  await page.getByRole('link', { name: 'Back to accounts', exact: true }).click();
  const overview = await (await readback).json();
  expect(overview.items.find((a: { id: string }) => a.id === accountId).balanceCents).toBe(afterDeposit - 10);
  const units = `${((afterDeposit - 10) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} units`;
  await expect(page.getByRole('article', { name: `Account ${accountId}`, exact: true })).toContainText(units);
  expect(errors.errors).toEqual([]);
});

test('retries the same committed movement after losing browser delivery and returning from accounts without posting a second leg', async ({ page }) => {
  const diagnostics = errorsFor(page);
  const fixture = await customer(page);
  const session = await login(page, fixture.email);
  const body: PostingRequest = {
    accountId: fixture.accountId, type: 'DEPOSIT', amount: '0.30',
    reference: `REPLAY-${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`,
  };
  await page.getByRole('link', { name: 'Deposit or withdraw', exact: true }).click();
  await page.getByLabel('Account', { exact: true }).selectOption(body.accountId);
  await page.getByLabel('Movement', { exact: true }).selectOption(body.type);
  await page.getByLabel('Amount in units').fill(body.amount);
  await page.getByLabel('Reference', { exact: true }).fill(body.reference);
  let first!: Request;
  let original!: PostingResult;
  const failures: Request[] = [];
  page.on('requestfailed', request => failures.push(request));
  await page.route('**/api/v1/transactions', async route => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    first = route.request();
    // Commit on the real backend first. Only delivery to the browser is discarded.
    const committed = await route.fetch({ maxRetries: 0 });
    expect(committed.status()).toBe(201);
    original = await committed.json();
    diagnostics.beginDeliveryLoss(first.url());
    await route.abort('failed');
  }, { times: 1 });
  await page.getByRole('button', { name: 'Post movement', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Unable to reach Ledger. Check your connection and try again.');
  await expect(page.getByRole('status')).toContainText('The outcome is not confirmed');
  await expect(page.getByRole('region', { name: 'Posting confirmation' })).toHaveCount(0);
  for (const label of ['Account', 'Movement', 'Amount in units', 'Reference']) {
    await expect(page.getByLabel(label, { exact: true })).toBeDisabled();
  }
  expect(failures).toEqual([first]);
  expect(first.failure()?.errorText).toBe('net::ERR_FAILED');
  diagnostics.endDeliveryLoss();
  expect(first.postDataJSON()).toEqual(body);
  const key = first.headers()['idempotency-key'];
  expect(key).toMatch(/^[0-9a-f-]{36}$/);
  expect(first.headers().authorization).toBe(`Bearer ${session.token}`);
  expect(original.reference).toBe(body.reference);
  expect(original.transactions).toHaveLength(1);
  expect(original.transactions[0]).toMatchObject({
    accountId: body.accountId, type: 'DEPOSIT', amountCents: 30,
    reference: body.reference, status: 'COMPLETED', balanceAfterCents: 100030,
  });
  // Independent reads prove the first request committed before the user retries.
  const committedAccount = await page.request.get(`/api/v1/accounts/${body.accountId}`, { headers: fixture.headers });
  expect(committedAccount.status()).toBe(200);
  expect((await committedAccount.json()).balanceCents).toBe(100030);
  const committedHistory = await page.request.get('/api/v1/transactions', {
    headers: fixture.headers, params: { accountId: body.accountId, q: body.reference },
  });
  expect(committedHistory.status()).toBe(200);
  const beforeRetry: HistoryPage = await committedHistory.json();
  expect(beforeRetry.totalElements).toBe(1);
  expect(beforeRetry.items).toEqual(original.transactions);
  // Leaving the page must preserve this unresolved intent, not silently start another.
  await page.getByRole('link', { name: 'Back to accounts', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Account overview', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Deposit or withdraw', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Retry same movement', exact: true })).toBeVisible();
  await expect(page.getByLabel('Account', { exact: true })).toHaveValue(body.accountId);
  await expect(page.getByLabel('Account', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('Movement', { exact: true })).toHaveValue(body.type);
  await expect(page.getByLabel('Movement', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('Amount in units', { exact: true })).toHaveValue(body.amount);
  await expect(page.getByLabel('Amount in units', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('Reference', { exact: true })).toHaveValue(body.reference);
  await expect(page.getByLabel('Reference', { exact: true })).toBeDisabled();
  const replayResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/transactions'
    && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Retry same movement', exact: true }).click();
  const replay = await replayResponse;
  expect(replay.status()).toBe(201);
  expect(replay.request().postData()).toBe(first.postData());
  expect(replay.request().postDataJSON()).toEqual(body);
  expect(replay.request().headers()['idempotency-key']).toBe(key);
  expect(replay.request().headers().authorization).toBe(first.headers().authorization);
  expect(await replay.json()).toEqual(original); // Includes the original journal ID and reference.
  const confirmation = page.getByRole('region', { name: 'Posting confirmation' });
  await expect(confirmation).toContainText(body.reference);
  await expect(confirmation.getByRole('article')).toHaveCount(1);
  await expect(confirmation).toContainText('Deposit: 0.30 units');
  await expect(confirmation).toContainText('Updated balance: 1,000.30 units');
  const balances = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/accounts'
    && r.request().method() === 'GET');
  const history = page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/transactions'
    && r.request().method() === 'GET' && new URL(r.url()).searchParams.get('accountId') === '');
  await confirmation.getByRole('link', { name: 'View updated accounts', exact: true }).click();
  const balanceResponse = await balances;
  expect(balanceResponse.status()).toBe(200);
  const overview: AccountOverview = await balanceResponse.json();
  expect(overview.items).toEqual(original.accounts);
  expect(overview.totalBalanceCents).toBe(100030);
  await expect(page.getByRole('article', { name: `Account ${body.accountId}`, exact: true })).toContainText('1,000.30 units');
  const historyResponse = await history;
  expect(historyResponse.status()).toBe(200);
  const allHistory: HistoryPage = await historyResponse.json();
  expect(allHistory.totalElements).toBe(2); // One fixture deposit and exactly one replayed posting.
  expect(allHistory.items.filter(leg => leg.reference === body.reference)).toEqual(original.transactions);
  const recent = page.getByRole('region', { name: 'Recent activity', exact: true });
  await expect(recent.getByRole('article')).toHaveCount(2);
  await expect(recent.getByRole('article', { name: `Journal ${original.transactions[0].id}`, exact: true })).toContainText(body.reference);
  expect(failures).toEqual([first]);
  expect(diagnostics.errors).toEqual([]);
});

test('frozen owned account rejects deposits and withdrawals without changing its balance', async ({ page }) => {
  const errors = errorsFor(page);
  await login(page, 'dina@example.com');
  await expect(page.getByRole('article', { name: 'Account A1004', exact: true })).toContainText('5,000.00 units');
  await page.getByRole('link', { name: 'Deposit or withdraw', exact: true }).click();
  await expect(page.getByRole('option', { name: /A1004.*Frozen/ })).toHaveCount(1);
  for (const type of ['DEPOSIT', 'WITHDRAW'] as const) {
    const reference = `E2EF-${crypto.randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const result = await movement(page, 'A1004', type, '0.01', reference, 409, errors);
    expect((await result.json()).code).toBe('ACCOUNT_FROZEN');
    await expect(page.getByRole('alert')).toContainText('Frozen accounts');
    await expect(page.getByRole('region', { name: 'Posting confirmation' })).toHaveCount(0);
  }
  const readback = page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/api/v1/accounts') && r.request().method() === 'GET');
  await page.getByRole('link', { name: 'Back to accounts', exact: true }).click();
  expect((await (await readback).json()).items[0].balanceCents).toBe(500000);
  await expect(page.getByRole('article', { name: 'Account A1004', exact: true })).toContainText('5,000.00 units');
  expect(errors.errors).toEqual([]);
});
