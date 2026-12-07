import { expect, test } from '@playwright/test';

test('Next.js proxies FastAPI and a student can sign in and restore a session', async ({ page, request }) => {
  const health = await request.get('/api/health');
  expect(health.ok()).toBeTruthy();
  expect(await health.json()).toMatchObject({ ok: true, platform: 'CampusProof IQ' });

  await page.goto('/');
  const signIn = page.getByRole('button', { name: 'Sign In', exact: true });
  await expect(signIn).toBeVisible();
  await page.locator('input[type=email]').first().fill('rahul.sharma@vppcoe.edu');
  await page.locator('input[type=password]').first().fill('Student@123');
  const login = page.waitForResponse(response => response.url().endsWith('/api/auth/login'));
  await signIn.click();
  expect(await (await login).json()).toMatchObject({ user: { role: 'student' } });
  await expect(page.getByRole('button', { name: 'Rahul Sharma', exact: true })).toBeVisible({ timeout: 20_000 });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'Rahul Sharma', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(signIn).toHaveCount(0);
});

test('a wrong password leaves the visitor at sign-in', async ({ page }) => {
  await page.goto('/');
  const signIn = page.getByRole('button', { name: 'Sign In', exact: true });
  await expect(signIn).toBeVisible();
  await page.locator('input[type=email]').first().fill('rahul.sharma@vppcoe.edu');
  await page.locator('input[type=password]').first().fill('incorrect-password');
  await signIn.click();
  await expect(page.getByText('Invalid email or password.')).toBeVisible();
});
