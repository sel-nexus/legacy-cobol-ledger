/** Verify the real browser-to-backend health seam; run after the parent configures servers. */
import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`public readiness displays actual health at ${viewport.width}px`, async ({ page }) => {
    const errors: string[] = [];
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize(viewport);
    const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === '/api/health'
      && response.request().method() === 'GET');
    await page.goto('/status');
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    const health = await response.json();
    expect(health).toEqual({ status: 'UP' });
    await expect(page.getByRole('heading', { name: 'Service is available' })).toBeVisible();
    await expect(page.getByText(health.status, { exact: true })).toBeVisible();
    const retryResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/health'
      && response.request().method() === 'GET');
    await page.getByRole('button', { name: 'Check again' }).click();
    expect((await retryResponse).status()).toBe(200);
    await expect(page.getByText(health.status, { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`availability-${viewport.width}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
}
