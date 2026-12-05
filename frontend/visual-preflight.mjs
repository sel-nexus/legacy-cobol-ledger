/** Capture representative rendered states without replacing journey tests. */
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
const base = process.env.VISUAL_BASE_URL || 'http://127.0.0.1:5173';
const output = process.env.VISUAL_OUTPUT || 'visual-evidence';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'chromium' });
try {
  for (const [name, viewport] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }]]) {
    const page = await browser.newPage({ viewport });
    const capture = async state => {
      await page.evaluate(async () => { await document.fonts.ready; });
      const fonts = await page.evaluate(() => Array.from(document.fonts).map(font => ({ family: font.family, status: font.status })));
      await page.screenshot({ path: `${output}/${name}-${state}.png`, fullPage: true });
      const tree = page.accessibility?.snapshot ? await page.accessibility.snapshot() : await page.locator('body').ariaSnapshot();
      const styles = await page.evaluate(() => {
        const body = getComputedStyle(document.body);
        return { font: body.fontFamily, background: body.backgroundColor, color: body.color, width: document.documentElement.scrollWidth, viewport: innerWidth };
      });
      await writeFile(`${output}/${name}-${state}.txt`, JSON.stringify({ tree, styles, fonts, noHorizontalOverflow: styles.width <= styles.viewport }, null, 2) + '\n' + await page.content());
    };
    await page.goto(base);
    await page.getByRole('link', { name: /^Sign in$/ }).click();
    await capture('login');
    await page.getByLabel('Email').fill('asha@example.com');
    await page.getByLabel('Password').fill(process.env.DEMO_PASSWORD || 'LedgerDemo!2026');
    let release;
    let entered;
    const pending = new Promise(resolve => { entered = resolve; });
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/v1/auth/login', async route => {
      entered();
      await gate;
      await route.continue();
    });
    await page.getByRole('button', { name: /^Sign in$/ }).click();
    await pending;
    const loginResponse = page.waitForResponse(response => response.url().endsWith('/auth/login'));
    try {
      await page.locator('form[aria-busy="true"]').waitFor();
      await capture('loading');
    } finally {
      release();
    }
    const loggedIn = await loginResponse;
    if (loggedIn.status() !== 200) throw new Error(`Visual login failed: ${loggedIn.status()} ${await loggedIn.text()}`);
    await page.unroute('**/api/v1/auth/login');
    await page.getByRole('link', { name: /accounts/i }).first().click();
    await page.getByRole('heading', { name: 'Account overview' }).waitFor();
    await page.getByRole('article', { name: 'Account A1001', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.activity')?.getAttribute('aria-busy') === 'false');
    await capture('dashboard');
    await page.getByLabel('Search your accounts').fill('no-such-visual-account');
    await page.getByRole('button', { name: /^Search$/ }).first().click();
    await page.getByRole('heading', { name: 'No matching accounts' }).waitFor();
    await capture('empty');
    await page.getByRole('button', { name: 'Clear filters' }).click();
    await page.getByRole('article', { name: 'Account A1001', exact: true }).waitFor();
    await page.getByRole('link', { name: /view details/i }).first().click();
    await page.getByRole('region', { name: 'Account statement', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelector('.activity')?.getAttribute('aria-busy') === 'false');
    await page.getByText('SEED-001', { exact: true }).waitFor();
    await capture('statement');
    await page.getByRole('link', { name: /deposit.*withdraw/i }).first().click();
    await page.getByLabel('Amount').fill('0');
    await page.getByRole('button', { name: 'Post movement', exact: true }).click();
    await page.getByRole('alert').first().waitFor();
    await capture('error');
    await page.close();
  }
} finally {
  await browser.close();
}
