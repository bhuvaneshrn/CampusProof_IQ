import { ACCOUNTS, expect, openMenu, settle, signIn, test } from './fixtures';

/**
 * Opens every page of every portal and fails on any browser console error or uncaught exception. The fixture in
 * fixtures.ts records them for every test; here they are the assertion.
 */
const ROLES: [string, (typeof ACCOUNTS)[keyof typeof ACCOUNTS]][] = [
  ['Student', ACCOUNTS.student],
  ['T&P Officer', ACCOUNTS.tnp],
  ['College Admin', ACCOUNTS.collegeAdmin],
  ['University Admin', ACCOUNTS.universityAdmin],
  ['Main Admin', ACCOUNTS.mainAdmin],
  ['Department Coordinator', ACCOUNTS.dept],
  ['Mentor', ACCOUNTS.mentor],
  ['Recruiter', ACCOUNTS.recruiter],
];

test.describe('Browser console errors', () => {
  test('the sign-in page loads without console errors', async ({ page, consoleErrors }) => {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible();
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    expect(consoleErrors).toEqual([]);
  });

  for (const [role, account] of ROLES) {
    test(`${role}: every page opens without console errors`, async ({ page, consoleErrors }) => {
      test.slow(); // walks every page of the portal (up to 17), opening the drawer each time on small screens
      await signIn(page, account);
      const labels = (await (await openMenu(page)).allInnerTexts()).map((t) => t.trim()).filter(Boolean);
      const byPage: Record<string, string[]> = {};
      for (const label of labels) {
        const before = consoleErrors.length;
        await (await openMenu(page)).filter({ hasText: label }).first().click();
        await expect(page.locator('header').getByText(label, { exact: true })).toBeVisible();
        await settle(page);
        if (consoleErrors.length > before) byPage[label] = consoleErrors.slice(before);
      }
      expect(byPage, 'console errors by page').toEqual({});
    });
  }
});
