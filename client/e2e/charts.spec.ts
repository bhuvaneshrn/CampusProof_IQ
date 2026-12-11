import { ACCOUNTS, expect, navigate, settle, signIn, test } from './fixtures';
import type { Page } from '@playwright/test';

/** A rendered recharts chart: an SVG of real size with at least one drawn bar/slice/line. */
async function expectChart(page: Page, scope = page.locator('main')) {
  const chart = scope.locator('svg.recharts-surface').first();
  await expect(chart).toBeVisible();
  const box = await chart.boundingBox();
  expect(box!.width).toBeGreaterThan(100);
  expect(box!.height).toBeGreaterThan(80);
  await expect
    .poll(async () => scope.locator('.recharts-bar-rectangle path, .recharts-pie-sector path, .recharts-line-curve').count())
    .toBeGreaterThan(0);
}

test.describe('Charts and reports', () => {
  test('T&P dashboard draws its placement chart', async ({ page }) => {
    await signIn(page, ACCOUNTS.tnp);
    await settle(page);
    await expectChart(page);
  });

  test('University Admin comparison chart and selected-college charts render', async ({ page }) => {
    await signIn(page, ACCOUNTS.universityAdmin);
    await settle(page);
    await expectChart(page);
    await page.getByRole('button', { name: /Example College A/ }).click();
    await expect.poll(async () => page.locator('main svg.recharts-surface').count()).toBeGreaterThan(1);
  });

  test('College Admin analytics chart renders with a legend', async ({ page }) => {
    await signIn(page, ACCOUNTS.collegeAdmin);
    await navigate(page, 'Reports & Analytics');
    await expectChart(page);
    await expect(page.locator('main .recharts-legend-wrapper').first()).toBeVisible();
  });

  test('a chart tooltip appears when pointing at a bar', async ({ page, isMobile }) => {
    test.skip(isMobile, 'Touch screens have no hover.');
    await signIn(page, ACCOUNTS.tnp);
    await settle(page);
    const bar = page.locator('main .recharts-bar-rectangle path').first();
    await expect(bar).toBeVisible();
    await bar.hover();
    await expect(page.locator('main .recharts-tooltip-wrapper').first()).toBeVisible();
  });

  test('the NAAC/NIRF report exports as a PDF', async ({ page }) => {
    await signIn(page, ACCOUNTS.tnp);
    await navigate(page, 'NAAC / NIRF Exports');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export NAAC\/NIRF PDF/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('NAAC_NIRF_Placement_Report.pdf');
    const body = await (await import('node:fs/promises')).readFile((await file.path())!);
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
