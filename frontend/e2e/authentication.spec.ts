/** Verify real server-issued identity, tab persistence and PostgreSQL session revocation. */
import { test, expect } from '@playwright/test';

test('registers through navigation, signs in, restores identity and revokes the server session', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  const email = `auth-${crypto.randomUUID()}@example.com`;
  const password = 'safe-password-123';

  await page.goto('/');
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await page.getByRole('link', { name: 'Create your profile', exact: true }).click();
  await page.getByLabel('Full name').fill('Authentication journey');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  const registered = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/register') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Create profile', exact: true }).click();
  const registration = await registered;
  expect(registration.status()).toBe(201);
  const identity = await registration.json();
  expect(identity.id).toMatch(/^[0-9a-f-]{36}$/);
  expect(identity.name).toBe('Authentication journey');
  expect(identity.email).toBe(email);
  await expect(page.getByRole('status')).toContainText(`Profile created for ${identity.name} (${identity.email}).`);
  expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBeNull();

  await page.getByRole('link', { name: 'Back to Ledger', exact: true }).click();
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill(email.toUpperCase());
  await page.getByLabel('Password', { exact: true }).fill(password);
  let releaseLogin!: () => void;
  let loginIntercepted!: () => void;
  const loginGate = new Promise<void>(resolve => { releaseLogin = resolve; });
  const loginPending = new Promise<void>(resolve => { loginIntercepted = resolve; });
  await page.route('**/api/v1/auth/login', async route => {
    loginIntercepted();
    await loginGate;
    await route.continue();
  }, { times: 1 });
  const signedIn = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/login') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await loginPending;
  try {
    await expect(page.locator('form')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('button', { name: 'Signing in…', exact: true })).toBeDisabled();
    await expect(page.getByLabel('Email', { exact: true })).toBeDisabled();
    await expect(page.getByLabel('Password', { exact: true })).toBeDisabled();
    await expect(page.getByRole('status')).toHaveText('Checking your credentials securely…');
    expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBeNull();
  } finally { releaseLogin(); }
  const login = await signedIn;
  expect(login.status()).toBe(200);
  const session = await login.json();
  expect(session.user).toEqual(identity);
  expect(typeof session.token).toBe('string');
  expect(session.token.length).toBeGreaterThan(20);
  expect(Date.parse(session.expiresAt)).toBeGreaterThan(Date.now());
  await expect(page).toHaveURL(/\/session$/);
  await expect(page.getByRole('heading', { name: `Welcome, ${identity.name}.`, exact: true })).toBeVisible();
  await expect(page.getByText(`Signed in as ${identity.email}.`, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBe(session.token);
  expect(await page.evaluate(() => localStorage.getItem('ledger.session'))).toBeNull();

  await page.getByRole('link', { name: 'Ledger', exact: true }).click();
  await expect(page).toHaveURL(/\/session$/);
  const restored = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/me') && response.request().method() === 'GET');
  await page.reload();
  const me = await restored;
  expect(me.status()).toBe(200);
  expect(await me.json()).toEqual(identity);
  expect(me.request().headers().authorization).toBe(`Bearer ${session.token}`);
  await expect(page.getByRole('heading', { name: `Welcome, ${identity.name}.`, exact: true })).toBeVisible();
  await expect(page.getByText(`Signed in as ${identity.email}.`, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBe(session.token);

  const revoked = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/logout') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  const logout = await revoked;
  expect(logout.status()).toBe(204);
  expect(logout.request().headers().authorization).toBe(`Bearer ${session.token}`);
  await expect(page).toHaveURL(/\/login$/);
  expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBeNull();
  await expect(page.getByText(`Signed in as ${identity.email}.`, { exact: true })).toHaveCount(0);

  // Probe the real protected endpoint outside the page to prove server revocation,
  // without generating an expected HTTP-error console message in the browser.
  const denied = await page.request.get(new URL('/api/v1/auth/me', logout.url()).toString(), {
    headers: { Authorization: `Bearer ${session.token}` },
  });
  expect(denied.status()).toBe(401);
  const denial = await denied.json();
  expect(denial).toEqual(expect.objectContaining({ code: expect.any(String), message: expect.any(String), fields: expect.any(Object) }));
  expect(denial).not.toHaveProperty('email');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome back.', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Ledger', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('rejects invalid credentials through the real login API without storing identity', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    // As in registration.spec, exclude only Chromium's expected HTTP status
    // diagnostic for the explicitly asserted rejection, not application errors.
    const expectedDenial = [ 'Failed to load resource: the server responded with a status of 401 (Unauthorized)', 'Failed to load resource: the server responded with a status of 401 ()' ].includes(message.text())
      && message.location().url.endsWith('/api/v1/auth/login');
    if (message.type() === 'error' && !expectedDenial) errors.push(message.text());
  });
  const email = `missing-auth-${crypto.randomUUID()}@example.com`;
  await page.goto('/');
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill('incorrect-password-123');
  const rejected = page.waitForResponse(response => response.url().endsWith('/api/v1/auth/login') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const response = await rejected;
  expect(response.status()).toBe(401);
  const rejection = await response.json();
  expect(rejection.code).toEqual(expect.any(String));
  expect(rejection.message).toEqual(expect.any(String));
  expect(rejection).not.toHaveProperty('token');
  await expect(page.getByRole('alert')).toHaveText(rejection.message);
  await expect(page).toHaveURL(/\/login$/);
  expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBeNull();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeEnabled();
  await expect(page.getByLabel('Email', { exact: true })).toHaveValue(email);
  await page.getByLabel('Password', { exact: true }).fill('corrected-password-123');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('link', { name: 'Ledger', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('blocks invalid login fields with accessible corrections before submission', async ({ page }) => {
  const errors: string[] = [];
  const loginRequests: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.url().endsWith('/api/v1/auth/login')) loginRequests.push(request.url());
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Email', { exact: true })).toHaveAttribute('aria-describedby', 'email-error');
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('aria-describedby', 'password-error');
  await expect(page.getByRole('alert')).toHaveCount(2);
  await page.getByLabel('Email', { exact: true }).fill('not-an-email');
  await page.getByLabel('Password', { exact: true }).fill('short');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('Email', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('Enter a valid email address of at most 254 characters.', { exact: true })).toBeVisible();
  await expect(page.getByText('Use 12–72 characters.', { exact: true })).toBeVisible();
  expect(loginRequests).toEqual([]);
  expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBeNull();
  expect(errors).toEqual([]);
});

test('redirects a fresh anonymous dashboard visit without exposing personal UI or successful personal responses', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const errors: string[] = [];
  const personalResponses: string[] = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    if (response.ok() && /^\/api\/v1\/(?:auth\/me|accounts(?:\/|$)|transactions(?:\/|$)|transfers(?:\/|$))/.test(new URL(response.url()).pathname)) {
      personalResponses.push(response.url());
    }
  });
  try {
    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'Welcome back.', exact: true })).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBeNull();
    await expect(page.getByRole('article', { name: /^Account / })).toHaveCount(0);
    await expect(page.getByRole('article', { name: /^Journal / })).toHaveCount(0);
    for (const name of ['Account snapshot', 'Recent activity', 'Account statement']) {
      await expect(page.getByRole('region', { name, exact: true })).toHaveCount(0);
    }
    for (const label of ['Account label', 'Account', 'From account', 'To account', 'Amount in units', 'Reference']) {
      await expect(page.getByLabel(label, { exact: true })).toHaveCount(0);
    }
    await expect(page.getByRole('heading', { name: 'Account overview', exact: true })).toHaveCount(0);
    expect(personalResponses).toEqual([]);
    expect(errors).toEqual([]);
  } finally { await context.close(); }
});
