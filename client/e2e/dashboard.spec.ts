import { ACCOUNTS, expect, settle, signIn, test } from './fixtures';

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

test.describe('Dashboard loading', () => {
  for (const [role, account] of ROLES) {
    test(`${role} dashboard loads with data and no error`, async ({ page }) => {
      const started = Date.now();
      await signIn(page, account);
      await settle(page);
      const main = page.locator('main');
      await expect(main).toBeVisible();
      await expect(main.getByRole('alert')).toHaveCount(0);
      // Real content, not just a frame: some text beyond a heading.
      expect((await main.innerText()).trim().length).toBeGreaterThan(80);
      test.info().annotations.push({ type: 'load-ms', description: String(Date.now() - started) });
    });
  }
});
