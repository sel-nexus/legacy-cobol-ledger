/** Verify real demo logins, owned migrated balances and isolation without mocking HTTP. */
import { test, expect } from '@playwright/test';

// Requires a pristine demo environment imported with SEED_ON_STARTUP=true.
// The dummy default matches the login UI. An operator override must be supplied here too.
const password = process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026';

test('each seeded customer sees only their own balances and Asha has separate zero savings', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  const customers = [
    { email: 'asha@example.com', id: 'A1001', balance: 100000, display: '1,000.00 units', status: 'ACTIVE', count: 2 },
    { email: 'ben@example.com', id: 'A1002', balance: 275000, display: '2,750.00 units', status: 'ACTIVE', count: 1 },
    { email: 'carlos@example.com', id: 'A1003', balance: 80000, display: '800.00 units', status: 'ACTIVE', count: 1 },
    { email: 'dina@example.com', id: 'A1004', balance: 500000, display: '5,000.00 units', status: 'FROZEN', count: 1 },
    { email: 'emma@example.com', id: 'A1005', balance: 0, display: '0.00 units', status: 'ACTIVE', count: 1 },
  ];
  for (const customer of customers) {
    await page.getByLabel('Email', { exact: true }).fill(customer.email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    const loginResponse = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/login') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const login = await loginResponse;
    expect(login.status()).toBe(200);
    const session = await login.json();
    expect(session.user.email).toBe(customer.email);
    const activityResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/api/v1/transactions') && response.request().method() === 'GET');
    const accountsResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/api/v1/accounts') && response.request().method() === 'GET');
    await page.getByRole('link', { name: 'View your accounts', exact: true }).click();
    const accounts = await accountsResponse;
    expect(accounts.status()).toBe(200);
    expect(accounts.request().headers().authorization).toBe(`Bearer ${session.token}`);
    const overview = await accounts.json();
    expect(overview.totalBalanceCents).toBe(customer.balance);
    expect(overview.items).toHaveLength(customer.count);
    expect(overview.items.map((item: { id: string }) => item.id)).toEqual(customer.count === 2 ? ['A1001', 'ASHA-SAVINGS'] : [customer.id]);
    expect(overview.items[0]).toEqual(expect.objectContaining({ id: customer.id, status: customer.status, balanceCents: customer.balance }));
    expect(overview.items[0]).not.toHaveProperty('ownerId');
    expect((await activityResponse).status()).toBe(200);
    await expect(page.getByRole('region', { name: 'Recent activity', exact: true })).toHaveAttribute('aria-busy', 'false');
    await expect(page.getByRole('region', { name: 'Total owned balance' })).toContainText(customer.display);
    await expect(page.getByRole('region', { name: 'Owned accounts', exact: true }).getByRole('article')).toHaveCount(customer.count);
    await expect(page.getByRole('article', { name: `Account ${customer.id}`, exact: true })).toContainText(customer.display);
    if (customer.count === 2) {
      expect(overview.items[1]).toEqual(expect.objectContaining({ openingCents: 0, balanceCents: 0, label: 'Separate demo savings' }));
      await expect(page.getByRole('article', { name: 'Account ASHA-SAVINGS', exact: true })).toContainText('0.00 units');
    }
    // Probe actual APIs outside the page: expected 404 diagnostics must not hide browser errors.
    const foreignId = customer.id === 'A1001' ? 'A1002' : 'A1001';
    const foreign = await page.request.get(new URL(`/api/v1/accounts/${foreignId}`, accounts.url()).toString(), { headers: { Authorization: `Bearer ${session.token}` } });
    const missing = await page.request.get(new URL('/api/v1/accounts/unknown', accounts.url()).toString(), { headers: { Authorization: `Bearer ${session.token}` } });
    expect(foreign.status()).toBe(404);
    expect(missing.status()).toBe(404);
    expect(await foreign.json()).toEqual(await missing.json());
    const ownedDetail = await page.request.get(new URL(`/api/v1/accounts/${customer.id}`, accounts.url()).toString(), { headers: { Authorization: `Bearer ${session.token}` } });
    expect(ownedDetail.status()).toBe(200);
    expect((await ownedDetail.json()).balanceCents).toBe(customer.balance);
    await page.getByLabel('Search your accounts').fill(foreignId);
    const filteredResponse = page.waitForResponse(response => new URL(response.url()).searchParams.get('q') === foreignId && new URL(response.url()).pathname.endsWith('/accounts'));
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const filtered = await filteredResponse;
    expect(filtered.status()).toBe(200);
    expect(await filtered.json()).toEqual({ items: [], totalBalanceCents: customer.balance });
    await expect(page.getByRole('heading', { name: 'No matching accounts' })).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await expect(page.getByRole('region', { name: 'Owned accounts', exact: true }).getByRole('article')).toHaveCount(customer.count);
    const statusResponse = page.waitForResponse(response => new URL(response.url()).searchParams.get('status') === customer.status && new URL(response.url()).pathname.endsWith('/accounts'));
    await page.getByLabel('Status', { exact: true }).selectOption(customer.status);
    expect((await (await statusResponse).json()).items).toHaveLength(customer.count);
    await expect(page.getByRole('region', { name: 'Owned accounts', exact: true }).getByRole('article')).toHaveCount(customer.count);
    await page.getByRole('link', { name: 'Your profile', exact: true }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('article', { name: /^Account / })).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('a newly registered customer receives an empty owned overview', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  const email = `accounts-${crypto.randomUUID()}@example.com`;
  await page.goto('/');
  await page.getByRole('link', { name: 'Create your profile', exact: true }).click();
  await page.getByLabel('Full name').fill('New account customer');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Create profile', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Profile created');
  await page.getByRole('link', { name: 'Back to Ledger', exact: true }).click();
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const overviewResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/api/v1/accounts'));
  await page.getByRole('link', { name: 'View your accounts', exact: true }).click();
  const overview = await overviewResponse;
  expect(overview.status()).toBe(200);
  expect(await overview.json()).toEqual({ items: [], totalBalanceCents: 0 });
  await expect(page.getByRole('heading', { name: 'Your first account starts here' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Total owned balance' })).toContainText('0.00 units');
  await expect(page.getByRole('region', { name: 'Owned accounts', exact: true }).getByRole('article')).toHaveCount(0);
  expect(errors).toEqual([]);
});
