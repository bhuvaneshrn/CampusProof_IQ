import { readFile } from 'node:fs/promises';
import { ACCOUNTS, expect, isolatedCollegeAdmin, navigate, signIn, test } from './fixtures';

// A 1x1 PNG: the server checks the file's signature, not just its name.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('File uploads and downloads', () => {
  test('a College Admin uploads a logo, sees it in the portal, then removes it', async ({ page }, testInfo) => {
    // A college of its own per browser: the logo is college-wide, and other browsers run this test at the same time.
    await signIn(page, await isolatedCollegeAdmin(page.request, testInfo.project.name));
    await navigate(page, 'Settings & Integrations');
    const main = page.locator('main');
    const upload = main.locator('input[type=file][accept*=".png"]').first();
    const response = page.waitForResponse((r) => r.url().includes('/branding/logo') && r.request().method() === 'POST');
    await upload.setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG });
    expect((await response).status()).toBe(200);
    await expect(main.getByText('Logo updated.')).toBeVisible();

    // The new logo replaces the default mark in the sidebar, and it is served as a real image.
    const sidebarLogo = page.locator('aside img').first();
    await expect(sidebarLogo).toHaveAttribute('src', /\/branding\/logo/);
    await expect.poll(() => sidebarLogo.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);

    await main.getByRole('button', { name: 'Remove logo' }).click();
    await expect(main.getByText('Logo removed.')).toBeVisible();
    // Without a college logo the sidebar falls back to the platform's default mark.
    await expect(sidebarLogo).not.toHaveAttribute('src', /\/branding\/logo/);
  });

  test('an upload of the wrong file type is refused with a message', async ({ page }, testInfo) => {
    await signIn(page, await isolatedCollegeAdmin(page.request, testInfo.project.name));
    await navigate(page, 'Settings & Integrations');
    const main = page.locator('main');
    await main.locator('input[type=file][accept*=".png"]').first().setInputFiles({
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: Buffer.from('this is not an image'),
    });
    await expect(main.getByRole('alert')).toBeVisible();
  });

  test('a student downloads their data export as JSON', async ({ page }) => {
    await signIn(page, ACCOUNTS.student);
    await navigate(page, 'Privacy & Consent');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Download My Complete Data/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('My_CampusProof_DPDP_Data.json');
    const data = JSON.parse(await readFile((await file.path())!, 'utf8'));
    expect(JSON.stringify(data)).toContain(ACCOUNTS.student.email);
  });

  test('a University Admin downloads a college accreditation PDF', async ({ page }) => {
    await signIn(page, ACCOUNTS.universityAdmin);
    await page.getByRole('button', { name: /Example College A/ }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /Export College NAAC PDF/ }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^NAAC_Report_.+\.pdf$/);
    expect((await readFile((await file.path())!)).subarray(0, 5).toString()).toBe('%PDF-');
  });
});
