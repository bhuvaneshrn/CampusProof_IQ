import { Page } from '@playwright/test';
import { ACCOUNTS, apiToken, expect, navigate, openMenu, signIn, test } from './fixtures';

/**
 * Mentor / Assessor Portal, in the browser: every page opens without an error, and the main actions work end to end
 * through the UI (dialogs, validation, confirmations, success notifications), each leaving an audit-trail entry.
 * The permission rules themselves are enforced and tested on the backend (server/test/test_mentor_security.py).
 */
const toast = (page: Page) => page.getByRole('status').filter({ hasNotText: /^$/ });
const dialog = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name });

test.describe('Mentor / Assessor Portal', () => {
  // These tests change the shared seeded server (decisions, tasks, meetings): run them once, on one browser.
  test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || !!isMobile, 'workflow checks run once, on desktop Chrome');
  test.describe.configure({ mode: 'serial' });

  test('every menu item opens its page with content and no error', async ({ page, consoleErrors }) => {
    test.slow();
    await signIn(page, ACCOUNTS.mentor);
    const labels = (await (await openMenu(page)).allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    expect(labels).toEqual(expect.arrayContaining(['Dashboard', 'My Students', 'Evidence Review', 'My History', 'Audit Trail']));
    for (const label of labels) {
      await navigate(page, label);
      await expect(page.locator('aside nav [aria-current="page"]')).toHaveText(label);
      const main = page.locator('main');
      await expect(main.getByRole('alert'), `error on "${label}"`).toHaveCount(0);
      await expect(main.getByText('Not part of your role')).toHaveCount(0);
      expect((await main.innerText()).trim().length, `"${label}" has content`).toBeGreaterThan(40);
    }
    expect(consoleErrors, 'browser console errors').toEqual([]);
  });

  test('My Students sorts by column', async ({ page }) => {
    await signIn(page, ACCOUNTS.mentor);
    await navigate(page, 'My Students');
    const readiness = page.locator('main th', { hasText: 'Readiness' }).first();
    await readiness.getByRole('button').click();
    await expect(readiness).toHaveAttribute('aria-sort', 'ascending');
    const values = async () =>
      (await page.locator('main tbody tr').evaluateAll((rows) => rows.map((r) => r.querySelectorAll('td')[3]?.textContent || '')))
        .map((t) => parseFloat(t))
        .filter((n) => !Number.isNaN(n));
    const asc = await values();
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    await readiness.getByRole('button').click();
    await expect(readiness).toHaveAttribute('aria-sort', 'descending');
    const desc = await values();
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
  });

  test('evidence: open, see competencies and history, record a decision, see it in the audit trail', async ({ page }) => {
    await signIn(page, ACCOUNTS.mentor);
    await navigate(page, 'Evidence Review');
    const first = page.locator('main').getByRole('button', { name: 'Review' }).first();
    await first.click();
    const detail = page.getByRole('dialog').first();
    await expect(detail.getByText('Competencies this evidence supports')).toBeVisible();
    await detail.getByRole('button', { name: 'Record decision' }).click();
    const decide = dialog(page, /^Decision:/);
    await decide.getByRole('combobox').selectOption('Needs Info');
    await decide.getByRole('button', { name: 'Save decision' }).click();
    await expect(decide.getByRole('alert')).toContainText('Explain the decision');           // a reason is required
    await decide.getByLabel(/Reason/).fill('The certificate ID is not readable; upload a clearer copy.');
    await decide.getByRole('button', { name: 'Save decision' }).click();
    await expect(toast(page)).toContainText('Evidence marked Needs Info');
    await detail.getByRole('tab', { name: /^Decisions/ }).click();
    await expect(detail.getByText('Pending → Needs Info')).toBeVisible();
    await detail.getByRole('tab', { name: 'Audit trail' }).click();
    await expect(detail.getByText('Evidence needs info').first()).toBeVisible();
    await expect(detail.getByText('Needs Info', { exact: false }).first()).toBeVisible();
  });

  test('task: validation, assign, cancel through the confirmation dialog', async ({ page }) => {
    await signIn(page, ACCOUNTS.mentor);
    await navigate(page, 'Mentorship Tasks');
    await page.getByRole('button', { name: 'Assign task' }).first().click();
    const form = dialog(page, 'Assign mentorship task');
    await form.getByRole('checkbox').first().check();
    await form.getByLabel('Title').fill('E2E: indexes and query plans');
    await form.getByLabel('Skill / competency').fill('SQL');
    await form.getByLabel('Instructions').fill('Add an index for the slow report query and explain the plan before and after.');
    await form.getByLabel('Submission deadline').fill('2030-01-15');
    await form.getByRole('button', { name: /Assign/ }).last().click();
    await expect(toast(page)).toBeVisible();
    await expect(form).toHaveCount(0);

    await page.locator('main').getByPlaceholder('Task, skill, student…').fill('E2E: indexes');
    await page.locator('main').getByRole('tab', { name: /^Open/ }).click();
    await page.locator('main tbody tr', { hasText: 'E2E: indexes and query plans' }).first().getByRole('button', { name: 'Edit' }).click();
    const edit = dialog(page, /^Edit task:/);
    await edit.getByRole('button', { name: 'Cancel task' }).click();
    const confirm = dialog(page, 'Cancel task');
    await expect(confirm).toContainText('Submissions and reviews so far are kept');
    await confirm.getByLabel(/Reason shown to the student/).fill('Merged into the SQL module.');
    await confirm.getByRole('button', { name: 'Cancel task' }).click();
    await expect(toast(page)).toContainText('Task cancelled');
  });

  test('meeting: schedule, then cancel only after confirming', async ({ page }) => {
    await signIn(page, ACCOUNTS.mentor);
    await navigate(page, 'Meetings & Follow-ups');
    await page.getByRole('button', { name: 'Schedule meeting' }).first().click();
    const form = dialog(page, 'Schedule meeting');
    await form.locator('select').first().selectOption({ index: 1 });
    await form.getByLabel('Title').fill('E2E check-in');
    await form.getByLabel('Date & time').fill('2030-02-01T10:00');
    await form.getByRole('button', { name: /Schedule/ }).last().click();
    await expect(toast(page)).toBeVisible();

    await page.locator('main').getByPlaceholder('Search title, student…').fill('E2E check-in');
    const card = page.locator('main').locator('div', { hasText: 'E2E check-in' }).filter({ has: page.getByRole('button', { name: 'Cancel', exact: true }) }).last();
    await card.getByRole('button', { name: 'Cancel', exact: true }).click();
    const confirm = dialog(page, 'Cancel meeting');
    await expect(confirm).toContainText('E2E check-in');
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();                // backing out keeps it
    await expect(confirm).toHaveCount(0);
    await card.getByRole('button', { name: 'Cancel', exact: true }).click();
    await dialog(page, 'Cancel meeting').getByRole('button', { name: 'Cancel meeting' }).click();
    await expect(toast(page)).toContainText('Meeting cancelled');
  });

  test('attestation: approval asks for a level, then a confirmation, and verifies the skill', async ({ page }) => {
    await signIn(page, ACCOUNTS.mentor);
    await navigate(page, 'Attestation Requests');
    await page.locator('main').getByRole('button', { name: 'Review' }).first().click();
    const review = page.getByRole('dialog').first();
    await review.getByRole('button', { name: /Confirm attestation/ }).click();
    await expect(review.getByRole('alert')).toContainText('Choose the proficiency level');
    await review.locator('label', { hasText: 'Proficiency demonstrated' }).getByRole('button').nth(1).click();
    await review.getByRole('button', { name: /Confirm attestation/ }).click();
    const confirm = dialog(page, 'Approve attestation');
    await expect(confirm).toContainText('The decision is final');
    await confirm.getByRole('button', { name: 'Approve and verify' }).click();
    await expect(toast(page)).toBeVisible();
  });

  test('the audit trail lists these actions with who and when', async ({ page }) => {
    await signIn(page, ACCOUNTS.mentor);
    await navigate(page, 'Audit Trail');
    const main = page.locator('main');
    await main.getByRole('tab', { name: /^By me/ }).click();
    for (const label of ['Task cancelled', 'Evidence needs info', 'Meeting cancelled']) {
      await expect(main.getByText(label).first(), label).toBeVisible();
    }
    await expect(main.getByText('Demo Mentor').first()).toBeVisible();
  });

  test('a recruiter and a student are refused the mentor workspace', async ({ page }) => {
    for (const account of [ACCOUNTS.recruiter, ACCOUNTS.student]) {
      const token = await apiToken(page.request, account);
      for (const path of ['/api/mentor/evidence', '/api/mentor/audit-trail', '/api/mentor/meetings', '/api/mentor/history']) {
        const res = await page.request.get(path, { headers: { Authorization: `Bearer ${token}` } });
        expect(res.status(), `${account.email} ${path}`).toBe(403);
      }
    }
  });
});
