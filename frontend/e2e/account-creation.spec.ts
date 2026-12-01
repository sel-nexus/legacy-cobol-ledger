/** Exercise new-user empty-to-account creation through the real service and persisted readback. */
import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test(`new customer creates, reloads and funds a private account without duplicate postings at ${viewport.width}px`, async ({ page }) => {
    const errors: string[] = [];
    const expectedHttpErrors: string[] = [];
    page.on('console', message => {
      if (message.type() !== 'error') return;
      const expected = new URL(message.location().url || '/', page.url() || 'http://localhost').pathname === '/api/v1/transactions'
        && /^Failed to load resource: the server responded with a status of 409(?: \(.*\))?$/.test(message.text());
      if (expected) expectedHttpErrors.push(message.text()); else errors.push(message.text());
    });
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize(viewport);
    const email = `creation-${crypto.randomUUID()}@example.com`;
    const name = 'Creation Browser Customer';
    await page.goto('/');
    await page.getByRole('link', { name: 'Create your profile' }).click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill('Creation browser password 123!');
    const registeredPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/register') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Create profile', exact: true }).click();
    // Observe the actual BCrypt-backed request in flight, never a fulfilled/mock response.
    await expect(page.getByRole('status')).toHaveText('Saving your registration…');
    await expect(page.getByRole('button', { name: 'Creating profile…', exact: true })).toBeDisabled();
    await expect(page.locator('form')).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByLabel('Email', { exact: true })).toBeDisabled();
    const registered = await registeredPromise;
    expect(registered.status()).toBe(201);
    const owner = await registered.json();
    await page.getByRole('link', { name: 'Sign in to Ledger', exact: true }).click();
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill('Creation browser password 123!');
    const emptyPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'GET');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const empty = await emptyPromise;
    expect(empty.status()).toBe(200);
    expect((await empty.json()).items).toEqual([]);
    await expect(page.getByRole('heading', { name: 'No accounts yet' })).toBeVisible();
    // Exercise both actual entry links from the empty dashboard, not just visibility.
    await page.getByRole('link', { name: 'Create account', exact: true }).click();
    await expect(page).toHaveURL(/\/accounts\/new$/);
    await expect(page.getByLabel('Account name', { exact: true })).toBeVisible();
    const stillEmptyPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'GET');
    await page.getByRole('link', { name: 'Accounts', exact: true }).click();
    expect((await (await stillEmptyPromise).json()).items).toEqual([]);
    await page.getByRole('link', { name: 'Create your first account' }).click();
    await expect(page).toHaveURL(/\/accounts\/new$/);
    await expect(page.getByRole('link', { name: 'Create account', exact: true })).toBeVisible();
    await page.getByLabel('Account name', { exact: true }).fill('Rainy day reserve');
    const createdPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    const createdResponse = await createdPromise;
    expect(createdResponse.status()).toBe(201);
    expect(createdResponse.request().postDataJSON()).toEqual({ name: 'Rainy day reserve' });
    const created = await createdResponse.json();
    expect(created).toEqual({ id: expect.stringMatching(/^ACC-[0-9a-f-]{36}$/), name: 'Rainy day reserve',
      customerId: owner.id, customerName: owner.name, status: 'ACTIVE', balance: '0.00' });
    await expect(page.getByRole('status')).toContainText('Account created');
    await expect(page.getByRole('status')).toContainText(created.id);
    const readbackPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'GET');
    await page.getByRole('link', { name: 'Go to dashboard' }).click();
    const readback = await readbackPromise;
    expect(readback.status()).toBe(200);
    expect((await readback.json()).items).toEqual([created]);
    const card = page.getByRole('article', { name: created.name });
    await expect(card).toHaveAttribute('aria-labelledby', `account-${created.id}`);
    await expect(card).toContainText(`Account · ****${created.id.slice(-4)}`);
    await expect(card.getByText('0.00', { exact: true })).toBeVisible();
    await expect(card.getByRole('status')).toHaveText('Active');
    const reloadedPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'GET');
    await page.reload();
    expect((await (await reloadedPromise).json()).items).toEqual([created]);
    await expect(page.getByRole('article', { name: created.name })).toHaveAttribute('aria-labelledby', `account-${created.id}`);
    // Continue the new-owner journey through a real deposit and immediately updated read views.
    await page.getByRole('article', { name: created.name }).getByRole('link', { name: `Move money · ${created.name}`, exact: true }).click();
    await expect(page.getByLabel('Account', { exact: true })).toHaveValue(created.id);
    await page.getByLabel('Posting type').selectOption('DEPOSIT');
    await page.getByLabel('Amount', { exact: true }).fill('12.34');
    const reference = `C${crypto.randomUUID().replaceAll('-', '').slice(0, 23)}`;
    await page.getByLabel('Reference', { exact: true }).fill(reference);
    const depositPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/transactions') && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Confirm posting' }).click();
    const depositResponse = await depositPromise;
    expect(depositResponse.status()).toBe(201);
    const intent = depositResponse.request().postDataJSON();
    expect(intent).toEqual({ accountId: created.id, type: 'DEPOSIT', amount: '12.34', reference, requestKey: expect.any(String) });
    const deposited = await depositResponse.json();
    expect(deposited).toMatchObject({ accountId: created.id, type: 'DEPOSIT', amount: '12.34', reference, status: 'SUCCESS', balances: { [created.id]: '12.34' } });
    await expect(page.getByRole('heading', { name: 'Posting confirmed' })).toBeVisible();
    await expect(page.getByRole('status')).toContainText(reference);
    await expect(page.getByRole('status')).toContainText('Account balance: 12.34');
    // Replay the exact request captured from the browser against the real service twice.
    // The success UI disables resubmission; API replay is used rather than fabricating an uncertain response.
    const headers = { Authorization: depositResponse.request().headers()['authorization'] };
    for (let attempt = 0; attempt < 2; attempt++) {
      const replay = await page.request.post('/api/v1/transactions', { headers, data: intent });
      expect(replay.status()).toBe(200);
      expect(await replay.json()).toEqual(deposited);
    }
    const updatedAccountsPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'GET');
    const recentPromise = page.waitForResponse(r => r.url().includes('/api/v1/transactions?') && r.request().method() === 'GET');
    await page.getByRole('link', { name: 'Return to dashboard' }).click();
    const updatedAccounts = await updatedAccountsPromise;
    expect(updatedAccounts.status()).toBe(200);
    expect((await updatedAccounts.json()).items).toEqual([{ ...created, balance: '12.34' }]);
    const recentResponse = await recentPromise;
    expect(recentResponse.status()).toBe(200);
    const recent = await recentResponse.json();
    expect(recent.total).toBe(1);
    expect(recent.items).toMatchObject([{ id: deposited.id, accountId: created.id, reference, amount: '12.34' }]);
    await expect(page.getByRole('article', { name: created.name }).locator('.account-balance')).toHaveText('12.34');
    await expect(page.getByRole('region', { name: 'Recent activity' }).getByText(reference, { exact: true })).toBeVisible();
    const historyPromise = page.waitForResponse(r => r.url().includes('/api/v1/transactions?') && r.request().method() === 'GET');
    await page.getByRole('link', { name: 'View all history', exact: true }).click();
    const historyResponse = await historyPromise;
    expect(historyResponse.status()).toBe(200);
    const history = await historyResponse.json();
    expect(history.total).toBe(1);
    expect(history.items).toEqual(recent.items);
    await expect(page.getByRole('heading', { name: 'Transaction history' })).toBeVisible();
    await expect(page.getByText(reference, { exact: true })).toBeVisible();
    // A new UI intent with the committed reference is a conflict, not a second deposit.
    await page.getByRole('link', { name: 'Move money', exact: true }).click();
    await page.getByLabel('Account', { exact: true }).selectOption(created.id);
    await page.getByLabel('Amount', { exact: true }).fill('12.34');
    await page.getByLabel('Reference', { exact: true }).fill(reference);
    let rejectedIntent: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const duplicatePromise = page.waitForResponse(r => r.url().endsWith('/api/v1/transactions') && r.request().method() === 'POST');
      await page.getByRole('button', { name: 'Confirm posting' }).click();
      const duplicate = await duplicatePromise;
      expect(duplicate.status()).toBe(409);
      const submitted = duplicate.request().postDataJSON();
      expect(submitted).toMatchObject({ accountId: created.id, type: 'DEPOSIT', amount: '12.34', reference });
      expect(submitted.requestKey).not.toBe(intent.requestKey);
      if (attempt === 0) rejectedIntent = submitted; else expect(submitted).toEqual(rejectedIntent);
      const rejection = await duplicate.json();
      expect(rejection.message).toMatch(/reference.*already been used/i);
      await expect(page.getByRole('alert')).toContainText(rejection.message);
      await expect(page.getByRole('heading', { name: 'Posting confirmed' })).toHaveCount(0);
      await expect(page.getByText('Current balance: 12.34 · Active', { exact: true })).toBeVisible();
    }
    const unchangedAccountsPromise = page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'GET');
    const unchangedRecentPromise = page.waitForResponse(r => r.url().includes('/api/v1/transactions?') && r.request().method() === 'GET');
    await page.getByRole('link', { name: 'Return to accounts', exact: true }).click();
    expect((await (await unchangedAccountsPromise).json()).items).toEqual([{ ...created, balance: '12.34' }]);
    expect(await (await unchangedRecentPromise).json()).toEqual(recent);
    await expect(page.getByRole('article', { name: created.name }).locator('.account-balance')).toHaveText('12.34');
    expect(expectedHttpErrors.every(message => /^Failed to load resource: the server responded with a status of 409/.test(message))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}
