import { ACCOUNTS, expect, openMenu, signInWithForm, test } from './fixtures';

test.describe('Login and authentication', () => {
  test('Next.js proxies FastAPI and a student can sign in and restore a session', async ({ page, request }) => {
    const health = await request.get('/api/health');
    expect(health.ok()).toBeTruthy();
    expect(await health.json()).toMatchObject({ ok: true, platform: 'CampusProof IQ' });

    await page.goto('/');
    const signIn = page.getByRole('button', { name: 'Sign In', exact: true });
    await expect(signIn).toBeVisible();
    await page.locator('input[type=email]').first().fill(ACCOUNTS.student.email);
    await page.locator('input[type=password]').first().fill(ACCOUNTS.student.password);
    const login = page.waitForResponse((response) => response.url().endsWith('/api/auth/login'));
    await signIn.click();
    expect(await (await login).json()).toMatchObject({ user: { role: 'student' } });
    await expect(page.getByRole('button', { name: ACCOUNTS.student.name, exact: true })).toBeVisible({ timeout: 20_000 });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: ACCOUNTS.student.name, exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(signIn).toHaveCount(0);
  });

  test('the public demo panel shows the shared password and signs in with one click', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Explore the public demo' })).toBeVisible();
    await expect(page.getByText(ACCOUNTS.student.password, { exact: true })).toBeVisible();
    const login = page.waitForResponse((response) => response.url().endsWith('/api/auth/login'));
    await page.getByRole('button', { name: `Sign in as ${ACCOUNTS.student.name}` }).click();
    expect(await (await login).json()).toMatchObject({ user: { role: 'student' } });
    await expect(page.getByRole('button', { name: ACCOUNTS.student.name, exact: true })).toBeVisible({ timeout: 20_000 });
  });

  test('a wrong password leaves the visitor at sign-in', async ({ page }, testInfo) => {
    // An address of its own per browser: failed sign-ins are throttled per account, and real accounts must stay usable.
    await page.goto('/');
    const signIn = page.getByRole('button', { name: 'Sign In', exact: true });
    await expect(signIn).toBeVisible();
    await page.locator('input[type=email]').first().fill(`nobody-${testInfo.project.name}-${testInfo.retry}@example.test`);
    await page.locator('input[type=password]').first().fill('incorrect-password');
    await signIn.click();
    await expect(page.getByText('Invalid email or password.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign Out' })).toHaveCount(0);
  });

  test('signing out ends the session and a reload stays signed out', async ({ page }) => {
    await signInWithForm(page, ACCOUNTS.tnp);
    await openMenu(page);
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('campusproof_token'))).toBeNull();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible();
  });

  test('the API refuses requests without a valid session', async ({ request }) => {
    expect((await request.get('/api/auth/me')).status()).toBe(401);
    expect((await request.get('/api/auth/me', { headers: { Authorization: 'Bearer not-a-token' } })).status()).toBe(401);
    expect((await request.get('/api/main-admin/browser-checks')).status()).toBe(401);
  });
});
