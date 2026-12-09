import { ACCOUNTS, expect, navigate, openMenu, signIn, test } from './fixtures';

test.describe('Forms and buttons', () => {
  test('a student raises a support ticket and sees it listed', async ({ page }, testInfo) => {
    await signIn(page, ACCOUNTS.student);
    await openMenu(page);
    await page.getByRole('button', { name: 'Help & Support' }).click();
    const dialog = page.getByRole('dialog', { name: 'Help and support' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'New ticket' }).click();
    const subject = `Browser check ${testInfo.project.name} ${Date.now()}`;
    await dialog.getByLabel('Subject').fill(subject);
    await dialog.getByLabel('Description').fill('Raised by the automated cross-browser checks to exercise the support form.');
    await dialog.getByLabel('Category').selectOption({ index: 1 });
    await dialog.getByRole('button', { name: 'Submit ticket' }).click();
    await expect(dialog.getByText(subject)).toBeVisible();
  });

  test('changing the password with a wrong current password shows an error and keeps the session', async ({ page }) => {
    await signIn(page, ACCOUNTS.mentor);
    await openMenu(page);
    await page.getByRole('button', { name: 'Portal Settings (Password)' }).click();
    await page.getByPlaceholder('Current Password').fill('not-my-password');
    await page.getByPlaceholder('New Password (min 6 characters)').fill('NewPass@123');
    await page.getByPlaceholder('Confirm New Password').fill('NewPass@123');
    await page.locator('form').filter({ has: page.getByPlaceholder('Current Password') }).locator('button[type=submit]').click();
    await expect(page.getByText(/incorrect|invalid|wrong/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign Out' })).toBeAttached();
  });

  test('the onboarding form rejects an invalid college code before sending it', async ({ page }) => {
    await signIn(page, ACCOUNTS.mainAdmin);
    await navigate(page, 'Colleges & Global Users');
    const form = page.locator('form').filter({ has: page.getByPlaceholder('College name') });
    await form.getByPlaceholder('College name').fill('Browser Check Institute');
    await form.getByPlaceholder('Code (e.g. VJTI)').fill('bad code!');
    let sent = false;
    page.on('request', (r) => {
      if (r.url().endsWith('/api/main-admin/colleges') && r.method() === 'POST') sent = true;
    });
    await form.getByRole('button', { name: 'Onboard college' }).click();
    expect(await form.getByPlaceholder('Code (e.g. VJTI)').evaluate((el: HTMLInputElement) => el.validity.patternMismatch)).toBe(true);
    expect(sent).toBe(false);
  });

  test('buttons give feedback: a support ticket filter toggles on and off', async ({ page }) => {
    await signIn(page, ACCOUNTS.mainAdmin);
    await navigate(page, 'Support Tickets');
    const open = page.locator('main button').filter({ hasText: /^Open/ }).first();
    await open.click();
    await expect(open).toHaveClass(/bg-brand/);
    await open.click();
    await expect(open).not.toHaveClass(/bg-brand /);
  });
});
