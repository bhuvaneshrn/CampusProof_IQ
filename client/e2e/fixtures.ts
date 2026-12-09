import { APIRequestContext, Page, expect, test as base } from '@playwright/test';

/**
 * Seeded demo accounts (server/app/seed.py). They share one password, which playwright.config.ts generates for each run
 * and passes to the throwaway test server.
 */
const PASSWORD = process.env.DEMO_ACCOUNT_PASSWORD || '';
export const ACCOUNTS = {
  student: { email: 'student01@example.test', password: PASSWORD, name: 'Demo Student 01' },
  tnp: { email: 'placement-officer-a@example.test', password: PASSWORD },
  collegeAdmin: { email: 'college-admin-a@example.test', password: PASSWORD },
  spitAdmin: { email: 'college-admin-b@example.test', password: PASSWORD },
  spitTnp: { email: 'placement-officer-b@example.test', password: PASSWORD },
  universityAdmin: { email: 'university-admin@example.test', password: PASSWORD },
  mainAdmin: { email: 'main-admin@example.test', password: PASSWORD },
  dept: { email: 'coordinator@example.test', password: PASSWORD },
  mentor: { email: 'mentor@example.test', password: PASSWORD },
  recruiter: { email: 'recruiter@example.test', password: PASSWORD },
} as const;
export type Account = { email: string; password: string; name?: string };

/** Each college is given its own colours before the run (global-setup.ts), so every test runs on a branded portal. */
export const BRANDS = {
  'EXAMPLE-A': { primaryColor: '#1D4ED8', accentColor: '#0F766E', rgb: 'rgb(29, 78, 216)' },
  'EXAMPLE-B': { primaryColor: '#7C3AED', accentColor: '#15803D', rgb: 'rgb(124, 58, 237)' },
} as const;

/**
 * Every test records the browser console errors and uncaught page errors it sees; the reporter sends them to the Main
 * Admin page. Tests in "Browser console errors" also fail on them.
 */
export const test = base.extend<{ consoleErrors: string[] }>({
  consoleErrors: [
    async ({ page }, use, testInfo) => {
      const version = page.context().browser()?.version();
      if (version) testInfo.annotations.push({ type: 'browser-version', description: version });
      const errors: string[] = [];
      page.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(msg.text().slice(0, 500));
      });
      page.on('pageerror', (err) => errors.push(`${err.name}: ${err.message}`.slice(0, 500)));
      await use(errors);
      if (errors.length) {
        await testInfo.attach('console-errors', { body: JSON.stringify(errors), contentType: 'application/json' });
      }
    },
    { auto: true },
  ],
});
export { expect };

export async function apiToken(request: APIRequestContext, account: Account): Promise<string> {
  const res = await request.post('/api/auth/login', { data: { email: account.email, password: account.password } });
  expect(res.ok(), `login ${account.email}: ${res.status()}`).toBeTruthy();
  return (await res.json()).token;
}

/**
 * A College Admin of a college created for this browser project alone, for tests that change college-wide state (the
 * logo) and so must not race the same test running in another browser at the same time.
 */
export async function isolatedCollegeAdmin(request: APIRequestContext, project: string): Promise<Account> {
  const account = { email: `e2e-admin-${project}@example.test`, password: PASSWORD };
  if ((await request.post('/api/auth/login', { data: account })).ok()) return account;
  const headers = { Authorization: `Bearer ${await apiToken(request, ACCOUNTS.mainAdmin)}` };
  const code = `E2E-${project}`.toUpperCase().slice(0, 20);
  const created = await request.post('/api/main-admin/colleges', { headers, data: { name: `Browser Check College ${project}`, code } });
  let collegeId: number;
  if (created.ok()) {
    collegeId = (await created.json()).id;
  } else {
    const { colleges } = await (await request.get('/api/main-admin/branding', { headers })).json();
    collegeId = colleges.find((c: any) => c.code === code).collegeId;
  }
  const user = await request.post('/api/admin/users', {
    headers,
    data: { name: `E2E Admin ${project}`, email: account.email, password: account.password, role: 'college_admin', collegeId },
  });
  expect(user.ok(), `create ${account.email}: ${user.status()} ${await user.text()}`).toBeTruthy();
  return account;
}

/** Signs in through the API and opens the portal (the sign-in form itself is covered by auth.spec.ts). */
export async function signIn(page: Page, account: Account) {
  const token = await apiToken(page.request, account);
  await page.addInitScript((t) => {
    if (!sessionStorage.getItem('e2e-signed-in')) {
      localStorage.setItem('campusproof_token', t);
      sessionStorage.setItem('e2e-signed-in', '1');
    }
  }, token);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Sign Out' })).toBeAttached({ timeout: 30_000 });
}

export async function signInWithForm(page: Page, account: Account) {
  await page.goto('/');
  const signInButton = page.getByRole('button', { name: 'Sign In', exact: true });
  await expect(signInButton).toBeVisible();
  await page.locator('input[type=email]').first().fill(account.email);
  await page.locator('input[type=password]').first().fill(account.password);
  await signInButton.click();
  await expect(page.getByRole('button', { name: 'Sign Out' })).toBeAttached({ timeout: 30_000 });
}

const menuButton = (page: Page) => page.getByRole('button', { name: 'Open menu' });

/** The sidebar menu items, opening the drawer first on phone and tablet widths. */
export async function openMenu(page: Page) {
  // The button stays on screen behind the open drawer, so ask it whether the drawer is already open.
  if ((await menuButton(page).isVisible()) && (await menuButton(page).getAttribute('aria-expanded')) !== 'true') {
    await menuButton(page).click();
    await expect(page.getByRole('button', { name: 'Close menu' })).toBeInViewport();
  }
  return page.locator('aside nav button');
}

export async function navigate(page: Page, label: string) {
  const items = await openMenu(page);
  await items.filter({ hasText: label }).first().click();
  await expect(page.locator('header').getByText(label, { exact: true })).toBeVisible();
  await settle(page);
}

/** Waits for the page's data requests to finish (portals poll in the background, so this is bounded). */
export async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
  await expect(page.locator('main .animate-spin')).toHaveCount(0, { timeout: 20_000 });
}

/** True when nothing on the page is wider than the viewport (no sideways scrolling). */
export async function horizontalOverflow(page: Page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const over = document.documentElement.scrollWidth - width;
    if (over <= 1) return null;
    const culprits = Array.from(document.querySelectorAll('body *'))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        if (r.right <= width + 1 || r.width === 0) return false;
        for (let p = el.parentElement; p; p = p.parentElement) {
          const o = getComputedStyle(p).overflowX;
          if (o === 'auto' || o === 'scroll' || o === 'hidden') return false; // contained by a scroll box
        }
        return true;
      })
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${String((el as HTMLElement).className).split(' ').slice(0, 4).join('.')} (${Math.round(el.getBoundingClientRect().right)}px)`);
    return { over, width, culprits };
  });
}
