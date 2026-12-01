/** Capture real representative pages and browser evidence without repeating journey specs. */
import { chromium, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

const root = process.env.VISUAL_OUTPUT || 'visual-evidence';
await fs.mkdir(root, { recursive: true });
const sections = [];
let browser;
let failed = false;
try {
  browser = await chromium.launch({ channel: 'chromium' });
  for (const [name, viewport] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }]]) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(process.env.PREVIEW_URL || 'http://127.0.0.1:5173');
      await page.getByRole('link', { name: 'Create your profile', exact: true }).click();
      // A real user validation error, without fabricated backend data or responses.
      await page.getByRole('button', { name: 'Create profile', exact: true }).click();
      await expect(page.getByRole('alert').filter({ hasText: 'Name is required' })).toBeVisible();
      await capture(page, `${name}-error`);
      const email = `visual-${randomUUID()}@example.com`;
      const password = 'Visual customer password 123!';
      await page.getByLabel('Name', { exact: true }).fill('Visual Customer');
      await page.getByLabel('Email', { exact: true }).fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      let registrationObserved = false;
      const registrationRead = page.waitForResponse(r => r.url().endsWith('/api/v1/auth/register') && r.request().method() === 'POST')
        .then(response => { registrationObserved = true; return response; });
      await page.getByRole('button', { name: 'Create profile', exact: true }).click();
      await expect(page.getByRole('status')).toHaveText('Saving your registration…');
      await expect(page.getByRole('button', { name: 'Creating profile…', exact: true })).toBeDisabled();
      expect(registrationObserved, 'Capture starts while the live BCrypt request is pending').toBe(false);
      await capture(page, `${name}-loading`);
      const registration = await registrationRead;
      expect(registration.status()).toBe(201);
      const owner = await registration.json();
      await expect(page.getByRole('status')).toContainText(owner.email);
      await page.getByRole('link', { name: 'Sign in to Ledger', exact: true }).click();
      await capture(page, `${name}-login`);
      await page.getByLabel('Email', { exact: true }).fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      const emptyAccountsRead = accountRead(page);
      const emptyActivityRead = historyRead(page);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      expect((await (await emptyAccountsRead).json()).items).toEqual([]);
      expect((await (await emptyActivityRead).json()).items).toEqual([]);
      await expect(page.getByRole('heading', { name: 'No accounts yet', exact: true })).toBeVisible();
      await expect(page.getByText('No activity yet. Successful money movements will appear here.', { exact: true })).toBeVisible();
      await capture(page, `${name}-empty`);
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      await expect(page).toHaveURL(/\/login$/);
      await page.getByLabel('Email', { exact: true }).fill(process.env.DEMO_EMAIL || 'demo@ledger.example');
      await page.getByLabel('Password', { exact: true }).fill(process.env.DEMO_PASSWORD || 'LedgerDemo!2026');
      const accountsRead = accountRead(page);
      const recentRead = historyRead(page);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      const accountsResponse = await accountsRead;
      expect(accountsResponse.status()).toBe(200);
      const accounts = (await accountsResponse.json()).items;
      const recentResponse = await recentRead;
      expect(recentResponse.status()).toBe(200);
      const recent = await recentResponse.json();
      await expect(page.getByRole('heading', { name: 'Balance, in perspective.', exact: true })).toBeVisible();
      await expect(page.getByRole('article')).toHaveCount(accounts.length);
      for (const account of accounts) {
        await expect(page.locator(`article[aria-labelledby="account-${account.id}"]`).locator('.account-balance')).toHaveText(account.balance);
      }
      if (recent.items.length) await expect(page.getByRole('region', { name: 'Recent activity' }).getByText(recent.items[0].reference, { exact: true })).toBeVisible();
      await capture(page, `${name}-dashboard`);
      const journalRead = historyRead(page);
      await page.getByRole('link', { name: 'History', exact: true }).click();
      const journalResponse = await journalRead;
      expect(journalResponse.status()).toBe(200);
      const journal = await journalResponse.json();
      await expect(page.getByRole('heading', { name: 'Transaction history', exact: true })).toBeVisible();
      if (journal.items.length) await expect(page.getByText(journal.items[0].reference, { exact: true })).toBeVisible();
      else await expect(page.getByRole('heading', { name: 'No transactions yet', exact: true })).toBeVisible();
      await capture(page, `${name}-history`);
      expect(errors).toEqual([]);
    } catch (error) {
      failed = true;
      sections.push(`${name} FAILURE: ${error.stack || error}\nBrowser errors: ${JSON.stringify(errors)}`);
      try { await capture(page, `${name}-partial-failure`); }
      catch (captureError) { sections.push(`Partial capture failed: ${captureError.stack || captureError}`); }
    } finally {
      await fs.writeFile(`${root}/preflight.txt`, sections.join('\n\n'), 'utf8');
      await page.close();
    }
  }
} catch (error) {
  failed = true;
  sections.push(`PREFLIGHT FAILURE: ${error.stack || error}`);
} finally {
  // Persist all available evidence even if launch, a selector or screenshot fails.
  await fs.writeFile(`${root}/preflight.txt`, sections.join('\n\n'), 'utf8');
  if (browser) await browser.close();
}
if (failed) process.exitCode = 1;

function accountRead(page) {
  return page.waitForResponse(r => r.url().endsWith('/api/v1/accounts') && r.request().method() === 'GET');
}
function historyRead(page) {
  return page.waitForResponse(r => r.url().includes('/api/v1/transactions?') && r.request().method() === 'GET');
}
/** Save accessible structure, computed style, HTML and screenshot concurrently for transient states. */
async function capture(page, name) {
  const [accessible, styles, html] = await Promise.all([
    page.locator('body').ariaSnapshot(),
    page.evaluate(() => ({ font: getComputedStyle(document.body).fontFamily, color: getComputedStyle(document.body).color, background: getComputedStyle(document.body).backgroundColor, width: innerWidth, scrollWidth: document.documentElement.scrollWidth })),
    page.content(),
    page.screenshot({ path: `${root}/${name}.png`, fullPage: true, animations: 'disabled' }),
  ]);
  sections.push(`${name}\nAccessibility:\n${accessible}\nStyles:\n${JSON.stringify(styles)}\nHTML:\n${html}`);
  await fs.writeFile(`${root}/preflight.txt`, sections.join('\n\n'), 'utf8');
}
