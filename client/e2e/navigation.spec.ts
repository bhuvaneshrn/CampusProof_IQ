import { ACCOUNTS, expect, openMenu, settle, signIn, test } from './fixtures';

test.describe('Navigation and menus', () => {
  for (const [role, account] of [
    ['Student', ACCOUNTS.student],
    ['T&P Officer', ACCOUNTS.tnp],
    ['College Admin', ACCOUNTS.collegeAdmin],
    ['Main Admin', ACCOUNTS.mainAdmin],
  ] as const) {
    test(`${role}: every menu item opens its page and is marked current`, async ({ page }) => {
      test.slow(); // walks every page of the portal (up to 17), opening the drawer each time on small screens
      await signIn(page, account);
      const labels = (await (await openMenu(page)).allInnerTexts()).map((t) => t.trim()).filter(Boolean);
      expect(labels.length).toBeGreaterThan(2);
      for (const label of labels) {
        const item = (await openMenu(page)).filter({ hasText: label }).first();
        await item.click();
        await expect(page.locator('header').getByText(label, { exact: true })).toBeVisible();
        await expect(page.locator('aside nav [aria-current="page"]')).toHaveText(label);
        await expect(page.locator('main')).toBeVisible();
        await settle(page);
        await expect(page.locator('main').getByRole('alert'), `error on "${label}"`).toHaveCount(0);
      }
    });
  }

  test('the menu drawer opens and closes on small screens, and stays open on large ones', async ({ page, isMobile }) => {
    await signIn(page, ACCOUNTS.student);
    const open = page.getByRole('button', { name: 'Open menu' });
    const firstItem = page.locator('aside nav button').first();
    if (await open.isVisible()) {
      await expect(firstItem).not.toBeInViewport();
      await open.click();
      await expect(firstItem).toBeInViewport();
      await page.getByRole('button', { name: 'Close menu' }).click();
      await expect(firstItem).not.toBeInViewport();
      // Tapping outside the drawer closes it too.
      await open.click();
      await expect(firstItem).toBeInViewport();
      const box = page.viewportSize()!;
      await page.mouse.click(box.width - 10, box.height / 2);
      await expect(firstItem).not.toBeInViewport();
    } else {
      expect(isMobile).toBeFalsy();
      await expect(firstItem).toBeInViewport();
    }
  });

  test('the notifications menu opens from the top bar', async ({ page }) => {
    await signIn(page, ACCOUNTS.student);
    const toggle = page.locator('header').getByRole('button', { name: 'Notifications' });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#header-notifications')).toBeVisible();
  });
});
