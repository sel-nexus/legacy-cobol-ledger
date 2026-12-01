/** Verify live history, account detail and immediate posting activity on desktop and mobile. */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { HistoryPage, Account } from '../src/types';

for (const mobile of [false, true]) {
  test(`history journey ${mobile ? 'mobile' : 'desktop'}`, async ({ page }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const errors: string[] = [];
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/');
    await page.getByRole('link', { name: 'Sign in', exact: true }).first().click();
    await page.getByLabel('Email', { exact: true }).fill(process.env.DEMO_EMAIL ?? 'demo@ledger.example');
    await page.getByLabel('Password', { exact: true }).fill(process.env.DEMO_PASSWORD ?? 'LedgerDemo!2026');
    const accountsRead = page.waitForResponse(response => response.url().includes('/api/v1/accounts') && response.request().method() === 'GET');
    const recentRead = page.waitForResponse(response => response.url().includes('/api/v1/transactions?') && response.request().method() === 'GET');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const accounts = (await (await accountsRead).json()).items as Account[];
    const recent = await (await recentRead).json() as HistoryPage;
    expect(recent.size).toBe(5);
    expect(recent.items.length).toBe(Math.min(5, recent.total));
    expect(recent.total).toBeGreaterThan(0);
    const recentRegion = page.getByRole('region', { name: 'Recent activity' });
    await expect(recentRegion.getByRole('row')).toHaveCount(recent.items.length + 1);
    await expect(recentRegion.getByText(recent.items[0].reference, { exact: true })).toBeVisible();

    /** Await actual history responses triggered only by visible navigation or controls. */
    async function historyRead(action: () => Promise<unknown>, fixedAccountId?: string): Promise<HistoryPage> {
      const read = page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.pathname === '/api/v1/transactions' && response.request().method() === 'GET' &&
          (fixedAccountId === undefined || url.searchParams.get('accountId') === fixedAccountId);
      });
      await action();
      const response = await read;
      expect(response.status()).toBe(200);
      return await response.json() as HistoryPage;
    }
    let history = await historyRead(() => page.getByRole('link', { name: 'View all history', exact: true }).click());
    expect(history.total).toBeGreaterThanOrEqual(recent.total);
    await expect(page.getByRole('heading', { name: 'Transaction history' })).toBeVisible();
    const first = history.items[0];
    await expect(page.getByText(first.reference, { exact: true })).toBeVisible();
    await page.getByLabel('Search history', { exact: true }).fill(first.reference);
    history = await historyRead(() => page.getByRole('button', { name: 'Search history', exact: true }).click());
    expect(history.items.map(item => item.reference)).toEqual([first.reference]);
    history = await historyRead(() => page.getByLabel('Transaction type').selectOption(first.type));
    expect(history.total).toBe(1);
    await page.getByLabel('Account ID').fill(first.accountId);
    history = await historyRead(() => page.getByRole('button', { name: 'Search history', exact: true }).click());
    expect(history.items[0]).toEqual(first);
    await expect(page.getByText('Success', { exact: true })).toBeVisible();
    await page.getByLabel('Search history', { exact: true }).fill(`NONE${randomUUID().replaceAll('-', '').slice(0, 20)}`);
    history = await historyRead(() => page.getByRole('button', { name: 'Search history', exact: true }).click());
    expect(history.total).toBe(0);
    await expect(page.getByText('No matching transactions', { exact: true })).toBeVisible();
    history = await historyRead(() => page.getByRole('button', { name: 'Clear history filters' }).click());
    if (mobile) {
      const region = page.getByRole('region', { name: 'Transaction activity' });
      await expect(region).toHaveAttribute('tabindex', '0');
      expect(await region.evaluate(element => element.scrollWidth > element.clientWidth && getComputedStyle(element).overflowX === 'auto')).toBe(true);
      await region.evaluate(element => { element.scrollLeft = element.scrollWidth; });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.getByRole('button', { name: 'Clear history filters' }).scrollIntoViewIfNeeded();
      await expect(page.getByRole('button', { name: 'Clear history filters' })).toBeInViewport();
    }
    history = await historyRead(() => page.getByLabel('Rows per page').fill('1'));
    expect(history.size).toBe(1);
    history = await historyRead(() => page.getByRole('button', { name: 'Next page' }).click());
    expect(history.page).toBe(1);
    await expect(page).toHaveURL(/page=1/);
    history = await historyRead(() => page.getByRole('button', { name: 'Previous page' }).click());
    expect(history.page).toBe(0);

    await page.getByRole('link', { name: 'Accounts', exact: true }).click();
    const owned = accounts.find(account => account.id === 'A1001')!;
    expect(owned).toBeTruthy();
    history = await historyRead(() => page.getByRole('link', { name: owned.name, exact: true }).click(), owned.id);
    await expect(page.getByRole('heading', { name: owned.name, exact: true })).toBeVisible();
    await expect(page.getByText('Current balance', { exact: true })).toBeVisible();
    expect(history.items.every(item => item.accountId === owned.id || item.destinationId === owned.id)).toBe(true);
    await expect(page.getByLabel('Account ID')).toHaveCount(0);
    await page.getByRole('link', { name: `Move money · ${owned.name}`, exact: true }).click();
    await expect(page.getByLabel('Account', { exact: true })).toHaveValue(owned.id);
    await page.getByLabel('Posting type').selectOption('DEPOSIT');
    await page.getByLabel('Amount', { exact: true }).fill('0.01');
    const reference = `H${randomUUID().replaceAll('-', '').slice(0,23)}`;
    await page.getByLabel('Reference', { exact: true }).fill(reference);
    const postingRead = page.waitForResponse(response => response.url().endsWith('/api/v1/transactions') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Confirm posting' }).click();
    const postingResponse = await postingRead;
    expect(postingResponse.status()).toBe(201);
    const posted = await postingResponse.json();
    expect(posted).toMatchObject({ reference, status: 'SUCCESS', amount: '0.01', accountId: owned.id });
    await expect(page.getByText('Posting confirmed', { exact: true })).toBeVisible();
    const updated = await historyRead(() => page.getByRole('link', { name: 'Return to dashboard' }).click());
    expect(updated.size).toBe(5);
    expect(updated.items[0].reference).toBe(reference);
    await expect(page.getByRole('region', { name: 'Recent activity' }).getByText(reference, { exact: true })).toBeVisible();
    await expect(page.getByRole('article', { name: owned.name }).locator('.account-balance')).toHaveText(posted.balances[owned.id]);
    history = await historyRead(() => page.getByRole('link', { name: 'History', exact: true }).click());
    expect(history.items[0].reference).toBe(reference);
    await expect(page.getByText(reference, { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
