import { randomUUID } from 'node:crypto';
import { ACCOUNTS, apiToken, expect, navigate, signIn, test } from './fixtures';

for (const [account, pageLabel] of [
  [ACCOUNTS.collegeAdmin, 'Users & Roles'],
  [ACCOUNTS.universityAdmin, 'Manage Role Accounts'],
  [ACCOUNTS.mainAdmin, 'Colleges & Global Users'],
  [ACCOUNTS.tnp, 'Student Directory'],
] as const) {
  test(`delete a student account from ${pageLabel}`, async ({ page, request }) => {
    const isUniversityAdmin = account === ACCOUNTS.universityAdmin;
    const creator = account === ACCOUNTS.mainAdmin ? ACCOUNTS.collegeAdmin : account;
    const headers = { Authorization: `Bearer ${await apiToken(request, creator)}` };
    let collegeId: number | undefined;
    if (isUniversityAdmin) {
      const response = await request.get('/api/university/workspace', { headers });
      expect(response.ok()).toBeTruthy();
      const { colleges } = await response.json();
      collegeId = colleges[0].college.id;
    }
    const email = `delete-${randomUUID()}@example.test`;
    const created = await request.post('/api/admin/users', {
      headers,
      data: { name: 'Account deletion test', email, password: randomUUID(), role: 'student', collegeId },
    });
    expect(created.status()).toBe(201);
    const { user } = await created.json();

    await signIn(page, account);
    await navigate(page, pageLabel);
    const row = page.getByRole('row').filter({ hasText: email });
    const dialog = page.getByRole('dialog', { name: 'Delete account' });
    await row.getByRole('button', { name: 'Delete', exact: true }).click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(row).toBeVisible();

    await row.getByRole('button', { name: 'Delete', exact: true }).click();
    const deleted = page.waitForResponse((response) =>
      response.url().endsWith(`/api/admin/users/${user.id}`) && response.request().method() === 'DELETE'
    );
    await dialog.getByRole('button', { name: 'Delete account', exact: true }).click();
    expect((await deleted).status()).toBe(200);
    await expect(row).toHaveCount(0);
  });
}
