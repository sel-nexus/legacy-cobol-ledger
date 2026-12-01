/** Exercise new-user empty-to-account creation through the real service and persisted readback. */
import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test(`new customer creates a private zero account and reloads it at ${viewport.width}px`, async ({ page }) => {
    const errors: string[] = [];
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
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
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  });
}
