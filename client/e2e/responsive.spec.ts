import { ACCOUNTS, expect, horizontalOverflow, navigate, settle, signIn, test } from './fixtures';

// The busiest page of each portal: wide tables, chart grids and card rows are where layouts break on small screens.
const PAGES: [string, (typeof ACCOUNTS)[keyof typeof ACCOUNTS], string[]][] = [
  ['Student', ACCOUNTS.student, ['Dashboard', 'Evidence Centre', 'My Progress']],
  ['T&P Officer', ACCOUNTS.tnp, ['Dashboard', 'Student Directory', 'Verification Queue']],
  ['College Admin', ACCOUNTS.collegeAdmin, ['Dashboard', 'Users & Roles', 'Settings & Integrations']],
  ['University Admin', ACCOUNTS.universityAdmin, ['Dashboard', 'Cross-College Analytics']],
  ['Main Admin', ACCOUNTS.mainAdmin, ['Platform Health', 'Colleges & Global Users', 'College Branding', 'Browser Compatibility']],
];

test.describe('Responsive layouts', () => {
  for (const [role, account, pages] of PAGES) {
    test(`${role} pages fit the screen without sideways scrolling`, async ({ page }) => {
      await signIn(page, account);
      for (const label of pages) {
        if (label !== pages[0]) await navigate(page, label);
        else await settle(page);
        const overflow = await horizontalOverflow(page);
        expect(overflow, `"${label}" is ${overflow?.over}px wider than the ${overflow?.width}px screen: ${overflow?.culprits.join(', ')}`).toBeNull();
      }
    });
  }

  test('the top bar and content stay usable at this screen size', async ({ page }) => {
    await signIn(page, ACCOUNTS.student);
    await settle(page);
    const header = page.locator('header');
    const box = (await header.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    // Either the menu button (small screens) or the menu itself (large screens) is reachable.
    const open = page.getByRole('button', { name: 'Open menu' });
    await expect((await open.isVisible()) ? open : page.locator('aside nav button').first()).toBeInViewport();
    // Body text is not shrunk below a readable size by the browser.
    const size = await page.locator('main').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(size).toBeGreaterThanOrEqual(12);
  });

  test('the sign-in page fits the screen', async ({ page }) => {
    await page.goto('/');
    // On phones the form sits below the introduction; it must be reachable by scrolling, not cut off.
    const signIn = page.getByRole('button', { name: 'Sign In', exact: true });
    await signIn.scrollIntoViewIfNeeded();
    await expect(signIn).toBeInViewport();
    expect(await horizontalOverflow(page)).toBeNull();
  });
});
