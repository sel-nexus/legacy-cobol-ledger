/** Exercise real registration, login, profile verification and revocation on desktop and mobile. */
import { test, expect } from '@playwright/test';

for (const viewport of [{ name: 'desktop', width: 1280, height: 800 }, { name: 'mobile', width: 390, height: 844 }]) {
  test.describe(viewport.name, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('home to signup to private profile to revoked session', async ({ page, request }) => {
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
      page.on('pageerror', error => pageErrors.push(error.message));
      const email = 'session-' + crypto.randomUUID() + '@example.com';
      const name = 'Session Customer ' + viewport.name;
      const password = 'Session password 123!';

      await page.goto('/');
      await page.getByRole('link', { name: 'Create your profile', exact: true }).click();
      await expect(page).toHaveURL(/\/signup$/);
      await page.getByLabel('Name', { exact: true }).fill(name);
      await page.getByLabel('Email', { exact: true }).fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      const registrationPromise = page.waitForResponse(response =>
        response.url().endsWith('/api/v1/auth/register') && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Create profile', exact: true }).click();
      // Observe the actual BCrypt-backed request in flight, never a fulfilled/mock response.
      await expect(page.getByRole('status')).toHaveText('Saving your registration…');
      await expect(page.getByRole('button', { name: 'Creating profile…', exact: true })).toBeDisabled();
      await expect(page.locator('form')).toHaveAttribute('aria-busy', 'true');
      await expect(page.getByLabel('Email', { exact: true })).toBeDisabled();
      const registration = await registrationPromise;
      expect(registration.status()).toBe(201);
      const created = await registration.json();
      expect(created).toMatchObject({ name, email });
      expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(created).not.toHaveProperty('passwordHash');
      await expect(page.getByRole('status')).toContainText(created.email);
      await expect(page.getByRole('status')).toContainText('Registration does not sign you in');
      expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBeNull();

      await page.getByRole('link', { name: 'Sign in to Ledger', exact: true }).click();
      await expect(page).toHaveURL(/\/login$/);
      await page.getByLabel('Email', { exact: true }).fill(email);
      await page.getByLabel('Password', { exact: true }).fill(password);
      const loginPromise = page.waitForResponse(response =>
        response.url().endsWith('/api/v1/auth/login') && response.request().method() === 'POST');
      const profilePromise = page.waitForResponse(response =>
        response.url().endsWith('/api/v1/auth/me') && response.request().method() === 'GET');
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      const login = await loginPromise;
      expect(login.status()).toBe(200);
      const issued = await login.json();
      expect(issued.token).toMatch(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
      expect(issued.user).toEqual(created);
      const profile = await profilePromise;
      expect(profile.status()).toBe(200);
      expect(profile.request().headers()['authorization']).toBe('Bearer ' + issued.token);
      const verified = await profile.json();
      expect(verified).toEqual(created);
      await expect(page).toHaveURL(/\/dashboard$/);
      await expect(page.getByRole('heading', { name: 'Welcome, ' + verified.name + '.' })).toBeVisible();
      await expect(page.getByText(verified.email, { exact: true })).toBeVisible();
      expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBe(issued.token);
      expect(await page.evaluate(() => localStorage.getItem('ledger.session'))).toBeNull();

      // Reload must revalidate the tab token, not manufacture an owner from browser storage.
      const reloadProfilePromise = page.waitForResponse(response =>
        response.url().endsWith('/api/v1/auth/me') && response.request().method() === 'GET');
      await page.reload();
      const revalidated = await reloadProfilePromise;
      expect(revalidated.status()).toBe(200);
      expect(await revalidated.json()).toEqual(created);
      await expect(page.getByRole('heading', { name: 'Welcome, ' + created.name + '.' })).toBeVisible();

      const logoutPromise = page.waitForResponse(response =>
        response.url().endsWith('/api/v1/auth/logout') && response.request().method() === 'POST');
      await page.getByRole('button', { name: 'Sign out', exact: true }).click();
      const logout = await logoutPromise;
      expect(logout.status()).toBe(204);
      expect(logout.request().headers()['authorization']).toBe('Bearer ' + issued.token);
      await expect(page).toHaveURL(/\/login$/);
      expect(await page.evaluate(() => sessionStorage.getItem('ledger.session'))).toBeNull();
      await expect(page.getByText(email, { exact: true })).toHaveCount(0);
      await page.getByRole('link', { name: 'Your profile', exact: true }).click();
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole('heading', { name: 'Your Ledger, privately.' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Your session', exact: true })).toHaveCount(0);

      // APIRequestContext proves the real boundary without expected HTTP failures polluting browser console capture.
      const revoked = await request.get('/api/v1/auth/me', { headers: { Authorization: 'Bearer ' + issued.token } });
      expect(revoked.status()).toBe(401);
      const anonymous = await request.get('/api/v1/auth/me');
      expect(anonymous.status()).toBe(401);
      expect(await revoked.json()).not.toHaveProperty('email');
      expect(await anonymous.json()).not.toHaveProperty('email');
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  });
}
