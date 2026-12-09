import { request, type FullConfig } from '@playwright/test';
import { ACCOUNTS, BRANDS } from './fixtures';

/**
 * Gives each seeded college distinct colours on the throwaway test server, so every browser check also exercises
 * college branding (and branding.spec.ts can tell the two colleges apart).
 */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL!;
  const api = await request.newContext({ baseURL });
  const login = await api.post('/api/auth/login', { data: { email: ACCOUNTS.mainAdmin.email, password: ACCOUNTS.mainAdmin.password } });
  if (!login.ok()) throw new Error(`Main Admin sign-in failed: ${login.status()} ${await login.text()}`);
  const headers = { Authorization: `Bearer ${(await login.json()).token}` };
  const { colleges } = await (await api.get('/api/main-admin/branding', { headers })).json();
  for (const college of colleges) {
    const brand = BRANDS[college.code as keyof typeof BRANDS];
    if (!brand) continue;
    const res = await api.put(`/api/colleges/${college.collegeId}/branding`, {
      headers,
      data: { primaryColor: brand.primaryColor, accentColor: brand.accentColor },
    });
    if (!res.ok()) throw new Error(`Branding ${college.code} failed: ${res.status()} ${await res.text()}`);
  }
  await api.dispose();
}
