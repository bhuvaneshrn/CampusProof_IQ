import { getToken } from './api';

/**
 * Real-user browser telemetry for the Main Admin "Browser Compatibility" page.
 *  - One visit per browser tab session, so the platform knows which browsers, versions and devices are in use.
 *  - JavaScript errors: uncaught errors, unhandled promise rejections and console.error calls.
 * The server reads the browser from the User-Agent header, scrubs messages of personal data and rate limits; this side
 * keeps the volume low (each distinct message once per page load, at most 20) and never blocks or throws.
 */
type Report = { kind: 'error' | 'unhandledrejection' | 'console'; message: string; source?: string; page: string };

const MAX_PER_PAGE = 20;
let installed = false;
let queue: Report[] = [];
let sent = 0;
const seen = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

/** iPadOS Safari presents itself as desktop macOS; a touch screen on a "Mac" is an iPad. */
function deviceHint(): string | undefined {
  if (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) return 'tablet';
  return undefined;
}

function post(path: string, body: unknown) {
  const token = getToken();
  try {
    fetch(path, {
      method: 'POST',
      keepalive: true, // still delivered when the page is closing
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    }).catch(() => {});
  } catch {
    /* telemetry must never break the page */
  }
}

function flush() {
  timer = null;
  if (!queue.length) return;
  const errors = queue.splice(0, 10);
  post('/api/telemetry/errors', { errors, device: deviceHint() });
  if (queue.length) timer = setTimeout(flush, 1000);
}

function describe(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value)?.slice(0, 300) ?? String(value);
  } catch {
    return String(value);
  }
}

function report(kind: Report['kind'], message: string, source?: string) {
  message = message.trim().slice(0, 500);
  if (!message || sent >= MAX_PER_PAGE) return;
  const key = `${kind}|${message}`;
  if (seen.has(key)) return;
  seen.add(key);
  sent++;
  queue.push({ kind, message, source, page: location.pathname });
  if (!timer) timer = setTimeout(flush, 2000);
}

export function installTelemetry() {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  try {
    if (!sessionStorage.getItem('campusproof_visit')) {
      sessionStorage.setItem('campusproof_visit', '1');
      post('/api/telemetry/visit', { device: deviceHint(), viewport: { w: innerWidth, h: innerHeight } });
    }
  } catch {
    /* storage can be disabled (private modes); skip the visit count */
  }

  window.addEventListener('error', (e: ErrorEvent) => {
    const source = e.filename ? `${e.filename}:${e.lineno}:${e.colno}` : undefined;
    report('error', e.error ? describe(e.error) : e.message, source);
  });
  window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => {
    report('unhandledrejection', describe(e.reason));
  });
  const original = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    report('console', args.map(describe).join(' '));
    original(...args);
  };
  window.addEventListener('pagehide', flush);
}
