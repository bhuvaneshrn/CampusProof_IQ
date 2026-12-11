import type { Page } from '@playwright/test';
import { ACCOUNTS, BRANDS, expect, isolatedCollegeAdmin, navigate, openMenu, settle, signIn, test } from './fixtures';

const platformMenuColor = (page: Page) => page.evaluate(() => {
  const probe = document.createElement('span');
  probe.style.backgroundColor = 'var(--primary)';
  document.body.appendChild(probe);
  const color = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return color;
});

const activeMenuColor = async (page: Page) => {
  const item = (await openMenu(page)).and(page.locator('[aria-current="page"]'));
  const color = await item.evaluate((el) => getComputedStyle(el).backgroundColor);
  if (await page.getByRole('button', { name: 'Close menu' }).isVisible()) await page.getByRole('button', { name: 'Close menu' }).click();
  return color;
};

/**
 * The colours the browser actually paints for chart bars. Recharts sets fills as SVG attributes: either a brand
 * variable directly, or a gradient whose stops use one, in which case the stop colours are what is painted.
 */
const barFills = (page: Page) =>
  page.locator('main .recharts-bar-rectangle path').evaluateAll((els) =>
    Array.from(
      new Set(
        els.flatMap((el) => {
          const fill = getComputedStyle(el).fill;
          const ref = /url\(["']?#([^"')]+)["']?\)/.exec(fill);
          if (!ref) return [fill];
          const stops = document.getElementById(ref[1])?.querySelectorAll('stop') ?? [];
          return Array.from(stops, (stop) => getComputedStyle(stop).stopColor);
        }),
      ),
    ),
  );

test.describe('College branding', () => {
  test('each college portal is drawn in its own colours: menu, buttons, header and charts', async ({ page }) => {
    await signIn(page, ACCOUNTS.tnp); // college A
    await settle(page);
    await expect.poll(() => activeMenuColor(page)).toBe(BRANDS['EXAMPLE-A'].rgb);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--brand').trim())).toBe(BRANDS['EXAMPLE-A'].primaryColor);
    // The top bar's edge is the primary at 40%. Browsers serialise mixed colours differently (rgba, oklab, color()),
    // so compare with a probe element given the expected colour directly.
    expect(
      await page.locator('header').evaluate((el, hex) => {
        const probe = document.createElement('div');
        probe.style.borderBottomColor = `color-mix(in oklab, ${hex} 40%, transparent)`;
        document.body.appendChild(probe);
        const expected = getComputedStyle(probe).borderBottomColor;
        probe.remove();
        return getComputedStyle(el).borderBottomColor === expected;
      }, BRANDS['EXAMPLE-A'].primaryColor),
    ).toBe(true);
    await expect.poll(() => barFills(page)).toContain(BRANDS['EXAMPLE-A'].rgb);
    // Filled buttons anywhere in the portal use the college colour too.
    await navigate(page, 'NAAC / NIRF Exports');
    const button = page.getByRole('button', { name: /Export NAAC\/NIRF PDF/ });
    await expect(button).toHaveCSS('background-color', 'rgb(15, 118, 110)'); // college A's accent
  });

  test('signing out and into another college switches to that college’s branding', async ({ page }) => {
    await signIn(page, ACCOUNTS.tnp);
    await expect.poll(() => activeMenuColor(page)).toBe(BRANDS['EXAMPLE-A'].rgb);
    await openMenu(page);
    await page.getByRole('button', { name: 'Sign Out' }).click();
    await expect(page.getByRole('button', { name: 'Sign In', exact: true })).toBeVisible();
    // Signed out, the platform look returns: no college colours leak onto the sign-in page.
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--brand'))).toBe('');

    await page.locator('input[type=email]').first().fill(ACCOUNTS.spitTnp.email);
    await page.locator('input[type=password]').first().fill(ACCOUNTS.spitTnp.password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign Out' })).toBeAttached();
    await expect.poll(() => activeMenuColor(page)).toBe(BRANDS['EXAMPLE-B'].rgb);
    await expect(page.locator('aside').getByText('Example College B')).toBeAttached();
  });

  test('platform-wide users keep the platform colours', async ({ page }) => {
    await signIn(page, ACCOUNTS.mainAdmin);
    await expect.poll(() => activeMenuColor(page)).toBe(await platformMenuColor(page));
  });

  test('Main Admin sees every college previewed in its own colours', async ({ page }) => {
    await signIn(page, ACCOUNTS.mainAdmin);
    await navigate(page, 'College Branding');
    for (const [code, brand] of Object.entries(BRANDS)) {
      const card = page.locator(`[data-college-branding="${code}"]`);
      await expect(card).toBeVisible();
      const previewMenu = card.getByLabel(/Portal preview/).locator('.bg-brand').first();
      expect(await previewMenu.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(brand.rgb);
    }
  });

  test('University Admin sees the selected college in that college’s colours', async ({ page }) => {
    await signIn(page, ACCOUNTS.universityAdmin);
    await settle(page);
    for (const [code, brand] of Object.entries(BRANDS)) {
      await page.locator('main button').filter({ hasText: code }).first().click();
      const panel = page.locator('main [data-brand-scope]');
      await expect(panel).toHaveAttribute('data-brand-scope', brand.primaryColor);
      const exportButton = panel.getByRole('button', { name: /Export College NAAC PDF/ });
      const accent = brand.accentColor.match(/\w\w/g)!.map((h) => parseInt(h, 16)).join(', ');
      await expect(exportButton).toHaveCSS('background-color', `rgb(${accent})`);
    }
  });

  test('a College Admin’s colour change re-themes the open portal at once', async ({ page }, testInfo) => {
    await signIn(page, await isolatedCollegeAdmin(page.request, testInfo.project.name));
    await navigate(page, 'Settings & Integrations');
    const main = page.locator('main');
    await main.getByLabel('Primary colour', { exact: true }).fill('#B91C1C');
    // The live preview follows the colour before it is saved.
    const preview = main.getByLabel(/Portal preview/).locator('.bg-brand').first();
    await expect.poll(() => preview.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(185, 28, 28)');
    await main.getByRole('button', { name: 'Save branding' }).click();
    await expect(main.getByText('Branding saved.')).toBeVisible();
    await expect.poll(() => activeMenuColor(page)).toBe('rgb(185, 28, 28)');
    // And it is stored: a reload keeps it.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign Out' })).toBeAttached();
    await expect.poll(() => activeMenuColor(page)).toBe('rgb(185, 28, 28)');
  });

  test('a light brand colour gets dark, readable text on buttons', async ({ page }, testInfo) => {
    await signIn(page, await isolatedCollegeAdmin(page.request, testInfo.project.name));
    await navigate(page, 'Settings & Integrations');
    const main = page.locator('main');
    await main.getByLabel('Primary colour', { exact: true }).fill('#FDE047'); // yellow: white text would be unreadable
    const preview = main.getByLabel(/Portal preview/).locator('.bg-brand.text-brand-on').first();
    await expect.poll(() => preview.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(17, 22, 27)');
    await expect(main.getByText(/Primary is light, so buttons and the active menu item use dark text/)).toBeVisible();
  });
});
