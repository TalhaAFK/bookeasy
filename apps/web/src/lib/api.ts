/**
 * Browser-side API client.
 *
 * - Requests go to /api/v1/... on our own origin; Next.js proxies them to the API, so the
 *   refresh cookie is first-party and no CORS preflight is needed.
 * - The short-lived access token lives only in this module's memory, never in
 *   localStorage, so an injected script can't read a long-lived credential.
 * - On a 401 the client refreshes once (using the httpOnly cookie) and retries.
 */

export interface ValidationIssue {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues: ValidationIssue[] = [],
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;
let onSessionExpired: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

/** Called when a refresh fails mid-session, so the app can send the user to the login page. */
export function setSessionExpiredHandler(handler: (() => void) | null): void {
  onSessionExpired = handler;
}

/**
 * Exchanges the refresh cookie for a new access token. Calls are de-duplicated within the
 * tab, and serialised across tabs with the Web Locks API: refresh tokens are single-use,
 * so two tabs refreshing with the same cookie at once would look like token theft to the
 * server. With the lock, the second tab waits and then sends the already-rotated cookie.
 */
export function refreshAccessToken(): Promise<string | null> {
  refreshInFlight ??= withCrossTabLock(async () => {
    const res = await fetch('/api/v1/auth/refresh', { method: 'POST' });
    accessToken = res.ok ? ((await res.json()) as { accessToken: string }).accessToken : null;
    return accessToken;
  }).finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

function withCrossTabLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && 'locks' in navigator) {
    return navigator.locks.request('bookeasy-auth-refresh', fn);
  }
  return fn();
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export async function api<T>(
  path: string,
  options: { method?: Method; body?: unknown } = {},
): Promise<T> {
  const send = () =>
    fetch(`/api/v1${path}`, {
      method: options.method ?? 'GET',
      headers: {
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

  let res = await send();
  // Expired access token: refresh once and retry. Auth endpoints report their own 401s.
  if (res.status === 401 && !path.startsWith('/auth/')) {
    if (await refreshAccessToken()) {
      res = await send();
    } else {
      onSessionExpired?.();
    }
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as {
      message?: string | string[];
      issues?: ValidationIssue[];
    };
    const message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
    throw new ApiError(res.status, message ?? `Request failed (${res.status})`, body.issues);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}
