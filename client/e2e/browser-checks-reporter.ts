import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestResult } from '@playwright/test/reporter';

/**
 * Collects one result per test and browser project, with its QA area (the test file's top-level describe title) and the
 * browser console errors it saw, and writes test-results/browser-checks.json in the format the Main Admin
 * "Browser Compatibility" page imports. With BROWSER_CHECKS_API, BROWSER_CHECKS_EMAIL and BROWSER_CHECKS_PASSWORD set
 * (a Main Admin account on the platform to report to), it also uploads the run there.
 */
type Result = {
  project: string;
  browserVersion: string;
  area: string;
  title: string;
  status: string;
  durationMs: number;
  error: string;
  consoleErrors: string[];
};

const strip = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

class BrowserChecksReporter implements Reporter {
  private startedAt = new Date().toISOString();
  private results = new Map<string, Result>();
  private versions = new Map<string, string>();

  onBegin(_config: FullConfig, _suite: Suite) {
    this.startedAt = new Date().toISOString();
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const project = test.parent.project()?.name || 'default';
    const [, , , area = 'Other'] = test.titlePath(); // ['', project, file, describe, ...test]
    const version = result.annotations?.find((a) => a.type === 'browser-version')?.description
      ?? test.annotations.find((a) => a.type === 'browser-version')?.description;
    if (version) this.versions.set(project, version);
    const consoleErrors = result.attachments
      .filter((a) => a.name === 'console-errors' && a.body)
      .flatMap((a) => JSON.parse(a.body!.toString()) as string[]);
    // test.outcome() is "flaky" when it failed first and passed on retry; the last attempt's entry wins.
    const outcome = test.outcome();
    const status = outcome === 'flaky' ? 'flaky' : outcome === 'skipped' ? 'skipped' : result.status;
    this.results.set(`${project}|${test.id}`, {
      project,
      browserVersion: '',
      area,
      title: test.titlePath().slice(4).join(' › ') || test.title,
      status,
      durationMs: result.duration,
      error: strip(result.errors.map((e) => e.message || '').join('\n')).slice(0, 2000),
      consoleErrors,
    });
  }

  async onEnd(_result: FullResult) {
    const results = [...this.results.values()].map((r) => ({ ...r, browserVersion: this.versions.get(r.project) || '' }));
    let commit: string | undefined;
    try {
      commit = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      commit = undefined;
    }
    const run = { source: 'playwright', commit, startedAt: this.startedAt, finishedAt: new Date().toISOString(), results };
    const file = path.resolve('test-results', 'browser-checks.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(run, null, 2));
    console.log(`\nBrowser checks: ${results.length} results written to ${file}`);

    const { BROWSER_CHECKS_API: api, BROWSER_CHECKS_EMAIL: email, BROWSER_CHECKS_PASSWORD: password } = process.env;
    if (!api || !results.length) return;
    try {
      const login = await fetch(`${api}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      if (!login.ok) throw new Error(`sign-in failed (${login.status})`);
      const { token } = await login.json();
      const upload = await fetch(`${api}/api/main-admin/browser-checks/runs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(run),
      });
      if (!upload.ok) throw new Error(`upload failed (${upload.status}): ${await upload.text()}`);
      console.log(`Browser checks: uploaded as run #${(await upload.json()).id} to ${api}`);
    } catch (err) {
      console.error(`Browser checks: could not upload to ${api}: ${(err as Error).message}`);
    }
  }
}

export default BrowserChecksReporter;
