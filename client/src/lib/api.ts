const TOKEN_KEY = 'campusproof_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

/** Sent when the server is slow to answer (detail: true) and again when the wait ends (false). */
export const SERVER_WAKING_EVENT = 'cp-server-waking';
/** Sent when the server rejects the stored sign-in, so the app can return to the login screen. */
export const SESSION_EXPIRED_EVENT = 'cp-session-expired';

// A free-tier host puts the API to sleep when idle, and until it wakes every call fails with a bare 500/502.
const AWAKE_FOR_MS = 5 * 60_000;
const WAKE_LIMIT_MS = 150_000;
let lastContact = 0;
let waking: Promise<void> | null = null;

const announceWaking = (on: boolean) => window.dispatchEvent(new CustomEvent(SERVER_WAKING_EVENT, { detail: on }));

/**
 * Wait until the API answers its health check. Requests wait here *before* they are sent, so nothing that changes data
 * is ever sent twice.
 */
function serverReady(): Promise<void> {
  if (Date.now() - lastContact < AWAKE_FOR_MS) return Promise.resolve();
  waking ??= (async () => {
    const slow = window.setTimeout(() => announceWaking(true), 3000);
    const deadline = Date.now() + WAKE_LIMIT_MS;
    while (Date.now() < deadline) {
      const abort = new AbortController();
      const timeout = window.setTimeout(() => abort.abort(), 30_000);
      try {
        if ((await fetch('/api/health', { cache: 'no-store', signal: abort.signal })).ok) {
          lastContact = Date.now();
          break;
        }
      } catch {
        /* still starting */
      } finally {
        window.clearTimeout(timeout);
      }
      announceWaking(true);
      await new Promise((resolve) => window.setTimeout(resolve, 3000));
    }
    window.clearTimeout(slow);
    announceWaking(false);
    waking = null;
  })();
  return waking;
}

export async function apiRequest<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  await serverReady();
  const resp = await fetch(path, {
    ...options,
    headers: {
      ...headers,
      ...(options.headers as Record<string, string> | undefined),
    },
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => null);
    const detail = errBody?.detail;
    const validationMessage = Array.isArray(detail) ? detail[0]?.msg : undefined;
    const message = [errBody?.error, detail, validationMessage].find((value) => typeof value === 'string' && value.trim());
    // A 5xx without a JSON body comes from the proxy, not the API: check the server again before the next request.
    if (!errBody && resp.status >= 500) lastContact = 0;
    else lastContact = Date.now();
    // Only the sign-in check's own messages: a wrong current password is also a 401 and must not sign the user out.
    if (resp.status === 401 && token && /^(Authentication required|Invalid or expired token|Session expired)/.test(message || '')) {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
    const fallback = resp.status >= 500 ? 'The server is not responding. Please try again in a moment.' : `Request failed (${resp.status})`;
    const err: any = new Error(message || fallback);
    err.status = resp.status;
    err.detail = detail;      // structured details (warnings, conflicts) when the API provides them
    throw err;
  }

  lastContact = Date.now();
  return resp.json();
}

export async function downloadFile(path: string, filename: string) {
  const token = getToken();
  const resp = await fetch(path, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!resp.ok) {
    throw new Error(`Download failed (${resp.status})`);
  }
  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const INLINE_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain'];

export class FileUnavailableError extends Error {}

/** File name from a stored evidence/resume URL (current /api/files/... or legacy /uploads/...). */
export function storedFileName(fileUrl: string): string | null {
  const match = /^\/(?:api\/files|uploads)\/([A-Za-z0-9][A-Za-z0-9._-]{0,199})$/.exec(fileUrl || '');
  return match ? match[1] : null;
}

export interface ProtectedFile {
  blob: Blob;
  type: string;
  name: string;
}

/**
 * Fetch an uploaded file the signed-in user is allowed to see. Stored URLs are not public: the backend checks access
 * (role, college, department, mentor allocation) and issues a short-lived signed link, which is then downloaded.
 */
export async function fetchProtectedFile(fileUrl: string): Promise<ProtectedFile> {
  const name = storedFileName(fileUrl);
  if (!name) throw new FileUnavailableError('This record does not point to a stored file.');
  const token = getToken();
  const linkResp = await fetch(`/api/files/${encodeURIComponent(name)}/link`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!linkResp.ok) {
    const body = await linkResp.json().catch(() => ({}));
    if (linkResp.status === 410) throw new FileUnavailableError(body.error || 'The file is missing on the server.');
    if (linkResp.status === 404) throw new FileUnavailableError('File not found, or you do not have access to it.');
    throw new Error(body.error || `Could not open the file (${linkResp.status}).`);
  }
  const { url } = await linkResp.json();
  const fileResp = await fetch(url);
  if (!fileResp.ok) throw new FileUnavailableError(`The file could not be downloaded (${fileResp.status}).`);
  const type = (fileResp.headers.get('content-type') || '').split(';')[0].trim();
  return { blob: new Blob([await fileResp.blob()], { type: type || 'application/octet-stream' }), type, name };
}

/** Save a fetched protected file under its stored name. */
export function saveProtectedFile(file: ProtectedFile, suggestedName = 'evidence'): void {
  const objectUrl = URL.createObjectURL(file.blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = file.name || suggestedName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}

/**
 * Open an uploaded file the signed-in user is allowed to see. PDFs, images and text open in a new tab; other types
 * download. The tab is opened synchronously (before any await) so popup blockers allow it.
 */
export async function openProtectedFile(fileUrl: string, suggestedName = 'evidence'): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const file = await fetchProtectedFile(fileUrl);
    if (INLINE_TYPES.includes(file.type) && tab) {
      const objectUrl = URL.createObjectURL(file.blob);
      tab.opener = null;
      tab.location.href = objectUrl;
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } else {
      tab?.close();
      saveProtectedFile(file, suggestedName);
    }
  } catch (err) {
    tab?.close();
    throw err;
  }
}
