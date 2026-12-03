// The web app uses same-origin requests only.
// `/auth/*` goes through the Route Handler in `src/app/auth/[...path]/route.ts`
// so Set-Cookie survives, while `/api/*` and `/admin/*` are forwarded by
// Next rewrites. This keeps auth httpOnly-cookie based and avoids leaking
// bearer/refresh tokens into browser storage.
import { t } from './i18n';

const API_URL = '';

// ── Timeout Constants ──────────────────────────────────────────────────────
const API_TIMEOUT = 30_000;      // 30s for standard API calls
const UPLOAD_TIMEOUT = 60_000;   // 60s for file uploads
const DOWNLOAD_TIMEOUT = 30_000; // 30s for file downloads
const IMPORT_TIMEOUT = 300_000;  // 5min for large imports (chunked)
const REFRESH_FALLBACK_KEY = 'barakah_refresh_fallback';

// ── CSRF Token Helper ──────────────────────────────────────────────────────
function getCsrfToken(): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(/XSRF-TOKEN=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

// ── Acquisition-attribution capture (UTM + referrer + landing path) ───────
//
// Captures the URL query string's UTM params + the document referrer + the
// first-touch landing path on the very first navigation of the session, and
// preserves them in sessionStorage until the user signs up (or the tab
// closes). We forward them as X-App-UTM-* headers on /auth/signup so the
// backend can write them into the SIGNUP lifecycle event's metadata_json
// for the admin retargeting dashboard.
//
// First-touch wins: if a user lands on /zakat?utm_source=google, browses
// around, and signs up from /signup, we still attribute them to the
// original google landing — re-capture only happens if a NEW utm_source
// arrives (external re-entry). This matches what GA4 / Mixpanel do.
const UTM_STORAGE_KEY = 'barakah_acquisition';
type AcquisitionPayload = {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  landingPath?: string;
  referer?: string;
};

function readAcquisition(): AcquisitionPayload {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(UTM_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * Non-identifying first-touch context for client analytics. Signup already
 * forwards the same source fields to the backend; mirroring them on later
 * activation events lets us compare communities by value reached, not merely
 * by registrations. Never include referrer URLs here because they can carry
 * personal query data.
 */
export function getAcquisitionAnalyticsContext(): Record<string, string> {
  const a = readAcquisition();
  const context: Record<string, string> = {};
  if (a.utmSource) context.acquisition_source = a.utmSource;
  if (a.utmMedium) context.acquisition_medium = a.utmMedium;
  if (a.utmCampaign) context.acquisition_campaign = a.utmCampaign;
  if (a.utmContent) context.acquisition_content = a.utmContent;
  if (a.landingPath) context.acquisition_landing_path = a.landingPath;
  return context;
}

function writeAcquisition(payload: AcquisitionPayload) {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    /* private-mode / quota — non-fatal */
  }
}

export function captureAcquisitionFromUrl() {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    const qs = url.searchParams;
    const sourceParam = qs.get('source');
    const newSource = qs.get('utm_source') ?? sourceParam;
    const newCampaign = qs.get('utm_campaign') ?? qs.get('campaign');
    const existing = readAcquisition();
    // Re-capture only if we have no record OR a fresh source just arrived.
    if (existing.utmSource && !newSource) return;
    const payload: AcquisitionPayload = {
      utmSource: newSource ?? existing.utmSource,
      utmMedium: qs.get('utm_medium') ?? (sourceParam ? 'web' : existing.utmMedium),
      utmCampaign: newCampaign ?? existing.utmCampaign,
      utmContent: qs.get('utm_content') ?? existing.utmContent,
      utmTerm: qs.get('utm_term') ?? existing.utmTerm,
      landingPath: existing.landingPath ?? url.pathname,
      referer: existing.referer ?? (typeof document !== 'undefined' ? document.referrer || undefined : undefined),
    };
    writeAcquisition(payload);
  } catch {
    /* malformed URL — silent */
  }
}

// ─── Referral code capture (2026-05-10) ────────────────────────────────
// Founder-CRM: friends share /signup?ref=ABC12345 — capture works
// already when the user lands DIRECTLY on /signup, but if they click
// /?ref=ABC12345 (the landing page), browse around, then go to /signup,
// the ref is dropped. Mirror the UTM capture so a referral code lives
// in sessionStorage across in-app navigations and the signup form can
// fall back to it when searchParams is empty.
const REFERRAL_STORAGE_KEY = 'barakah_referral_code';

export function captureReferralCodeFromUrl() {
  if (typeof window === 'undefined') return;
  try {
    const ref = new URL(window.location.href).searchParams.get('ref');
    if (!ref) return;
    const cleaned = ref.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleaned.length < 4 || cleaned.length > 16) return; // sanity
    // First-touch wins — never overwrite an existing capture with a
    // later one (e.g. user shared another friend's link by mistake).
    if (window.sessionStorage.getItem(REFERRAL_STORAGE_KEY)) return;
    window.sessionStorage.setItem(REFERRAL_STORAGE_KEY, cleaned);
  } catch {
    /* malformed URL or sessionStorage blocked — silent */
  }
}

export function readCapturedReferralCode(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(REFERRAL_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function clearCapturedReferralCode() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(REFERRAL_STORAGE_KEY);
  } catch {
    /* silent */
  }
}

function acquisitionHeaders(): Record<string, string> {
  const a = readAcquisition();
  const h: Record<string, string> = {};
  if (a.utmSource) h['X-App-UTM-Source'] = a.utmSource;
  if (a.utmMedium) h['X-App-UTM-Medium'] = a.utmMedium;
  if (a.utmCampaign) h['X-App-UTM-Campaign'] = a.utmCampaign;
  if (a.utmContent) h['X-App-UTM-Content'] = a.utmContent;
  if (a.utmTerm) h['X-App-UTM-Term'] = a.utmTerm;
  if (a.landingPath) h['X-App-Landing-Path'] = a.landingPath;
  // Preserve the *original* external referrer captured on the first page load.
  // The browser's live Referer on /auth/signup is usually just /signup, which
  // makes organic / social signups collapse into "internal" or "direct".
  if (a.referer) h['X-App-Referer'] = a.referer;
  // 2026-06-13: optional self-reported source ("How did you hear about us?").
  // The backend resolver uses it as the last resort before "direct" → it's
  // sent even with no UTM/referer, which is the whole point.
  const self = readSelfReportedSource();
  if (self) h['X-App-Self-Source'] = self;
  return h;
}

const SELF_SOURCE_KEY = 'barakah_self_source';

/** Persist the user's "How did you hear about us?" answer (first-touch wins). */
export function setSelfReportedSource(value: string | null | undefined): void {
  if (typeof window === 'undefined' || !value || !value.trim()) return;
  try {
    if (window.localStorage.getItem(SELF_SOURCE_KEY)) return; // first-touch wins
    window.localStorage.setItem(SELF_SOURCE_KEY, value.trim());
  } catch { /* storage disabled — non-fatal */ }
}

function readSelfReportedSource(): string | null {
  if (typeof window === 'undefined') return null;
  try { return window.localStorage.getItem(SELF_SOURCE_KEY); } catch { return null; }
}

/**
 * First-nav CSRF bootstrap.
 *
 * The backend's CsrfDoubleSubmitFilter sets XSRF-TOKEN on every response,
 * but /api/* traffic is routed through Next.js rewrites that strip
 * Set-Cookie headers. The /auth/* route handler forwards Set-Cookie
 * correctly, so we hit a tiny /auth/csrf GET to materialize the cookie
 * when the client is about to make a non-GET request and the cookie is
 * missing. This removes a race where the very first action in a session
 * (e.g. submitting a form before any data-loading GET resolves) would
 * fail with a 403 CSRF error.
 *
 * In-flight bootstrap requests are deduped so simultaneous writes don't
 * each trigger their own /auth/csrf call.
 */
let csrfBootstrapInFlight: Promise<void> | null = null;
async function ensureCsrfToken(): Promise<void> {
  if (typeof document === 'undefined') return;          // SSR, no cookies
  if (getCsrfToken() !== null) return;                  // already have it
  if (csrfBootstrapInFlight) return csrfBootstrapInFlight;

  csrfBootstrapInFlight = (async () => {
    try {
      await fetch(`${API_URL}/auth/csrf`, {
        method: 'GET',
        credentials: 'include',
      });
    } catch {
      // Network failure here is non-fatal — the actual request will
      // surface a clearer error if CSRF is really unreachable.
    } finally {
      csrfBootstrapInFlight = null;
    }
  })();
  return csrfBootstrapInFlight;
}

// ── 401 global handler ────────────────────────────────────────────────────────
// Register a callback (e.g. logout + redirect) that fires whenever a 401
// cannot be recovered by the silent refresh flow below.
let onUnauthorizedCallback: (() => void) | null = null;

export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorizedCallback = fn;
}

/**
 * R8 audit (2026-04-21) — sessionStorage refresh-token fallback REMOVED.
 *
 * The backend no longer echoes access/refresh tokens in the JSON body
 * for web clients (it detects native apps by User-Agent and only
 * returns tokens to mobile). httpOnly cookies are the only path the
 * browser ever receives refresh credentials. Any XSS attacker who
 * managed to run JS in the Barakah origin can't extract the refresh
 * token from sessionStorage anymore because it's never written there.
 *
 * This was previously called out as "INTENTIONAL, do not remove" with
 * a long comment about CDN/proxy Set-Cookie stripping. If that bug
 * re-emerges at the CDN/proxy layer, the right fix is at the network
 * layer (Railway config, CDN rules) — NOT to re-introduce a bearer
 * token in JS-accessible storage. Keeping these stubs as no-ops so
 * existing callers (extractAndPersistRefresh, clearPersistedRefresh)
 * don't need to change.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function setRefreshToken(_token: string | null) {
  // intentionally no-op — see comment above
  try {
    if (typeof window !== 'undefined') {
      // Best-effort cleanup: if any legacy key exists from a prior
      // deploy, wipe it on first call.
      window.sessionStorage.removeItem(REFRESH_FALLBACK_KEY);
    }
  } catch {
    /* ignore */
  }
}

function getRefreshTokenFallback(): string | null {
  return null;
}

// ── Silent refresh ─────────────────────────────────────────────────────────────
// When a request gets a 401 (expired access token), we attempt one silent
// refresh via POST /auth/refresh. Both the access token and refresh token live
// in httpOnly cookies set by the backend through the same-origin auth route
// handler, so the browser automatically sends them on refresh.

// ── Global refresh deduplication ───────────────────────────────────────────
// ALL callers (proactive refresh in AuthContext, layout navigation refresh,
// background interval, and 401 retry) go through this single gate. Only one
// POST /auth/refresh is ever in-flight at a time. Concurrent callers wait
// for the same promise. This prevents the "rotation death spiral" where two
// simultaneous refresh requests each try to rotate the same token — the
// first succeeds but the second uses the now-revoked token and fails.
//
// 'rate_limited' is distinct from 'expired' — the session is NOT invalidated,
// the auth backend is just throttling our refresh attempts. Treat it like
// 'network_error' (don't logout); the next API call will trigger a fresh
// refresh once the rate-limit window passes.
type RefreshResult = 'ok' | 'expired' | 'rate_limited' | 'network_error';
let _activeRefreshPromise: Promise<RefreshResult> | null = null;

/**
 * Deduplicated refresh — ALL refresh callers MUST use this instead of
 * calling attemptSilentRefresh() directly. Returns the same promise to
 * all concurrent callers.
 */
function deduplicatedRefresh(): Promise<RefreshResult> {
  if (_activeRefreshPromise) return _activeRefreshPromise;
  _activeRefreshPromise = attemptSilentRefresh().finally(() => {
    _activeRefreshPromise = null;
  });
  return _activeRefreshPromise;
}

// 2026-05-23 (live E2E UI-5): concurrent 401s (the dashboard fires ~12 GETs at
// once) each fell through to their OWN verifySessionStillValid() after sharing
// the deduplicated refresh — producing a storm of identical GET /auth/profile
// (and follow-on /auth/refresh) calls in milliseconds. Single-flight the
// verification the same way refresh is deduplicated so concurrent callers share
// one /auth/profile check.
let _activeVerifyPromise: Promise<boolean> | null = null;
function deduplicatedVerify(): Promise<boolean> {
  if (_activeVerifyPromise) return _activeVerifyPromise;
  _activeVerifyPromise = verifySessionStillValid().finally(() => {
    _activeVerifyPromise = null;
  });
  return _activeVerifyPromise;
}

async function verifySessionStillValid(): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${API_URL}/auth/profile`, {
      method: 'GET',
      credentials: 'include',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function extractErrorMessage(res: Response, fallback: string): Promise<string> {
  const text = await res.text();
  // 2026-05-18 release-polish (admin-robustness gap #10): on 5xx, append the
  // backend request-id to the error message so user/admin can quote it when
  // contacting support. The backend (RequestIdFilter) sets X-Request-Id on
  // EVERY response and GlobalExceptionHandler also embeds it as
  // body.requestId. We prefer the body field (matches the 500 error shape)
  // and fall back to the header for non-5xx oddities.
  const reqId = await extractRequestId(res, text);
  const isServerError = res.status >= 500;
  const buildMessage = (base: string) =>
    isServerError && reqId
      ? `${base} (ref: ${reqId.substring(0, 8)})`
      : base;
  if (!text) return buildMessage(fallback);
  try {
    const json = JSON.parse(text);
    const code = json.code || json.error;
    if (code === 'country_required') return t('countryBankRequiredError');
    if (code === 'bank_linking_unavailable') return t('countryBankUnavailableError');
    return buildMessage(json.error || json.message || fallback);
  } catch {
    // Never show raw server text to users — could contain stack traces or internal paths
    return buildMessage(fallback);
  }
}

/**
 * Pull the backend request-id from either the JSON body's `requestId`
 * field (set by GlobalExceptionHandler on every error) or the
 * `X-Request-Id` response header (set by RequestIdFilter on every
 * response). Returns null if neither is present. Caller decides whether
 * to surface — typically only on 5xx for support-correlation.
 */
async function extractRequestId(res: Response, bodyText: string): Promise<string | null> {
  try {
    if (bodyText) {
      const json = JSON.parse(bodyText);
      if (json && typeof json.requestId === 'string') return json.requestId;
    }
  } catch {
    /* not JSON, fall through to header */
  }
  return res.headers.get('X-Request-Id') ?? res.headers.get('x-request-id');
}

/**
 * Calls POST /auth/refresh directly (bypasses apiFetch to avoid recursion).
 * Returns: 'ok' if refresh succeeded, 'expired' if server rejected (401/403),
 * 'rate_limited' if the server returned 429 (auth backend throttled),
 * 'network_error' if the request failed due to connectivity.
 * This distinction is critical: 'expired' should trigger logout,
 * 'rate_limited' and 'network_error' should NOT (the session may still be valid).
 */
async function attemptSilentRefresh(): Promise<RefreshResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000); // 10s timeout
  try {
    const csrfToken = getCsrfToken();
    const refreshTokenFallback = getRefreshTokenFallback();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (csrfToken) headers['X-XSRF-TOKEN'] = csrfToken;

    const res = await fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(refreshTokenFallback ? { refreshToken: refreshTokenFallback } : {}),
      signal: controller.signal,
    });
    if (res.ok) {
      try {
        const text = await res.text();
        if (text) {
          const json = JSON.parse(text);
          const rotated = typeof json.refreshToken === 'string'
            ? json.refreshToken
            : (typeof json.refresh_token === 'string' ? json.refresh_token : null);
          if (rotated) setRefreshToken(rotated);
        }
      } catch {
        // Ignore parsing/storage issues — cookies may still have refreshed
      }
      return 'ok';
    }
    // Server explicitly rejected our refresh token — session is truly expired
    if (res.status === 401 || res.status === 403) return 'expired';
    // Auth backend is rate-limiting us — session may still be valid, do NOT logout
    if (res.status === 429) return 'rate_limited';
    // Other server errors (500, etc.) — treat as transient, don't logout
    return 'network_error';
  } catch {
    // Network error, timeout, abort — don't logout
    return 'network_error';
  } finally {
    clearTimeout(timeout);
  }
}

// ── JSON fetch helper ─────────────────────────────────────────────────────────
// suppressUnauthorized: when true, a 401 that cannot be recovered by silent
// refresh throws an error but does NOT fire the global onUnauthorizedCallback
// (i.e., does not auto-logout). Use this for pages like /admin where a 401
// should be handled locally (show "session expired" UI) rather than
// silently logging the user out.
export async function apiFetch(endpoint: string, options: RequestInit = {}, timeoutMs = API_TIMEOUT, suppressUnauthorized = false) {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };

  // Add CSRF token to non-GET requests for CSRF protection
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET') {
    // Bootstrap the CSRF cookie if this is the first write in the session
    // (e.g. user reloads a page and immediately submits a form). No-op when
    // the cookie already exists.
    await ensureCsrfToken();
    const csrfToken = getCsrfToken();
    if (csrfToken) {
      headers['X-XSRF-TOKEN'] = csrfToken;
    }
    // Idempotency key: every POST gets a unique key so the backend can detect
    // and safely deduplicate retries (network glitches, double-clicks, etc.).
    // The server caches the response for 24h keyed on (userId, idempotencyKey).
    // If the caller already set the header (e.g. for manual retry with same key),
    // we respect it.
    if (method === 'POST' && !headers['Idempotency-Key']) {
      headers['Idempotency-Key'] = crypto.randomUUID();
    }
  }

  // Forward captured acquisition attribution on signup so the backend can
  // tag the SIGNUP LifecycleEvent with the UTM / landing-path metadata
  // used by the admin retargeting dashboard (/admin/acquisition).
  if (endpoint === '/auth/signup') {
    Object.assign(headers, acquisitionHeaders());
  }

  // 2026-05-09 Lane 10: super-admin "View as user" support mode. When a
  // support token is present in sessionStorage, attach it as
  // X-Support-Token. The backend SupportSessionFilter intercepts and
  // (a) verifies the token, (b) checks the support_sessions row,
  // (c) overrides authentication to the target user only for VIEW_ONLY
  // allow-listed endpoints, (d) blocks everything else with 403.
  //
  // The /admin/support-sessions/start + /end + /active endpoints must
  // NOT carry the support token — they use the admin's normal cookie
  // session. We skip header injection on those.
  if (typeof window !== 'undefined' && !endpoint.startsWith('/admin/support-sessions')) {
    try {
      const supportToken = sessionStorage.getItem('barakah_support_token');
      if (supportToken) {
        headers['X-Support-Token'] = supportToken;
      }
    } catch {
      /* sessionStorage may be disabled */
    }
  }

  // credentials: 'include' ensures the auth_token and refresh_token httpOnly
  // cookies are sent on every request.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  let res: Response;
  try {
    const request = () => fetch(`${API_URL}${endpoint}`, {
        ...options,
        headers,
        credentials: 'include',
        signal: controller.signal,
      });

    // Railway service swaps and short upstream restarts can briefly return a
    // 502/503/504. Retrying safe reads prevents one infrastructure blip from
    // turning every dashboard navigation into a stack of load-error toasts.
    // Never replay writes here; POST idempotency is handled separately and
    // PUT/DELETE may have committed before the connection failed.
    const retryableStatuses = new Set([502, 503, 504]);
    const delays = method === 'GET' ? [250, 750] : [];
    let lastNetworkError: unknown = null;
    let response: Response | null = null;
    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      try {
        response = await request();
        lastNetworkError = null;
        if (!retryableStatuses.has(response.status) || attempt === delays.length) break;
      } catch (err: unknown) {
        if ((err as Record<string, unknown>).name === 'AbortError') throw err;
        lastNetworkError = err;
        if (attempt === delays.length) throw err;
      }
      await new Promise(resolve => setTimeout(resolve, delays[attempt]));
    }
    if (!response) throw lastNetworkError ?? new Error('No response');
    res = response;
  } catch (err: unknown) {
    if ((err as Record<string, unknown>).name === 'AbortError') {
      throw new Error('Server unavailable, please try again later.');
    }
    throw new Error('No connection to server.');
  } finally {
    clearTimeout(timeout);
  }

  if (!res.ok) {
    // ── Silent refresh on 401 ──────────────────────────────────────────────
    // Before giving up and redirecting to login, try to silently refresh the
    // access token using the long-lived refresh_token httpOnly cookie.
    // Guard against recursive refresh calls (the /auth/refresh call itself
    // never gets a 401 — it's unauthenticated).
    //
    // SKIP refresh for auth endpoints — a 401 on /auth/login means "wrong
    // password", not "expired token". Let it fall through to the normal
    // error-message extraction below.
    const isAuthEndpoint = endpoint.startsWith('/auth/login') ||
                           endpoint.startsWith('/auth/signup') ||
                           endpoint.startsWith('/auth/forgot-password') ||
                           endpoint.startsWith('/auth/reset-password') ||
                           endpoint.startsWith('/auth/verify-email') ||
                           endpoint.startsWith('/auth/resend-verification');
    if (res.status === 401 && !isAuthEndpoint) {
      const originalUnauthorizedResponse = res.clone();
      // Use the global deduplication gate — all concurrent 401s share one
      // refresh request, preventing the rotation death spiral.
      const refreshResult = await deduplicatedRefresh();

      if (refreshResult === 'ok') {
        // Stamp the refresh time so AuthContext's mount guard (and other tabs)
        // know the cookies are fresh. This prevents AuthContext from firing a
        // redundant proactive refresh when the user navigates between pages,
        // which would race with this refresh and could sign the user out.
        try { localStorage.setItem('last_refresh_ts', String(Date.now())); } catch { /* SSR safety */ }

        // Retry the original request — the new auth_token cookie is now set
        const retryController = new AbortController();
        const retryTimeout = setTimeout(() => retryController.abort(), API_TIMEOUT);
        try {
          const retryRes = await fetch(`${API_URL}${endpoint}`, {
            ...options,
            headers,
            credentials: 'include',
            signal: retryController.signal,
          });
          clearTimeout(retryTimeout);
          if (retryRes.ok) {
            const retryText = await retryRes.text();
            if (!retryText) return null;
            try { return JSON.parse(retryText); } catch { throw new Error('Unexpected server response.'); }
          }
          if (retryRes.status !== 401) {
            throw new Error(await extractErrorMessage(retryRes, `API error ${retryRes.status}`));
          }
          const sessionStillValid = await deduplicatedVerify();
          if (sessionStillValid) {
            throw new Error(await extractErrorMessage(retryRes, 'We could not complete that request. Please try again.'));
          }
          // Retry also failed with 401 and the session is genuinely gone — fall through to the unauthorized handler
        } catch (retryErr) {
          clearTimeout(retryTimeout);
          throw retryErr;
        }
      }

      if (refreshResult === 'network_error') {
        // Network issue — session may still be valid, do NOT logout.
        // Throw a connection error so the UI can show a retry prompt.
        throw new Error('Network error — please check your connection and try again.');
      }

      if (refreshResult === 'rate_limited') {
        // Auth backend throttled the refresh — do NOT logout. Surface a clear
        // message so the user understands this isn't a session problem and
        // a retry in a moment will work.
        throw new Error('Too many requests right now. Please wait a moment and try again.');
      }

      const sessionStillValid = await deduplicatedVerify();
      if (sessionStillValid) {
        throw new Error(await extractErrorMessage(originalUnauthorizedResponse, 'We could not complete that request. Please try again.'));
      }

      // R15 hardening (2026-04-24): before firing the global logout, give the
      // grace-window one more chance. A single refresh 401 can happen during
      // a benign cross-tab race OR when the client's refresh_token cookie
      // has been rotated server-side but the browser hasn't processed the
      // latest Set-Cookie yet. A second refresh attempt ~250ms later
      // typically lands on the current cookie and succeeds via the
      // backend's REUSE_GRACE_WINDOW_MS replay tolerance (ec422e4).
      //
      // If THAT also fails, the session is genuinely gone. This replaces
      // the old "one-strike-and-logout" behaviour that was kicking active
      // users to /login mid-action during background-refresh races.
      await new Promise(r => setTimeout(r, 250));
      const secondRefresh = await deduplicatedRefresh();
      if (secondRefresh === 'ok') {
        try { localStorage.setItem('last_refresh_ts', String(Date.now())); } catch { /* SSR */ }
        // Retry the original request one more time with the now-fresh cookies.
        try {
          const lastRes = await fetch(`${API_URL}${endpoint}`, {
            ...options,
            headers,
            credentials: 'include',
          });
          if (lastRes.ok) {
            const lastText = await lastRes.text();
            if (!lastText) return null;
            try { return JSON.parse(lastText); } catch { throw new Error('Unexpected server response.'); }
          }
          if (lastRes.status !== 401) {
            throw new Error(await extractErrorMessage(lastRes, `API error ${lastRes.status}`));
          }
          // second retry still 401 — fall through to logout.
        } catch (retryErr) {
          throw retryErr;
        }
      }

      // Refresh returned 'expired' twice or retry after 'ok' also failed — session is gone.
      // Only fire the global logout if the caller hasn't opted out.
      // Diagnostic: surface WHICH endpoint tripped the global logout so we can
      // spot unintended unsuppressed callers in live sessions.
      if (!suppressUnauthorized && onUnauthorizedCallback) {

        console.warn('[auth] global unauthorized handler firing — forcing /login?reason=expired', {
          endpoint,
          method: (options.method || 'GET').toUpperCase(),
          refreshResult,
          secondRefresh,
          path: typeof window !== 'undefined' ? window.location.pathname : '',
        });
        onUnauthorizedCallback();
      }
      setRefreshToken(null);
      throw new Error('Your session has expired. Please log in again.');
    }

    // 429 from any endpoint: prefer the SERVER'S message so the user sees
    // the actual remaining-window guidance (e.g. "Too many login attempts.
    // Please try again in 15 minutes.") instead of a generic "wait a
    // moment." The old hardcoded string hid the most important piece of
    // information the backend was trying to convey. Only fall back to the
    // generic copy if the server returned no error text.
    if (res.status === 429) {
      throw new Error(
        await extractErrorMessage(
          res,
          'Too many requests right now. Please wait a moment and try again.',
        ),
      );
    }
    // ── End silent refresh ─────────────────────────────────────────────────

    throw new Error(await extractErrorMessage(res, `API error ${res.status}`));
  }

  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Unexpected server response. Please try again.');
  }
}

// ── Multipart upload helper ──────────────────────────────────────────────────
// Sends a file as multipart/form-data (no Content-Type header — browser sets it
// with the correct boundary).
export async function apiUpload(endpoint: string, file: File, fieldName = 'file', fields: Record<string, string> = {}) {
  const formData = new FormData();
  formData.append(fieldName, file);
  for (const [name, value] of Object.entries(fields)) formData.append(name, value);

  // BUG FIX: include CSRF token so upload endpoints are protected consistently
  // First-nav bootstrap: materialize the cookie if this is the first write.
  await ensureCsrfToken();
  const csrfToken = getCsrfToken();
  const uploadHeaders: Record<string, string> = {};
  if (csrfToken) uploadHeaders['X-XSRF-TOKEN'] = csrfToken;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${endpoint}`, {
      method: 'POST',
      body: formData,
      credentials: 'include',
      headers: uploadHeaders,
      signal: controller.signal,
    });
  } catch (err: unknown) {
    if ((err as Record<string, unknown>).name === 'AbortError') throw new Error('Upload timed out.');
    throw new Error('No connection to server.');
  } finally {
    clearTimeout(timeout);
  }

  if (!res.ok) {
    if (res.status === 401) {
      const refreshResult = await deduplicatedRefresh();
      if (refreshResult === 'ok') {
        const retryController = new AbortController();
        const retryTimeoutId = setTimeout(() => retryController.abort(), UPLOAD_TIMEOUT);
        let r2: Response;
        try {
          r2 = await fetch(`${API_URL}${endpoint}`, {
            method: 'POST',
            body: formData,
            credentials: 'include',
            headers: uploadHeaders,
            signal: retryController.signal,
          });
        } catch (retryErr: unknown) {
          clearTimeout(retryTimeoutId);
          if ((retryErr as Record<string, unknown>).name === 'AbortError') throw new Error('Upload timed out.');
          throw new Error('No connection to server.');
        } finally {
          clearTimeout(retryTimeoutId);
        }
        if (r2.ok) { const t = await r2.text(); if (!t) return null; try { return JSON.parse(t); } catch { throw new Error('Unexpected server response.'); } }
        if (r2.status !== 401) throw new Error(await extractErrorMessage(r2, `Upload error ${r2.status}`));
        if (await verifySessionStillValid()) throw new Error(await extractErrorMessage(r2, 'Upload failed. Please try again.'));
      }
      if (refreshResult === 'network_error') throw new Error('Network error — please check your connection and try again.');
      if (refreshResult === 'rate_limited') throw new Error('Too many requests right now. Please wait a moment and try again.');
      if (await verifySessionStillValid()) throw new Error('Upload failed. Please try again.');
      if (onUnauthorizedCallback) onUnauthorizedCallback();
      setRefreshToken(null);
      throw new Error('Your session has expired. Please log in again.');
    }
    throw new Error(await extractErrorMessage(res, `Upload error ${res.status}`));
  }

  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { throw new Error('Unexpected server response.'); }
}

// ── Binary download helper ────────────────────────────────────────────────────
// Triggers a browser file download for endpoints that return binary data
// (CSV, PDF, etc.) rather than JSON.
export async function apiDownload(endpoint: string, filename: string): Promise<void> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT);
  let res: Response;
  try {
    res = await fetch(`${API_URL}${endpoint}`, {
      credentials: 'include',
      signal: controller.signal,
    });
  } catch (err: unknown) {
    if ((err as Record<string, unknown>).name === 'AbortError') throw new Error('Download timed out.');
    throw new Error('No connection to server.');
  } finally {
    clearTimeout(timeout);
  }

  if (!res.ok) {
    if (res.status === 401) {
      const refreshResult = await deduplicatedRefresh();
      if (refreshResult === 'ok') {
        const r2 = await fetch(`${API_URL}${endpoint}`, { credentials: 'include' });
        if (r2.ok) {
          const blob2 = await r2.blob();
          const url2 = URL.createObjectURL(blob2);
          const a2 = document.createElement('a'); a2.href = url2; a2.download = filename;
          document.body.appendChild(a2); a2.click(); document.body.removeChild(a2); URL.revokeObjectURL(url2);
          return;
        }
        if (r2.status !== 401) throw new Error(`Download failed (${r2.status})`);
        // Retry 401: only treat as a real session loss if the server confirms it.
        if (await verifySessionStillValid()) throw new Error('Download failed. Please try again.');
        // Fall through to the "genuinely expired" branch below.
      }
      // BUG-WEB-1 (2026-04-22): previously this function didn't differentiate
      // between 'rate_limited' and 'expired'. Because the fallthrough called
      // onUnauthorizedCallback(), a 429 on /auth/refresh (noisy session, a
      // tab running AuthContext's proactive refresh, etc.) while the user
      // clicked "Export CSV" was enough to force-logout a still-authenticated
      // session. Mirror the apiFetch branching so each refresh outcome is
      // handled explicitly — only 'expired' + "server agrees session is gone"
      // should trip the logout path.
      if (refreshResult === 'rate_limited') {
        throw new Error('Too many requests right now. Please wait a moment and try again.');
      }
      if (refreshResult === 'network_error') {
        throw new Error('Network error — please check your connection and try again.');
      }
      if (await verifySessionStillValid()) {
        throw new Error('Download failed. Please try again.');
      }
      // 'expired' path — server genuinely doesn't know us anymore.
      if (onUnauthorizedCallback) onUnauthorizedCallback();
      setRefreshToken(null);
      throw new Error('Your session has expired. Please log in again.');
    }
    // 403 typically means a plan-gated feature (e.g. CSV/PDF export requires
    // Plus). Surface a friendly message instead of "Download failed (403)".
    if (res.status === 403) {
      const msg = await extractErrorMessage(res, 'This export is available on Plus or Family plans.');
      throw new Error(msg);
    }
    if (res.status === 429) {
      throw new Error('Too many exports right now. Please wait a moment and try again.');
    }
    throw new Error(await extractErrorMessage(res, `Download failed (${res.status})`));
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ── subscriptionStatus in-flight deduplication ─────────────────────────────
// TrialBanner, AnnualUpgradeModal, AnnualUpgradeBanner, and billing/page all
// call subscriptionStatus() on mount. Without deduplication they fire several
// identical concurrent requests. Sharing one in-flight Promise is enough —
// the reference is cleared as soon as the request settles so the next
// independent call (e.g. after a plan change) always hits the network fresh.
let _subStatusInFlight: Promise<unknown> | null = null;

export const api = {
  // Admin → Activity (sign-ins / referrals / shares)
  getAdminSignIns: (limit = 100, includeTest = false) =>
    apiFetch(`/admin/activity/sign-ins?limit=${limit}&includeTest=${includeTest}`, {}, API_TIMEOUT, true),
  getAdminReferralActivity: (includeTest = false) =>
    apiFetch(`/admin/activity/referrals?includeTest=${includeTest}`, {}, API_TIMEOUT, true),
  getAdminShares: (limit = 200) =>
    apiFetch(`/admin/activity/shares?limit=${limit}`, {}, API_TIMEOUT, true),
  // Auth
  login: (email: string, password: string, rememberMe = false) =>
    apiFetch('/auth/login', { method: 'POST', body: JSON.stringify({ email, password, rememberMe }) }),
  signup: (name: string, email: string, password: string, state: string, country: string, referralCode?: string, phoneNumber?: string) =>
    apiFetch('/auth/signup', { method: 'POST', body: JSON.stringify({ fullName: name, email, password, state, country, referralCode, phoneNumber }) }),
  /**
   * 2026-06-07: web-side Google SSO. POSTs the Google-issued ID token to
   * /auth/google. Backend responds with:
   *   • 200 { success: true, token, refreshToken, userId, email, fullName,
   *           isNewUser, requiresPhoneCapture } on success
   *   • 202 { requiresLinkConfirmation: true, message } when the email
   *     belongs to an existing PASSWORD-signup account and the user must
   *     first click the link sent to their bound email (SEC-AUTH-1).
   *   • 401 invalid token, 403 disabled, 429 rate-limited.
   */
  google: (idToken: string) =>
    apiFetch('/auth/google', { method: 'POST', body: JSON.stringify({ idToken }) }),
  /**
   * 2026-06-07: consume the email-confirmation link from the SEC-AUTH-1
   * flow. Backend GET /auth/google/confirm-link?token=... — on success
   * sets `sso_linked_at` and clears the token; future /auth/google calls
   * mint tokens normally.
   */
  confirmSsoLink: (token: string) => {
    const qs = new URLSearchParams({ token });
    return apiFetch(`/auth/google/confirm-link?${qs.toString()}`, { method: 'GET' });
  },
  // Clears the auth_token httpOnly cookie on the server side.
  // 2026-05-02 fix: empty `{}` body — apiFetch sends Content-Type:
  // application/json on every request, and a POST with that header
  // but no body trips Spring's HTTP message converters / Idempotency
  // filter as malformed and surfaces as a 4xx (this is the same root
  // cause as the auto-category "Apply N suggestions" bug). Same one-
  // liner applied to every empty-body action below — see commit
  // history for the full enumeration.
  logout: () =>
    apiFetch('/auth/logout', { method: 'POST', body: JSON.stringify({}) }),
  // Silently renews the access token using the refresh_token cookie.
  // Returns 'ok' | 'expired' | 'network_error' to let callers distinguish
  // genuine session expiry from transient connectivity issues.
  // Uses deduplicatedRefresh() so concurrent callers share one request.
  refresh: () => deduplicatedRefresh(),
  // R9 audit (2026-04-21): backend now has both GET and POST handlers
  // for /verify-email. The POST variant takes `{token}` in the JSON
  // body, closing CWE-598 (secrets in URLs). Backend logs / Cloudflare
  // / Railway stdout see the path only, not the bearer token. The GET
  // remains for backward compat with pre-R9 emails whose links still
  // hit the web page with the token in the URL — but from the moment
  // the web page captures the token into React state, we POST it.
  verifyEmail: (token: string) =>
    apiFetch('/auth/verify-email', { method: 'POST', body: JSON.stringify({ token }) }),
  resendVerification: (email: string) =>
    apiFetch('/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email }) }),
  forgotPassword: (email: string) =>
    apiFetch('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }),
  resetPassword: (token: string, newPassword: string) =>
    apiFetch('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, newPassword }) }),

  // Assets
  // R14 hardening (2026-04-24): default suppressUnauthorized=true.
  // getAssets + getAssetTotal both fire on mount from /dashboard and
  // /dashboard/assets — a transient 401 on either used to cascade into
  // a forced /login?reason=expired. Same bug class as R12/R13.
  // 2026-06-13: optional size (backend defaults 50, clamps to 200). The
  // transaction asset-link picker passes 200 so a user with >50 assets can
  // still link any of them (ASSET-PICKER-PAGINATION-50). Existing callers omit
  // it and are unchanged.
  getAssets: (suppressUnauthorized = true, size?: number) =>
    apiFetch(size ? `/api/assets/list?size=${size}` : '/api/assets/list', {}, API_TIMEOUT, suppressUnauthorized),
  getAssetTotal: (suppressUnauthorized = true) => apiFetch('/api/assets/total', {}, API_TIMEOUT, suppressUnauthorized),
  // Assets bucketed by category group (Cash / Investments / Real Estate /
  // …) with per-group totals + % of assets. See AssetController#getGroupedAssets.
  getGroupedAssets: (suppressUnauthorized = true) => apiFetch('/api/assets/grouped', {}, API_TIMEOUT, suppressUnauthorized),
  addAsset: (data: Record<string, unknown>) =>
    apiFetch('/api/assets/add', { method: 'POST', body: JSON.stringify(data) }),
  updateAsset: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/assets/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteAsset: (id: number) =>
    apiFetch(`/api/assets/${id}`, { method: 'DELETE' }),

  // Side Hustles (Phase 1 — "Side Hustle" tax tracking, Family-gated).
  // 2026-06-18: parallels the Assets block above. The backend gates WRITES
  // with requireFamilyPlan (403 + fires PAYWALL_SHOWN, user-initiated) and
  // READS with a non-firing hasFamilyPlan check that returns an HTTP-200
  // locked payload {locked:true,requiredPlan:'family'} (never 403, service
  // never consulted) so mount-polled background reads don't trip the paywall
  // analytics or the global-logout path. Reads therefore default
  // suppressUnauthorized=true, exactly like getAssets/getTransactions — see
  // backgroundPollsDoNotLogout.test.ts and the suppressUnauthorized audit rule.
  // Callers must treat a {locked:true} response as "no access" rather than data.
  getSideHustles: (suppressUnauthorized = true) =>
    apiFetch('/api/side-hustles', {}, API_TIMEOUT, suppressUnauthorized),
  getSideHustle: (id: number, suppressUnauthorized = true) =>
    apiFetch(`/api/side-hustles/${id}`, {}, API_TIMEOUT, suppressUnauthorized),
  // year is optional — backend defaults to the current fiscal year per the
  // hustle's taxYearStartMonth.
  getSideHustleSummary: (id: number, year?: number, suppressUnauthorized = true) =>
    apiFetch(
      year !== undefined ? `/api/side-hustles/${id}/summary?year=${year}` : `/api/side-hustles/${id}/summary`,
      {}, API_TIMEOUT, suppressUnauthorized,
    ),
  createSideHustle: (data: Record<string, unknown>) =>
    apiFetch('/api/side-hustles', { method: 'POST', body: JSON.stringify(data) }),
  updateSideHustle: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/side-hustles/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  // DELETE is a soft-archive on the backend (sets archived=true, never nulls
  // business_id on transactions). Still a WRITE → no suppressUnauthorized.
  archiveSideHustle: (id: number) =>
    apiFetch(`/api/side-hustles/${id}`, { method: 'DELETE' }),
  downloadSideHustleCsv: (id: number, slug: string, year?: number) => {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const qs = year !== undefined ? `?year=${year}` : '';
    return apiDownload(`/api/side-hustles/${id}/export/csv${qs}`, `barakah_side_hustle_${slug}_${date}.csv`);
  },
  downloadSideHustlePdf: (id: number, slug: string, year?: number) => {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const qs = year !== undefined ? `?year=${year}` : '';
    return apiDownload(`/api/side-hustles/${id}/export/pdf${qs}`, `barakah_side_hustle_${slug}_${date}.pdf`);
  },

  // Transactions
  getFilteredTransactions: (params: Record<string, string>) =>
    apiFetch(`/api/transactions/filter?${new URLSearchParams(params)}`, {}, API_TIMEOUT, true),
  getTransactions: (type?: string, page?: number, size?: number, search?: string, accountId?: number, suppressUnauthorized = true) => {
    const params = new URLSearchParams();
    if (type) params.set('type', type);
    if (page !== undefined) params.set('page', String(page));
    if (size !== undefined) params.set('size', String(size));
    if (search) params.set('search', search);
    if (accountId !== undefined) params.set('accountId', String(accountId));
    return apiFetch(`/api/transactions/list?${params}`, {}, API_TIMEOUT, suppressUnauthorized);
  },
  // R13 hardening (2026-04-23): suppressUnauthorized=true.
  // TransactionUsageMeter fires this on mount for every free-user surface
  // (dashboard, transactions page, receipts, etc.). It is a NON-CRITICAL
  // mount-time probe — a transient 401 must not cascade into a global logout.
  // Same bug class as R12 (notifications, subscriptionStatus, plaid accounts).
  // Regression test: backgroundPollsDoNotLogout.test.ts.
  getTransactionUsage: (suppressUnauthorized = true) =>
    apiFetch('/api/transactions/usage', {}, API_TIMEOUT, suppressUnauthorized),
  addTransaction: (data: Record<string, unknown>) =>
    apiFetch('/api/transactions/add', { method: 'POST', body: JSON.stringify(data) }),
  updateTransaction: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/transactions/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTransaction: (id: number) =>
    apiFetch(`/api/transactions/${id}`, { method: 'DELETE' }),
  bulkDeleteTransactions: (ids: number[]) =>
    apiFetch('/api/transactions/bulk', { method: 'DELETE', body: JSON.stringify({ ids }) }),
  /**
   * 2026-06-11 (Monarch parity): bulk field update via PATCH on the same
   * /bulk endpoint the delete uses. Takes explicit ids[] plus a partial
   * delta (currently `excludedFromReports`). User-initiated — no
   * suppressUnauthorized, same as the other bulk mutations.
   */
  bulkUpdateTransactions: (ids: number[], data: Record<string, unknown>) =>
    apiFetch('/api/transactions/bulk', { method: 'PATCH', body: JSON.stringify({ ids, ...data }) }),
  /** Get transactions needing review (uncategorized/imported). */
  getReviewQueue: (page = 0, size = 50) =>
    apiFetch(`/api/transactions/review-queue?page=${page}&size=${size}`, {}, API_TIMEOUT, true),
  /** Bulk-categorize multiple transactions. */
  bulkCategorize: (ids: number[], category: string) =>
    apiFetch('/api/transactions/bulk-categorize', { method: 'POST', body: JSON.stringify({ ids, category, reviewStatus: 'reviewed' }) }),
  /**
   * Mark transactions as reviewed without changing category.
   * 2026-05-10 founder report: Review tab had no per-row action to
   * confirm "auto-tag is correct" — bulk-categorize forced overwriting
   * the category. This endpoint just flips reviewStatus to "reviewed".
   */
  markReviewed: (ids: number[]) =>
    apiFetch('/api/transactions/mark-reviewed', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),

  // ── Split transactions (2026-05-10) ────────────────────────────────────
  // Replace all splits for a transaction. Pass an empty array to clear.
  // Sum of splits must equal parent amount within $0.01.
  getTransactionSplits: (id: number) =>
    apiFetch(`/api/transactions/${id}/splits`),
  // Batched lookup for the row-indicator on the transactions page.
  getTransactionSplitsSummary: (ids: number[]) =>
    apiFetch('/api/transactions/splits-summary', {
      method: 'POST',
      body: JSON.stringify({ ids }),
    }),
  setTransactionSplits: (
    id: number,
    splits: { category: string; amount: number; description?: string }[],
  ) =>
    apiFetch(`/api/transactions/${id}/splits`, {
      method: 'POST',
      body: JSON.stringify({ splits }),
    }),
  clearTransactionSplits: (id: number) =>
    apiFetch(`/api/transactions/${id}/splits`, { method: 'DELETE' }),

  // ── Transaction receipts (2026-06-18, Side Hustle Phase 3) ─────────────
  // Attach proof (photo/PDF) to a transaction for tax substantiation.
  // Family-gated, mirroring Side Hustle: WRITES (upload/delete) require
  // requireFamilyPlan (403 + PAYWALL_SHOWN, user-initiated); READS
  // (list/download) use the non-firing hasFamilyPlan → HTTP-200 locked
  // payload {locked:true,requiredPlan:'family'} so mount-polled background
  // reads never trip the paywall analytics or the global-logout path.
  // Callers must treat a {locked:true} response as "no access" not data.
  //
  // Upload: multipart POST to the singular /receipt endpoint, field name
  // "file" (apiUpload's default). Ownership + size + type are enforced
  // server-side; the page also fast-fails oversize/wrong-type files first.
  uploadTransactionReceipt: (id: number, file: File) =>
    apiUpload(`/api/transactions/${id}/receipt`, file, 'file'),
  // List is a READ → suppressUnauthorized=true (mount-adjacent: opened from
  // the edit modal, but the same transactions surface polls in the
  // background). See backgroundPollsDoNotLogout.test.ts + the
  // suppressUnauthorized audit rule. Returns {receipts:[...],count} or the
  // {locked} payload for non-Family users.
  listTransactionReceipts: (id: number, suppressUnauthorized = true) =>
    apiFetch(`/api/transactions/${id}/receipts`, {}, API_TIMEOUT, suppressUnauthorized),
  // Stream the blob. apiDownload already handles 401-refresh + 403 friendly
  // messaging; the filename comes from the receipt metadata so the saved
  // file matches what the user attached.
  downloadTransactionReceipt: (id: number, receiptId: number, filename: string) =>
    apiDownload(`/api/transactions/${id}/receipts/${receiptId}`, filename),
  deleteTransactionReceipt: (id: number, receiptId: number) =>
    apiFetch(`/api/transactions/${id}/receipts/${receiptId}`, { method: 'DELETE' }),

  // ── Subscription cancellation (2026-05-10) ─────────────────────────────
  // Rocket-Money-style: user clicks Cancel → we POST cancel-request
  // (status: "requested"); after they confirm it stuck → mark-cancelled
  // (status: "cancelled" + savings tally); mark-still-active reverts.
  requestSubscriptionCancellation: (params: {
    name: string;
    estMonthlySavings?: number;
    currency?: string;
    cancelUrlUsed?: string;
  }) =>
    apiFetch('/api/subscriptions/cancel-request', {
      method: 'POST',
      body: JSON.stringify(params),
    }),
  markSubscriptionCancelled: (name: string, estMonthlySavings?: number) =>
    apiFetch('/api/subscriptions/mark-cancelled', {
      method: 'POST',
      body: JSON.stringify({ name, estMonthlySavings }),
    }),
  markSubscriptionStillActive: (name: string) =>
    apiFetch('/api/subscriptions/mark-still-active', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  listSubscriptionCancellations: () =>
    apiFetch('/api/subscriptions/cancellations'),
  deleteAllTransactions: (type?: string) => {
    const params = type ? `?type=${encodeURIComponent(type)}` : '';
    return apiFetch(`/api/transactions/all${params}`, { method: 'DELETE' });
  },

  // Budgets
  getBudgets: (month?: number, year?: number, suppressUnauthorized = true) => {
    const params = new URLSearchParams();
    if (month) params.set('month', String(month));
    if (year) params.set('year', String(year));
    return apiFetch(`/api/budgets/list?${params}`, {}, API_TIMEOUT, suppressUnauthorized);
  },
  addBudget: (data: Record<string, unknown>) =>
    apiFetch('/api/budgets/add', { method: 'POST', body: JSON.stringify(data) }),
  updateBudget: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/budgets/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteBudget: (id: number) =>
    apiFetch(`/api/budgets/${id}`, { method: 'DELETE' }),
  copyBudget: (fromMonth: number, fromYear: number, toMonth: number, toYear: number) =>
    apiFetch('/api/budgets/copy-month', { method: 'POST', body: JSON.stringify({ fromMonth, fromYear, toMonth, toYear }) }),
  /** Safe-to-spend: how much free money is left this month after bills + budgets. */
  // R14: mount-fired on /dashboard — suppress 401 to avoid forced logout on transient auth race.
  getSafeToSpend: (suppressUnauthorized = true) => apiFetch('/api/budgets/safe-to-spend', {}, API_TIMEOUT, suppressUnauthorized),
  /** Cash-flow forecast for next N months. */
  getCashFlowForecast: (months = 3) => apiFetch(`/api/budgets/forecast?months=${months}`),

  // Debts
  getDebts: () => apiFetch('/api/debts/list', {}, API_TIMEOUT, true),
  addDebt: (data: Record<string, unknown>) =>
    apiFetch('/api/debts/add', { method: 'POST', body: JSON.stringify(data) }),
  updateDebt: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/debts/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  makeDebtPayment: (id: number, amount: number, paymentDate?: number) =>
    apiFetch(`/api/debts/${id}/payment`, { method: 'POST', body: JSON.stringify(paymentDate ? { amount, paymentDate } : { amount }) }),
  // 2026-06-08 (ERR-UNAUTH-WEB-3): mount-fired on /dashboard/debts.
  getDebtPaymentSuggestions: (suppressUnauthorized = true) =>
    apiFetch('/api/debts/payment-suggestions', {}, API_TIMEOUT, suppressUnauthorized),
  deleteDebt: (id: number) =>
    apiFetch(`/api/debts/${id}`, { method: 'DELETE' }),
  bulkDeleteDebts: (ids: number[]) =>
    apiFetch('/api/debts/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) }),
  deleteAllDebts: () =>
    apiFetch('/api/debts/bulk-delete', { method: 'POST', body: JSON.stringify({ deleteAll: true }) }),
  /**
   * 2026-05-10 — cross-debt snowball vs avalanche simulation. Backend
   * runs a month-by-month sim with proper snowball cascade (freed-up
   * minimums roll into the next target). Returns both strategies +
   * per-month per-debt remaining series for a stacked-bar timeline.
   * Plus plan required.
   */
  getDebtPayoffStrategies: (extraMonthly: number) =>
    apiFetch(`/api/debts/payoff-strategies?extraMonthly=${encodeURIComponent(String(extraMonthly))}`),
  getDebtProjections: (suppressUnauthorized = true) =>
    apiFetch('/api/debts/projections', {}, API_TIMEOUT, suppressUnauthorized),
  // Debt-burden intelligence — debt-to-income ratio + riba-bearing vs
  // riba-free split. See DebtInsightService.java.
  // suppressUnauthorized: mount-fired on /dashboard/debts — a transient 401
  // must not cascade into a forced logout (see backgroundPollsDoNotLogout).
  getDebtBurden: (suppressUnauthorized = true) =>
    apiFetch('/api/debts/burden', {}, API_TIMEOUT, suppressUnauthorized),

  // Bills
  getBills: () => apiFetch('/api/bills/list', {}, API_TIMEOUT, true),
  addBill: (data: Record<string, unknown>) =>
    apiFetch('/api/bills/add', { method: 'POST', body: JSON.stringify(data) }),
  markBillPaid: (id: number) =>
    apiFetch(`/api/bills/${id}/mark-paid`, { method: 'POST', body: JSON.stringify({}) }),
  updateBill: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/bills/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteBill: (id: number) =>
    apiFetch(`/api/bills/${id}`, { method: 'DELETE' }),

  // Recurring transactions
  getRecurringTransactions: () => apiFetch('/api/transactions/recurring', {}, API_TIMEOUT, true),
  toggleRecurring: (id: number) =>
    apiFetch(`/api/transactions/${id}/toggle-recurring`, { method: 'PUT', body: JSON.stringify({}) }),
  processRecurring: () =>
    apiFetch('/api/transactions/process-recurring', { method: 'POST', body: JSON.stringify({}) }),
  // Consolidated month overview (income + bills + credit-card statements).
  getRecurringOverview: (month?: string) =>
    apiFetch(`/api/recurring/overview${month ? `?month=${encodeURIComponent(month)}` : ''}`, {}, API_TIMEOUT, true),

  // Hawl
  getHawl: () => apiFetch('/api/hawl/list', {}, API_TIMEOUT, true),
  addHawl: (data: Record<string, unknown>) =>
    apiFetch('/api/hawl/add', { method: 'POST', body: JSON.stringify(data) }),
  markHawlPaid: (id: number) =>
    apiFetch(`/api/hawl/${id}/mark-paid`, { method: 'POST', body: JSON.stringify({}) }),
  deleteHawl: (id: number) =>
    apiFetch(`/api/hawl/${id}`, { method: 'DELETE' }),
  resetHawl: (id: number, reason?: string, note?: string) =>
    apiFetch(`/api/hawl/${id}/reset`, {
      method: 'POST',
      body: JSON.stringify({ reason, note }),
    }),
  lockHawlZakat: (id: number) =>
    apiFetch(`/api/hawl/${id}/lock-zakat`, { method: 'POST', body: JSON.stringify({}) }),
  unlockHawlZakat: (id: number) =>
    apiFetch(`/api/hawl/${id}/unlock-zakat`, { method: 'POST', body: JSON.stringify({}) }),
  importAssetsToHawl: () =>
    apiFetch('/api/hawl/import-assets', { method: 'POST', body: JSON.stringify({}) }),
  updateHawlStartDate: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/hawl/${id}/start-date`, { method: 'PUT', body: JSON.stringify(data) }),
  setHawlManualWealth: (amount: number, note?: string) =>
    apiFetch('/api/hawl/manual-wealth', {
      method: 'POST',
      body: JSON.stringify({ amount, note }),
    }),
  getHawlHistory: () => apiFetch('/api/hawl/history'),

  // Sadaqah
  // 2026-06-08 (ERR-UNAUTH-WEB-1): mount-fired on /dashboard/sadaqah —
  // a transient 401 must not cascade into a forced logout. Same pattern
  // as getSadaqahInsights below + getAssets/getDebts. Founder report:
  // "Random logouts on the sadaqah/wasiyyah pages".
  getSadaqah: (suppressUnauthorized = true) => apiFetch('/api/sadaqah/list', {}, API_TIMEOUT, suppressUnauthorized),
  getSadaqahStats: (suppressUnauthorized = true) => apiFetch('/api/sadaqah/stats', {}, API_TIMEOUT, suppressUnauthorized),
  // Giving-pattern intelligence — streak, trend, recurring gifts, top
  // recipients. See SadaqahInsightService.java.
  // suppressUnauthorized: mount-fired on /dashboard/sadaqah — a transient
  // 401 must not cascade into a forced logout (see backgroundPollsDoNotLogout).
  getSadaqahInsights: (suppressUnauthorized = true) =>
    apiFetch('/api/sadaqah/insights', {}, API_TIMEOUT, suppressUnauthorized),
  addSadaqah: (data: Record<string, unknown>) =>
    apiFetch('/api/sadaqah/add', { method: 'POST', body: JSON.stringify(data) }),
  deleteSadaqah: (id: number) =>
    apiFetch(`/api/sadaqah/${id}`, { method: 'DELETE' }),

  // Wasiyyah
  // 2026-06-08 (ERR-UNAUTH-WEB-1): mount-fired on /dashboard/wasiyyah,
  // same 401-suppression treatment.
  getWasiyyah: (suppressUnauthorized = true) => apiFetch('/api/wasiyyah/list', {}, API_TIMEOUT, suppressUnauthorized),
  addWasiyyah: (data: Record<string, unknown>) =>
    apiFetch('/api/wasiyyah/add', { method: 'POST', body: JSON.stringify(data) }),
  deleteWasiyyah: (id: number) =>
    apiFetch(`/api/wasiyyah/${id}`, { method: 'DELETE' }),

  // Wasiyyah Obligations (Islamic duties to settle from estate)
  getWasiyyahObligations: (suppressUnauthorized = true) =>
    apiFetch('/api/wasiyyah/obligations/list', {}, API_TIMEOUT, suppressUnauthorized),
  addWasiyyahObligation: (data: Record<string, unknown>) =>
    apiFetch('/api/wasiyyah/obligations/add', { method: 'POST', body: JSON.stringify(data) }),
  updateWasiyyahObligation: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/wasiyyah/obligations/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteWasiyyahObligation: (id: number) =>
    apiFetch(`/api/wasiyyah/obligations/${id}`, { method: 'DELETE' }),

  /** Faraid (Islamic Inheritance) Calculator */
  calculateFaraid: (data: Record<string, unknown>) =>
    apiFetch('/api/wasiyyah/calculate-faraid', { method: 'POST', body: JSON.stringify(data) }),

  /** Islamic inheritance shares by relationship (Surah An-Nisa 4:11-12) */
  getIslamicShares: (suppressUnauthorized = true) =>
    apiFetch('/api/wasiyyah/islamic-shares', {}, API_TIMEOUT, suppressUnauthorized),

  /** Zakat calculation receipt — full transparency of every input and decision. */
  getZakatReceipt: () => apiFetch('/api/zakat/receipt'),

  /** Ibadah Finance Dashboard — aggregated Islamic obligations summary */
  // mount-fired on /dashboard/ibadah — suppress 401 to avoid forced logout.
  getIbadahSummary: (suppressUnauthorized = true) =>
    apiFetch('/api/ibadah/summary', {}, API_TIMEOUT, suppressUnauthorized),

  // Waqf
  // 2026-06-08 (ERR-UNAUTH-WEB-1): mount-fired on /dashboard/waqf.
  getWaqf: (suppressUnauthorized = true) => apiFetch('/api/waqf/list', {}, API_TIMEOUT, suppressUnauthorized),
  addWaqf: (data: Record<string, unknown>) =>
    apiFetch('/api/waqf/add', { method: 'POST', body: JSON.stringify(data) }),
  updateWaqf: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/waqf/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteWaqf: (id: number) =>
    apiFetch(`/api/waqf/${id}`, { method: 'DELETE' }),
  getWaqfDistribution: (suppressUnauthorized = true) =>
    apiFetch('/api/waqf/distribution', {}, API_TIMEOUT, suppressUnauthorized),
  addWaqfBeneficiary: (data: Record<string, unknown>) =>
    apiFetch('/api/waqf/distribution/beneficiary', { method: 'POST', body: JSON.stringify(data) }),
  updateWaqfBeneficiary: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/waqf/distribution/beneficiary/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteWaqfBeneficiary: (id: number) =>
    apiFetch(`/api/waqf/distribution/beneficiary/${id}`, { method: 'DELETE' }),

  // Subscription Detection
  detectSubscriptions: () => apiFetch('/api/subscriptions/detect', {}, API_TIMEOUT, true),

  /** R37 (2026-04-30): mark a detected subscription as a false positive. */
  dismissSubscription: (name: string, reason?: string) =>
    apiFetch('/api/subscriptions/dismiss', {
      method: 'POST',
      body: JSON.stringify({ name, reason }),
    }),

  /** R37 (2026-04-30): undo a dismissal. */
  undismissSubscription: (name: string) =>
    apiFetch('/api/subscriptions/undismiss', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  /** R37 (2026-04-30): bulk-recategorize the underlying transactions for
   *  a detected-subscription group. e.g. "Five Guys" stuck as a
   *  subscription → set category="food" to relabel all matching
   *  transactions and have it stop being flagged. */
  recategorizeSubscription: (name: string, category: string) =>
    apiFetch('/api/subscriptions/recategorize', {
      method: 'POST',
      body: JSON.stringify({ name, category }),
    }),

  // Riba
  scanRiba: () => apiFetch('/api/riba/scan', {}, API_TIMEOUT, true),
  getRibaPurificationStatus: () => apiFetch('/api/zakat/purification-status', {}, API_TIMEOUT, true),
  recordRibaPurification: (amount: number, notes?: string) =>
    apiFetch('/api/zakat/record-purification', { method: 'POST', body: JSON.stringify({ amount, notes }) }),

  // Riba Elimination Journey
  // 2026-06-08 (ERR-UNAUTH-WEB-3): mount-fired on /dashboard/riba AND
  // from the floating AskBarakah assistant (which can be opened from
  // any page) — suppress 401 to avoid forced logout.
  getRibaJourneySummary: (suppressUnauthorized = true) =>
    apiFetch('/api/riba/journey/summary', {}, API_TIMEOUT, suppressUnauthorized),
  getRibaJourneyGoals: (suppressUnauthorized = true) =>
    apiFetch('/api/riba/journey/goals', {}, API_TIMEOUT, suppressUnauthorized),
  createRibaGoal: (data: Record<string, unknown>) =>
    apiFetch('/api/riba/journey/goals', { method: 'POST', body: JSON.stringify(data) }),
  updateRibaGoal: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/riba/journey/goals/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  eliminateRibaGoal: (id: number) =>
    apiFetch(`/api/riba/journey/goals/${id}/eliminate`, { method: 'POST', body: JSON.stringify({}) }),
  getRibaMilestones: (suppressUnauthorized = true) =>
    apiFetch('/api/riba/journey/milestones', {}, API_TIMEOUT, suppressUnauthorized),
  getRibaGoalSuggestions: () => apiFetch('/api/riba/journey/suggestions'),

  // Auto-Categorize
  // mount-fired on /dashboard/categorize — suppress 401 to avoid forced logout.
  reviewCategories: (suppressUnauthorized = true) =>
    apiFetch('/api/categorize/review', {}, API_TIMEOUT, suppressUnauthorized),
  // 2026-05-02 fix: send an explicit empty JSON body. Without it, fetch
  // sends a POST with `Content-Type: application/json` (set by apiFetch
  // for every request) and no payload, which the Idempotency filter +
  // Spring's HTTP message converters can interpret as malformed and
  // surface as a 4xx. Empty `{}` is a valid JSON object and round-trips
  // through both filters cleanly. Same fix below for /transactions/recategorize.
  applyCategories: (minConfidence = 60) =>
    apiFetch(`/api/categorize/apply?minConfidence=${minConfidence}`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  /** Round 32: re-apply R30 keyword overrides to existing transactions. */
  recategorizeMyTransactions: () =>
    apiFetch('/api/transactions/recategorize', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  // mount-fired on /dashboard/categorize — suppress 401 to avoid forced logout.
  getTransactionRules: (suppressUnauthorized = true) =>
    apiFetch('/api/categorize/rules', {}, API_TIMEOUT, suppressUnauthorized),
  createTransactionRule: (data: Record<string, unknown>) =>
    apiFetch('/api/categorize/rules', { method: 'POST', body: JSON.stringify(data) }),
  updateTransactionRule: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/categorize/rules/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTransactionRule: (id: number) =>
    apiFetch(`/api/categorize/rules/${id}`, { method: 'DELETE' }),

  // Zakat — /api/assets/total calls assetService.getTotalWealth() which returns
  // the full zakat calculation: zakatableWealth, zakatDue, breakdown,
  // totalWealthGoldGrams, zakatEligible, currentLunarYear, etc.
  // /api/zakat/calculate is POST-only (manual what-if calc) — NOT for this use case.
  getZakat: (suppressUnauthorized = true) =>
    apiFetch('/api/assets/total', {}, API_TIMEOUT, suppressUnauthorized),
  getZakatPayments: (lunarYear?: number) =>
    apiFetch(`/api/zakat/payments${lunarYear ? `?lunarYear=${lunarYear}` : ''}`, {}, API_TIMEOUT, true),
  addZakatPayment: (data: Record<string, unknown>) =>
    apiFetch('/api/zakat/payments', { method: 'POST', body: JSON.stringify(data) }),
  updateZakatPayment: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/zakat/payments/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteZakatPayment: (id: number) =>
    apiFetch(`/api/zakat/payments/${id}`, { method: 'DELETE' }),
  getNisabInfo: () => apiFetch("/api/zakat/info"),
  calculateZakat: (data: Record<string, unknown>) =>
    apiFetch('/api/zakat/calculate', { method: 'POST', body: JSON.stringify(data) }),
  calculateRetirementZakat: (data: { balance: number; accountType?: string; employerMatchPercent?: number; state?: string }) =>
    apiFetch('/api/zakat/calculate-retirement', { method: 'POST', body: JSON.stringify(data) }),
  // FEATURE 1: Multi-Madhab Nisab Selector
  // R15 hardening: mount-fired from /dashboard/fiqh, must suppress 401.
  getNisabMethodologies: (suppressUnauthorized = true) =>
    apiFetch('/api/zakat/nisab-methodologies', {}, API_TIMEOUT, suppressUnauthorized),
  getNisabMethodology: (suppressUnauthorized = true) =>
    apiFetch('/api/zakat/nisab-methodology', {}, API_TIMEOUT, suppressUnauthorized),
  setNisabMethodology: (methodology: string) =>
    apiFetch('/api/zakat/nisab-methodology', { method: 'POST', body: JSON.stringify({ methodology }) }),
  // FEATURE 2: Zakat al-Fitr Calculator
  getZakatAlFitr: (householdSize: number = 1, currency: string = 'USD') =>
    apiFetch(`/api/zakat/fitr?householdSize=${householdSize}&currency=${currency}`),
  // FEATURE 3: PDF Export
  exportZakatReport: () => apiFetch('/api/zakat/export-report'),
  // FEATURE 4: Supported Currencies
  getSupportedCurrencies: () => apiFetch('/api/zakat/supported-currencies', {}, API_TIMEOUT, true),
  // FEATURE 5: Scholarly References
  getScholarlyReferences: () => apiFetch('/api/zakat/scholarly-references'),

  // Feature 1 (2026-04-18): backfill a zakat year the user paid BEFORE joining
  // Barakah. Creates a permanently-locked snapshot for the given Hijri year.
  markHistoricalZakatPaid: (body: {
    lunarYear: number;
    zakatAmount: number;
    paidAmount: number;
    paidDate?: number; // epoch millis
    currency?: string;
    notes?: string;
  }) => apiFetch('/api/zakat/snapshots/historical-paid', {
    method: 'POST',
    body: JSON.stringify(body),
  }),

  // Savings Goals
  getSavingsGoals: () => apiFetch('/api/savings-goals/list', {}, API_TIMEOUT, true),
  addSavingsGoal: (data: Record<string, unknown>) =>
    apiFetch('/api/savings-goals/add', { method: 'POST', body: JSON.stringify(data) }),
  contributeSavingsGoal: (id: number, amount: number) =>
    apiFetch(`/api/savings-goals/${id}/contribute`, { method: 'POST', body: JSON.stringify({ amount }) }),
  deleteSavingsGoal: (id: number) =>
    apiFetch(`/api/savings-goals/${id}`, { method: 'DELETE' }),

  // Halal Screening
  checkHalal: (symbol: string) => {
    // Validate symbol: alphanumeric, max 10 chars
    if (!symbol || !/^[A-Z0-9]{1,10}$/i.test(symbol.trim())) {
      throw new Error('Invalid stock symbol. Use alphanumeric characters only, max 10 characters.');
    }
    return apiFetch(`/api/halal/check/${encodeURIComponent(symbol.trim())}`);
  },
  // mount-fired on /dashboard/halal — suppress 401 to avoid forced logout.
  getHalalStocks: (params?: { search?: string; sector?: string; compliance?: string; page?: number; size?: number }, suppressUnauthorized = true) => {
    const p = new URLSearchParams();
    if (params?.search) p.set('search', params.search);
    if (params?.sector) p.set('sector', params.sector);
    if (params?.compliance) p.set('compliance', params.compliance);
    if (params?.page !== undefined) p.set('page', String(params.page));
    if (params?.size !== undefined) p.set('size', String(params.size));
    const qs = p.toString();
    return apiFetch(`/api/halal/list${qs ? `?${qs}` : ''}`, {}, API_TIMEOUT, suppressUnauthorized);
  },
  // R15 hardening (2026-04-26): default suppressUnauthorized=true.
  // Both are mount-fired from /dashboard/halal — a 401 during a stale
  // session would silently log the user out without these guards. See
  // /test/backgroundPollsDoNotLogout.test.ts.
  getHalalSectors: (suppressUnauthorized = true) =>
    apiFetch('/api/halal/sectors', {}, API_TIMEOUT, suppressUnauthorized),
  getHalalStats: (suppressUnauthorized = true) =>
    apiFetch('/api/halal/stats', {}, API_TIMEOUT, suppressUnauthorized),
  // User-facing screening freshness badge (last successful daily scan).
  // Mount-fired alongside the rest of /dashboard/halal — same guard.
  getHalalScreeningStatus: (suppressUnauthorized = true) =>
    apiFetch('/api/halal/screening-status', {}, API_TIMEOUT, suppressUnauthorized),

  // Analytics
  getTransactionSummary: (period: string = 'month') =>
    apiFetch(`/api/transactions/summary?period=${period}`, {}, API_TIMEOUT, true),

  getMonthlySummary: (months: number = 13) =>
    apiFetch(`/api/transactions/monthly-summary?months=${months}`, {}, API_TIMEOUT, true),

  /**
   * Per-month breakdown of income and expenses, grouped by category AND
   * by source account. Used by the summary-chart drill-down sheet
   * (Phase 24c, 2026-04-30).
   *
   * @param month YYYY-MM, e.g. "2026-04" — backend rejects other formats.
   */
  getMonthlyDetail: (month: string) =>
    apiFetch(`/api/transactions/monthly-detail?month=${encodeURIComponent(month)}`, {}, API_TIMEOUT, true),

  // ─── Cash Flow (PR 1 backend, PR 3 client wiring) ──────────────────
  // Backed by /api/cashflow/* — see CashflowController.java. Two
  // endpoints: months (rolling N-month window, four pillars per month)
  // and breakdown (per-month income / expense / sadaqah-zakat by
  // category or merchant).
  getCashflowMonths: (range = 13) =>
    apiFetch(`/api/cashflow/months?range=${range}`, {}, API_TIMEOUT, true),
  getCashflowBreakdown: (month: string, dimension: 'category' | 'merchant' = 'category') =>
    apiFetch(`/api/cashflow/breakdown?month=${encodeURIComponent(month)}&dimension=${dimension}`, {}, API_TIMEOUT, true),
  // Auto-detected recurring income streams (paychecks). See
  // IncomeDetectionService.java — read-only, derived from real deposits.
  // suppressUnauthorized: mount-fired on the Cash Flow page — a transient
  // 401 must not cascade into a forced logout (see backgroundPollsDoNotLogout).
  getIncomeStreams: (suppressUnauthorized = true) =>
    apiFetch('/api/cashflow/income-streams', {}, API_TIMEOUT, suppressUnauthorized),

  // Multi-currency
  // defensive: endpoint is public but blanket rule — suppress 401.
  getCurrencyRates: (suppressUnauthorized = true) =>
    apiFetch('/api/currency/rates', {}, API_TIMEOUT, suppressUnauthorized),
  convertCurrency: (from: string, to: string, amount: number) => {
    // Validate currency codes: 3-letter uppercase codes
    if (!from || !/^[A-Z]{3}$/.test(from.trim().toUpperCase())) {
      throw new Error('Invalid source currency code. Use 3-letter uppercase codes (e.g., USD).');
    }
    if (!to || !/^[A-Z]{3}$/.test(to.trim().toUpperCase())) {
      throw new Error('Invalid target currency code. Use 3-letter uppercase codes (e.g., EUR).');
    }
    // Validate amount: must be positive and finite
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('Amount must be a positive number.');
    }
    const params = new URLSearchParams({
      from: from.trim().toUpperCase(),
      to: to.trim().toUpperCase(),
      amount: String(amount),
    });
    return apiFetch(`/api/currency/convert?${params.toString()}`);
  },

  // Push notifications — register FCM device token
  registerFcmToken: (token: string) =>
    apiFetch('/api/notifications/fcm-token', { method: 'POST', body: JSON.stringify({ token }) }, API_TIMEOUT, true),

  // Live Prices
  getCryptoPrice: (symbol: string) => apiFetch(`/api/prices/crypto/${symbol}`, {}, API_TIMEOUT, true),
  getStockPrice: (symbol: string) => apiFetch(`/api/prices/stock/${symbol}`, {}, API_TIMEOUT, true),
  getSupportedCryptos: () => apiFetch('/api/prices/crypto', {}, API_TIMEOUT, true),

  // Investments
  getInvestmentAccounts: () => apiFetch('/api/investments/accounts/list'),
  addInvestmentAccount: (data: Record<string, unknown>) =>
    apiFetch('/api/investments/accounts/add', { method: 'POST', body: JSON.stringify(data) }),
  updateInvestmentAccount: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/investments/accounts/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteInvestmentAccount: (id: number) =>
    apiFetch(`/api/investments/accounts/${id}`, { method: 'DELETE' }),
  getHoldings: (accountId: number) =>
    apiFetch(`/api/investments/accounts/${accountId}/holdings`),
  /** Holdings by accountId — works for Plaid-linked accounts that don't
   *  have an InvestmentAccount row. Powers the per-asset detail page. */
  // mount-fired on the asset detail page — suppress 401 to avoid forced logout.
  getHoldingsByAccount: (accountId: number, suppressUnauthorized = true) =>
    apiFetch(`/api/investments/holdings/by-account?accountId=${accountId}`, {}, API_TIMEOUT, suppressUnauthorized),
  addHolding: (accountId: number, data: Record<string, unknown>) =>
    apiFetch(`/api/investments/accounts/${accountId}/holdings/add`, { method: 'POST', body: JSON.stringify(data) }),
  updateHolding: (id: number, data: Record<string, unknown>) =>
    apiFetch(`/api/investments/holdings/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteHolding: (id: number) =>
    apiFetch(`/api/investments/holdings/${id}`, { method: 'DELETE' }),
  // R14: mount-fired on /dashboard — suppress 401 default.
  getPortfolioSummary: (suppressUnauthorized = true) => apiFetch('/api/investments/portfolio/summary', {}, API_TIMEOUT, suppressUnauthorized),
  getPortfolioHistory: (days: number = 30, suppressUnauthorized = true) =>
    apiFetch(`/api/investments/portfolio/history?days=${days}`, {}, API_TIMEOUT, suppressUnauthorized),

  // Net Worth
  takeNetWorthSnapshot: () => apiFetch('/api/net-worth/snapshot', { method: 'POST', body: JSON.stringify({}) }),
  getNetWorthHistory: (period: string = '6m') => apiFetch(`/api/net-worth/history?period=${period}`, {}, API_TIMEOUT, true),

  // Investments benchmark comparison (2026-05-03). Returns time-series
  // for S&P 500 / US Stocks / US Bonds plus period totals so the
  // /dashboard/investments page can render Monarch's Backtested
  // Performance comparison card.
  // suppressUnauthorized=true: mount-fired from /dashboard/investments;
  // a transient 401 must not cascade into a forced logout (same class
  // as R14 hardening).
  getInvestmentBenchmarks: async (period: string = '1m', suppressUnauthorized = true) => {
    const result = await apiFetch(`/api/investments/benchmark?range=${encodeURIComponent(period.toUpperCase())}&symbol=SPY`, {}, API_TIMEOUT, suppressUnauthorized);
    if (result.benchmarkPlaceholder !== false || result.benchmarkSymbol !== 'SPY') return {series: null};
    return {series: {sp500: (result.benchmark ?? []).map((p: {date: string; percent: number}) => ({date: p.date, percentChange: p.percent})), usStocks: [], usBonds: []}};
  },

  // Forecasting (2026-05-03 — backs /dashboard/forecasting). Multi-scenario
  // (2026-06-17): scenario switcher, real/future dollar toggle, forecast events.
  //
  // All methods UNWRAP the backend envelope so callers receive the inner value:
  //   GET /scenarios          → {scenarios:[...]}  unwrapped → ScenarioDTO[]
  //   GET /scenarios/active   → {scenario:{...}}|{} unwrapped → ScenarioDTO|null
  //   POST/PUT /scenarios     → {scenario:{...}}   unwrapped → ScenarioDTO
  //   POST /activate          → {scenario:{...}}   unwrapped → ScenarioDTO
  //   GET /projection         → {scenarioId,inflationMode,inflationRate,points:[...]} returned as-is
  //   GET /events             → {events:[...]}     unwrapped → ForecastEventDTO[]
  //   POST/PUT /events        → {event:{...}}      unwrapped → ForecastEventDTO
  getActiveForecastScenario: async () => {
    const res = await apiFetch('/api/forecasting/scenarios/active', {}, API_TIMEOUT, true) as { scenario?: unknown } | null;
    return (res && typeof res === 'object' && 'scenario' in res ? res.scenario : null) ?? null;
  },
  // List all scenarios for the switcher — suppressUnauthorized (mount-fired).
  // Returns ScenarioDTO[] (unwrapped from {scenarios:[...]}).
  getForecastScenarios: async () => {
    const res = await apiFetch('/api/forecasting/scenarios', {}, API_TIMEOUT, true) as { scenarios?: unknown[] } | null;
    return (res && Array.isArray(res.scenarios) ? res.scenarios : []) as unknown[];
  },
  // Create a new scenario. makeActive optionally sets it as active.
  // Returns ScenarioDTO (unwrapped from {scenario:{...}}).
  createForecastScenario: async (data: {
    name: string;
    currentAge: number;
    retirementAge: number;
    hajjYearsFromNow: number;
    monthlyContribution: number;
    annualReturnPct: number;
    inflationMode?: 'today' | 'future';
    inflationRate?: number;
    makeActive?: boolean;
  }) => {
    const res = await apiFetch('/api/forecasting/scenarios', { method: 'POST', body: JSON.stringify(data) }) as { scenario?: unknown } | null;
    return (res && typeof res === 'object' && 'scenario' in res ? res.scenario : res) ?? null;
  },
  // Partial-update an existing scenario (auto-save path).
  // Returns ScenarioDTO (unwrapped from {scenario:{...}}).
  updateForecastScenario: async (id: number, data: Record<string, unknown>) => {
    const res = await apiFetch(`/api/forecasting/scenarios/${id}`, { method: 'PUT', body: JSON.stringify(data) }) as { scenario?: unknown } | null;
    return (res && typeof res === 'object' && 'scenario' in res ? res.scenario : res) ?? null;
  },
  deleteForecastScenario: (id: number) =>
    apiFetch(`/api/forecasting/scenarios/${id}`, { method: 'DELETE' }),
  // Returns ScenarioDTO (unwrapped from {scenario:{...}}).
  activateForecastScenario: async (id: number) => {
    const res = await apiFetch(`/api/forecasting/scenarios/${id}/activate`, { method: 'POST', body: JSON.stringify({}) }) as { scenario?: unknown } | null;
    return (res && typeof res === 'object' && 'scenario' in res ? res.scenario : res) ?? null;
  },
  // Server-side projection endpoint (multi-scenario aware).
  // suppressUnauthorized because it fires on slider change (mount-adjacent).
  // Returns the full envelope {scenarioId, inflationMode, inflationRate, points:[...]} as-is —
  // page.tsx already destructures result.points directly.
  getForecastProjection: (scenarioId: number, initialNetWorth: number, years: number) =>
    apiFetch(
      `/api/forecasting/scenarios/${scenarioId}/projection?initialNetWorth=${initialNetWorth}&years=${years}`,
      {},
      API_TIMEOUT,
      true,
    ),
  getForecastBaseline: (months = 12) =>
    apiFetch(`/api/forecasting/baseline?months=${encodeURIComponent(String(months))}`, {}, API_TIMEOUT, true),
  getForecastRunway: (months = 6, startingCash?: number) => {
    const params = new URLSearchParams({ months: String(months) });
    if (startingCash !== undefined) params.set('startingCash', String(startingCash));
    return apiFetch(`/api/forecasting/runway?${params.toString()}`, {}, API_TIMEOUT, true);
  },
  getForecastScenarioComparison: (initialNetWorth: number, years = 35, scenarioIds?: number[]) => {
    const params = new URLSearchParams({
      initialNetWorth: String(initialNetWorth),
      years: String(years),
    });
    if (scenarioIds && scenarioIds.length > 0) params.set('scenarioIds', scenarioIds.join(','));
    return apiFetch(`/api/forecasting/scenarios/compare?${params.toString()}`, {}, API_TIMEOUT, true);
  },
  // Forecast events (income/expense entries with growth modes).
  // Returns ForecastEventDTO[] (unwrapped from {events:[...]}).
  getForecastEvents: async (scenarioId: number) => {
    const res = await apiFetch(`/api/forecasting/scenarios/${scenarioId}/events`, {}, API_TIMEOUT, true) as { events?: unknown[] } | null;
    return (res && Array.isArray(res.events) ? res.events : []) as unknown[];
  },
  // Returns ForecastEventDTO (unwrapped from {event:{...}}).
  createForecastEvent: async (scenarioId: number, data: {
    label: string;
    type: 'income' | 'expense';
    annualAmount: number;
    growthMode: 'inflation' | 'custom' | 'flat';
    customGrowthRate?: number | null;
    startYearOffset: number;
    endYearOffset: number;
    sortOrder?: number;
  }) => {
    const res = await apiFetch(`/api/forecasting/scenarios/${scenarioId}/events`, { method: 'POST', body: JSON.stringify(data) }) as { event?: unknown } | null;
    return (res && typeof res === 'object' && 'event' in res ? res.event : res) ?? null;
  },
  // Returns ForecastEventDTO (unwrapped from {event:{...}}).
  updateForecastEvent: async (scenarioId: number, eventId: number, data: Record<string, unknown>) => {
    const res = await apiFetch(`/api/forecasting/scenarios/${scenarioId}/events/${eventId}`, { method: 'PUT', body: JSON.stringify(data) }) as { event?: unknown } | null;
    return (res && typeof res === 'object' && 'event' in res ? res.event : res) ?? null;
  },
  deleteForecastEvent: (scenarioId: number, eventId: number) =>
    apiFetch(`/api/forecasting/scenarios/${scenarioId}/events/${eventId}`, { method: 'DELETE' }),
  // Legacy create-or-update helper kept for backward compat; new code uses
  // createForecastScenario / updateForecastScenario above.
  saveForecastScenario: (data: {
    id?: number;
    name?: string;
    currentAge: number;
    retirementAge: number;
    hajjYearsFromNow: number;
    monthlyContribution: number;
    annualReturnPct: number;
  }) =>
    apiFetch('/api/forecasting/scenarios', { method: 'POST', body: JSON.stringify(data) }),

  // Shared Finances
  // mount-fired on /dashboard/shared — suppress 401 to avoid forced logout.
  getSharedGroups: (suppressUnauthorized = true) =>
    apiFetch('/api/shared/groups/list', {}, API_TIMEOUT, suppressUnauthorized),
  getGroupDetails: (groupId: number) => apiFetch(`/api/shared/groups/${groupId}`),
  createSharedGroup: (data: Record<string, unknown>) =>
    apiFetch('/api/shared/groups/create', { method: 'POST', body: JSON.stringify(data) }),
  joinSharedGroup: (inviteCode: string) =>
    apiFetch('/api/shared/groups/join', { method: 'POST', body: JSON.stringify({ inviteCode }) }),
  updateSharedGroup: (groupId: number, data: Record<string, unknown>) =>
    apiFetch(`/api/shared/groups/${groupId}`, { method: 'PUT', body: JSON.stringify(data) }),
  leaveSharedGroup: (groupId: number) =>
    apiFetch(`/api/shared/groups/${groupId}/leave`, { method: 'POST', body: JSON.stringify({}) }),
  deleteSharedGroup: (groupId: number) =>
    apiFetch(`/api/shared/groups/${groupId}`, { method: 'DELETE' }),
  getGroupTransactions: (groupId: number) =>
    apiFetch(`/api/shared/groups/${groupId}/transactions`),
  addGroupTransaction: (groupId: number, data: Record<string, unknown>) =>
    apiFetch(`/api/shared/groups/${groupId}/transactions/add`, { method: 'POST', body: JSON.stringify(data) }),
  deleteGroupTransaction: (groupId: number, txId: number) =>
    apiFetch(`/api/shared/groups/${groupId}/transactions/${txId}`, { method: 'DELETE' }),
  getGroupSummary: (groupId: number) =>
    apiFetch(`/api/shared/groups/${groupId}/summary`),
  getSharedBudgets: (groupId: number) =>
    apiFetch(`/api/shared/groups/${groupId}/budgets`),
  addSharedBudget: (groupId: number, data: Record<string, unknown>) =>
    apiFetch(`/api/shared/groups/${groupId}/budgets`, { method: 'POST', body: JSON.stringify(data) }),
  deleteSharedBudget: (groupId: number, budgetId: number) =>
    apiFetch(`/api/shared/groups/${groupId}/budgets/${budgetId}`, { method: 'DELETE' }),
  getSharedGoals: (groupId: number) =>
    apiFetch(`/api/shared/groups/${groupId}/goals`),
  addSharedGoal: (groupId: number, data: Record<string, unknown>) =>
    apiFetch(`/api/shared/groups/${groupId}/goals`, { method: 'POST', body: JSON.stringify(data) }),
  contributeSharedGoal: (groupId: number, goalId: number, amount: number) =>
    apiFetch(`/api/shared/groups/${groupId}/goals/${goalId}/contribute`, { method: 'POST', body: JSON.stringify({ amount }) }),
  deleteSharedGoal: (groupId: number, goalId: number) =>
    apiFetch(`/api/shared/groups/${groupId}/goals/${goalId}`, { method: 'DELETE' }),

  // Family Estate Sharing
  getFamilyEstate: (groupId: number) =>
    apiFetch(`/api/shared/groups/${groupId}/estate`),
  getEstateSharingStatus: () =>
    apiFetch('/api/shared/estate-sharing'),
  setEstateSharing: (enabled: boolean) =>
    apiFetch('/api/shared/estate-sharing', { method: 'PUT', body: JSON.stringify({ enabled }) }),

  // Ramadan
  // R15 hardening (2026-04-26): default suppressUnauthorized=true.
  // Mount-fired from /dashboard/ramadan; without the guard a stale-session
  // 401 silently logs the user out.
  getRamadanGoals: (suppressUnauthorized = true) =>
    apiFetch('/api/ramadan/goals', {}, API_TIMEOUT, suppressUnauthorized),
  // Most-recent completed Ramadan vs. ordinary months — spending + giving.
  // See RamadanInsightService.java.
  getRamadanSpendingComparison: (suppressUnauthorized = true) =>
    apiFetch('/api/ramadan/spending-comparison', {}, API_TIMEOUT, suppressUnauthorized),
  saveRamadanGoals: (data: Record<string, unknown>) =>
    apiFetch('/api/ramadan/goals', { method: 'PUT', body: JSON.stringify(data) }),

  // Profile
  getProfile: (suppressUnauthorized = true) => apiFetch('/auth/profile', {}, API_TIMEOUT, suppressUnauthorized),
  updateProfile: (data: Record<string, unknown>) =>
    apiFetch('/auth/update-profile', { method: 'PUT', body: JSON.stringify(data) }),
  completeProfile: (phoneNumber: string, country: string) =>
    apiFetch('/auth/phone', { method: 'POST', body: JSON.stringify({ phoneNumber, country }) }),
  // Round 23: server-side guided-setup completion. Client POSTs here
  // when the setup flow finishes; backend sets setup_completed_at on
  // the user row and returns the timestamp. Idempotent — re-submits
  // don't change the first-recorded time.
  markSetupComplete: (options?: { skipped?: boolean }) =>
    apiFetch('/auth/setup-complete', { method: 'POST', body: JSON.stringify(options ?? {}) }) as Promise<{
      success: boolean;
      setupCompletedAt: number;
      trialGranted?: boolean;
      plan?: string;
      subscriptionStatus?: string;
      planExpiresAt?: number | null;
    }>,
  // 2026-05-10 (SEC-001 v2): account deletion requires the typed
  // phrase "DELETE" only. NO password — Apple App Store §5.1.1(v)
  // and Google Play's data-deletion policy reject apps that gate
  // deletion behind a password challenge. The typed phrase is the
  // sole accidental-click safeguard (Stripe / Wise / Mercury all
  // use the same pattern). Backend returns 400 +
  // code=delete_confirm_required when the phrase is wrong/missing.
  deleteAccount: (body: {
    confirmPhrase: string;
    reason?: string;
    note?: string;
    remarketingOptedIn?: boolean;
  }) =>
    apiFetch('/auth/delete-account', {
      method: 'DELETE',
      body: JSON.stringify(body),
    }),

  exportData: () => apiFetch('/auth/export-data'),

  // Barakah Score
  getBarakahScore: () => apiFetch('/api/barakah-score', {}, API_TIMEOUT, true),

  // Notifications
  //
  // 2026-04-22 session-bug fix: both getters default to suppressUnauthorized=true.
  // Rationale: these are BACKGROUND polls — NotificationBell fires
  // getUnreadNotifications every 2 min while the user sits on any dashboard
  // page (including admin). If any single poll returns 401 while the silent
  // refresh transiently fails (a race with another tab's refresh, a noisy
  // network, Stripe-webhook-induced session rotation mid-poll, etc.), the
  // default-false path triggers onUnauthorizedCallback and force-logs the
  // user out — even though they're ACTIVE in the app. This is what was
  // kicking Basiru to /login?reason=expired every ~10-15 min.
  //
  // A 401 on a background poll should NEVER force a logout. The real
  // session check happens the next time the user clicks something; that
  // request goes through the full refresh flow + verifySessionStillValid
  // gate, and correctly logs them out ONLY if the server confirms the
  // session is genuinely dead.
  getNotifications: (page = 0, suppressUnauthorized = true) =>
    apiFetch(`/api/notifications?page=${page}`, {}, API_TIMEOUT, suppressUnauthorized),
  getUnreadNotifications: (suppressUnauthorized = true) =>
    apiFetch('/api/notifications/unread', {}, API_TIMEOUT, suppressUnauthorized),
  markNotificationRead: (id: number) =>
    apiFetch(`/api/notifications/${id}/read`, { method: 'PUT', body: JSON.stringify({}) }, API_TIMEOUT, true),
  markAllNotificationsRead: () =>
    apiFetch('/api/notifications/read-all', { method: 'PUT', body: JSON.stringify({}) }, API_TIMEOUT, true),
  deleteNotification: (id: number) =>
    apiFetch(`/api/notifications/${id}`, { method: 'DELETE' }, API_TIMEOUT, true),

  // Preferences & lifecycle
  getPreferences: () => apiFetch('/api/preferences', {}, API_TIMEOUT, true),
  updatePreferences: (data: Record<string, unknown>) =>
    apiFetch('/api/preferences', { method: 'PUT', body: JSON.stringify(data) }),
  lifecycleHeartbeat: (data: { platform?: string; appVersion?: string; timeZone?: string; route?: string }) => {
    // 2026-05-10 (impersonation fix): no-op the heartbeat while
    // impersonating. The target user's lastSeenAt should reflect
    // their own activity, not the support session's polling cadence.
    if (typeof window !== 'undefined') {
      try {
        if (sessionStorage.getItem('barakah_support_token')) {
          return Promise.resolve(null);
        }
      } catch { /* sessionStorage may be disabled */ }
    }
    return apiFetch('/api/lifecycle/heartbeat', { method: 'POST', body: JSON.stringify(data) }, API_TIMEOUT, true);
  },
  // R12 hardening (2026-04-22): lifecycleTrackEvent is fire-and-forget
  // analytics. A 401 on an analytics POST must NEVER bounce the user out
  // — the next user-initiated API call will surface a genuinely dead
  // session through the proper refresh + verifySessionStillValid flow.
  // Same rationale as getNotifications / getUnreadNotifications post
  // the NotificationBell fix (commit 57a4945).
  //
  // 2026-05-10 (impersonation fix): also no-op while impersonating —
  // event payloads include "plan", "route", etc. attributed to the
  // TARGET user, but the click was the founder's. Pollutes the
  // target's funnel analytics + activation events. Drop them entirely
  // during support mode.
  lifecycleTrackEvent: (eventType: string, metadata?: Record<string, unknown>, source = 'web') => {
    if (typeof window !== 'undefined') {
      try {
        if (sessionStorage.getItem('barakah_support_token')) {
          return Promise.resolve(null);
        }
      } catch { /* sessionStorage may be disabled */ }
    }
    return apiFetch('/api/lifecycle/events', {
      method: 'POST',
      body: JSON.stringify({ eventType, metadata: metadata ?? {}, source }),
    }, API_TIMEOUT, true);
  },
  getLifecycleSummary: () => apiFetch('/api/lifecycle/summary'),
  lifecycleCancelIntent: (context = 'billing') =>
    apiFetch('/api/lifecycle/cancel-intent', { method: 'POST', body: JSON.stringify({ context }) }),
  acceptSaveOffer: () =>
    apiFetch('/api/lifecycle/save-offer/accept', { method: 'POST', body: JSON.stringify({}) }),

  // Admin — all admin calls suppress the global logout so that a 401
  // (e.g. expired token) shows a "session expired" prompt on the admin page
  // instead of silently logging the user out site-wide.
  getAdminUserCount: () => apiFetch('/admin/user-count', {}, API_TIMEOUT, true),
  getAdminUsers: (
    page = 0,
    size = 50,
    sort = 'createdAt',
    dir: 'asc' | 'desc' = 'desc',
    country = '',
    activity = '',
    status = '',
  ) => {
    const qs = new URLSearchParams({ page: String(page), size: String(size), sort, dir });
    if (country) qs.set('country', country);
    if (activity && activity !== 'all') qs.set('activity', activity);
    if (status) qs.set('status', status);
    return apiFetch(`/admin/active-users?${qs.toString()}`, {}, API_TIMEOUT, true);
  },
  /**
   * Full-database admin user search — hits the server so it works across ALL
   * users, not just the current page. Searches email, name, country, state,
   * plan, subscriptionStatus, and signupSource (e.g. "test", "e2e", "longsmile").
   * Honours the same effective-country + activity filters as the list (P0.5)
   * so filtered search stays full-database, not current-page only.
   */
  adminSearchUsers: (q: string, page = 0, size = 50, country = '', activity = '', status = '') => {
    const qs = new URLSearchParams({ q, page: String(page), size: String(size) });
    if (country) qs.set('country', country);
    if (activity && activity !== 'all') qs.set('activity', activity);
    if (status) qs.set('status', status);
    return apiFetch(`/admin/users/search?${qs.toString()}`, {}, API_TIMEOUT, true);
  },
  /**
   * Returns ALL unverified users (email_verified = false), newest first.
   * No pagination — the unverified set is bounded and the admin "Unverified"
   * tab needs the full list to match the badge count from /admin/overview.
   * Without this, the tab was filtering /admin/active-users client-side and
   * missing unverified rows that didn't land on page 1.
   */
  getBillingProviderAudit: () => apiFetch('/admin/billing-provider-audit', {}, API_TIMEOUT, true),
  runBillingProviderAudit: () => apiFetch('/admin/billing-provider-audit', {method: 'POST'}, API_TIMEOUT, true),
  adminGetUnverifiedUsers: () =>
    apiFetch('/admin/unverified-users', {}, API_TIMEOUT, true),
  adminResetPassword: (userId: number) =>
    apiFetch(`/admin/users/${userId}/reset-password`, { method: 'POST', body: JSON.stringify({}) }, API_TIMEOUT, true),
  adminResendVerification: (userId: number) =>
    apiFetch(`/admin/users/${userId}/resend-verification`, { method: 'POST', body: JSON.stringify({}) }, API_TIMEOUT, true),
  adminUpdatePlan: (userId: number, plan: string) =>
    apiFetch(`/admin/users/${userId}/plan`, { method: 'PUT', body: JSON.stringify({ plan }) }, API_TIMEOUT, true),
  adminGrantTrial: (userId: number, plan: string, durationDays: number, sendEmail: boolean) =>
    apiFetch(`/admin/users/${userId}/grant-trial`, { method: 'POST', body: JSON.stringify({ plan, durationDays, sendEmail }) }, API_TIMEOUT, true),
  adminDeleteUser: (userId: number) =>
    apiFetch(`/admin/users/${userId}`, { method: 'DELETE' }, API_TIMEOUT, true),
  adminWipeFinancialData: (userId: number) =>
    apiFetch(`/admin/users/${userId}/wipe-financial-data`, { method: 'POST', body: JSON.stringify({}) }, API_TIMEOUT, true),
  adminUpdateUserLocale: (userId: number, locale: string) =>
    apiFetch(`/admin/users/${userId}/locale`, { method: 'PUT', body: JSON.stringify({ locale }) }, API_TIMEOUT, true),
  adminLocaleAudit: () =>
    apiFetch('/admin/locale-audit', {}, API_TIMEOUT, true),
  adminLocaleAuditUsers: (locale: string, page = 0, size = 100) =>
    apiFetch(`/admin/locale-audit/users?locale=${encodeURIComponent(locale)}&page=${page}&size=${size}`, {}, API_TIMEOUT, true),
  adminVerifyEmail: (userId: number) =>
    apiFetch(`/admin/users/${userId}/verify-email`, { method: 'POST', body: JSON.stringify({}) }, API_TIMEOUT, true),
  /**
   * Admin: correct a user's email when they typo'd at signup and can't
   * verify. `markVerified=true` skips the new verification email (admin
   * asserts ownership out-of-band, e.g. over the phone). `markVerified`
   * false or undefined → user is set unverified + a fresh verification
   * email goes out to the corrected address.
   */
  adminUpdateUserEmail: (userId: number, email: string, opts?: { markVerified?: boolean; reason?: string }) =>
    apiFetch(
      `/admin/users/${userId}/email`,
      {
        method: 'PUT',
        body: JSON.stringify({
          email,
          markVerified: opts?.markVerified ?? false,
          reason: opts?.reason ?? undefined,
        }),
      },
      API_TIMEOUT,
      true,
    ),

  /**
   * 2026-05-10 founder-CRM: issue a Stripe customer-level discount
   * to a specific user (closes the trial-expiring call workflow).
   * Exactly one of percentOff or amountOffCents must be set. Backend
   * creates an ad-hoc Stripe Coupon + attaches to the user's customer.
   */
  adminIssueCoupon: (
    userId: number,
    params: {
      percentOff?: number;
      amountOffCents?: number;
      currency?: string;
      duration: 'once' | 'repeating' | 'forever';
      durationInMonths?: number;
      name?: string;
      reason?: string;
      sendEmail?: boolean;
    },
  ) =>
    apiFetch(
      `/admin/users/${userId}/coupon`,
      { method: 'POST', body: JSON.stringify(params) },
      API_TIMEOUT,
      true,
    ),
  adminGetUserActivity: (userId: number) =>
    apiFetch(`/admin/users/${userId}/activity`, {}, API_TIMEOUT, true),

  /** R37 (2026-04-30): admin drilldown — list one user's transactions.
   *  Used by the AdminUserTransactionsModal opened from the activity
   *  card's transaction count. */
  adminGetUserTransactions: (userId: number, limit = 100, offset = 0) =>
    apiFetch(
      `/admin/users/${userId}/transactions?limit=${limit}&offset=${offset}`,
      {}, API_TIMEOUT, true,
    ),

  // 2026-05-05: admin user-edits-on-behalf-of-user. Founder ask:
  // "Admin has to be very robust — most users will need help and
  // can't do these items themselves." Endpoints below let support
  // staff fix mis-categorized transactions, correct asset values,
  // and scroll the full lifecycle journey for one user. Matching
  // PUT /admin/users/{id}/transactions/{txnId} +
  // PUT /admin/users/{id}/assets/{assetId} +
  // GET /admin/users/{id}/journey on the backend.
  adminGetUserJourney: (userId: number, limit = 100, offset = 0) =>
    apiFetch(
      `/admin/users/${userId}/journey?limit=${limit}&offset=${offset}`,
      {}, API_TIMEOUT, true,
    ),
  adminGetUserAssets: (userId: number) =>
    apiFetch(`/admin/users/${userId}/assets`, {}, API_TIMEOUT, true),
  adminUpdateUserAsset: (userId: number, assetId: number, patch: Record<string, unknown>) =>
    apiFetch(
      `/admin/users/${userId}/assets/${assetId}`,
      { method: 'PUT', body: JSON.stringify(patch) },
      API_TIMEOUT, true,
    ),
  adminUpdateUserTransaction: (userId: number, txnId: number, patch: Record<string, unknown>) =>
    apiFetch(
      `/admin/users/${userId}/transactions/${txnId}`,
      { method: 'PUT', body: JSON.stringify(patch) },
      API_TIMEOUT, true,
    ),
  adminDeleteUserTransaction: (userId: number, txnId: number) =>
    apiFetch(
      `/admin/users/${userId}/transactions/${txnId}`,
      { method: 'DELETE' },
      API_TIMEOUT, true,
    ),

  /** R37 (2026-04-30): admin drilldown — list one user's zakat payments. */
  adminGetUserZakatPayments: (userId: number, limit = 100) =>
    apiFetch(
      `/admin/users/${userId}/zakat-payments?limit=${limit}`,
      {}, API_TIMEOUT, true,
    ),

  /** R39 (2026-05-01): admin diagnostic — view a user's email-retry-queue
   *  state. Returns last 20 entries plus totalAbandoned/totalPending counts.
   *  Used for support cases like "I'm not getting password reset emails" —
   *  surfaces stuck queue entries that the dispatcher gave up on. */
  adminGetUserEmailQueue: (userId: number) =>
    apiFetch(`/admin/users/${userId}/email-queue`, {}, API_TIMEOUT, true),

  /** R39 (2026-05-01): admin "unstick" — flip every abandoned email
   *  for the user back to pending so the scheduler retries within ~2min.
   *  Returns count of unstuck entries. */
  adminUnstickUserEmailQueue: (userId: number) =>
    apiFetch(`/admin/users/${userId}/email-queue/unstick`, { method: 'POST', body: JSON.stringify({}) }, API_TIMEOUT, true),
  adminGetUserHawlReport: (userId: number) =>
    apiFetch(`/admin/users/${userId}/hawl-report`, {}, API_TIMEOUT, true),

  // ── Founder-CRM admin notes (2026-05-06) ───────────────────────────────
  // Per-user notes (timeline view inside AdminUserDetailModal) +
  // cross-user search by tag (/dashboard/admin/notes page) +
  // tag-frequency aggregate (scorecard widget).
  adminGetUserNotes: (userId: number, page = 0, size = 50) =>
    apiFetch(`/admin/users/${userId}/notes?page=${page}&size=${size}`, {}, API_TIMEOUT, true),
  adminCreateUserNote: (userId: number, text: string, tags: string[]) =>
    apiFetch(
      `/admin/users/${userId}/notes`,
      { method: 'POST', body: JSON.stringify({ text, tags }) },
      API_TIMEOUT,
      true,
    ),
  adminDeleteNote: (noteId: number) =>
    apiFetch(`/admin/notes/${noteId}`, { method: 'DELETE' }, API_TIMEOUT, true),
  adminListNotesByTag: (tag?: string, days = 365, limit = 200) => {
    const qs = new URLSearchParams();
    if (tag) qs.set('tag', tag);
    qs.set('days', String(days));
    qs.set('limit', String(limit));
    return apiFetch(`/admin/notes?${qs.toString()}`, {}, API_TIMEOUT, true);
  },
  adminGetNoteTagFrequency: (days = 30) =>
    apiFetch(`/admin/notes/tag-frequency?days=${days}`, {}, API_TIMEOUT, true),
  adminGetDeletedUsers: (page = 0, size = 50) =>
    apiFetch(`/admin/deleted-users?page=${page}&size=${size}`, {}, API_TIMEOUT, true),
  adminGetChurnAnalysis: () =>
    apiFetch('/admin/churn-analysis', {}, API_TIMEOUT, true),
  adminGetEmailLog: (status: string = 'all', page: number = 0, size: number = 100) =>
    apiFetch(`/admin/email-log?status=${status}&page=${page}&size=${size}`, {}, API_TIMEOUT, true),
  adminGetEmailLogEntry: (id: number) =>
    apiFetch(`/admin/email-log/${id}`, {}, API_TIMEOUT, true),
  // Admin audit-log viewer (audit_logs table, written by AuditService —
  // ADMIN_* campaign save/send/test, note create/delete, impersonation).
  // Backend: GET /admin/audit-log?page=&size=&action=&actorId=  (admin-only).
  adminGetAuditLog: (
    page = 0,
    size = 50,
    action?: string,
    actorId?: number,
  ) => {
    const qs = new URLSearchParams();
    qs.set('page', String(page));
    qs.set('size', String(size));
    if (action) qs.set('action', action);
    if (actorId != null) qs.set('actorId', String(actorId));
    return apiFetch(`/admin/audit-log?${qs.toString()}`, {}, API_TIMEOUT, true);
  },
  /**
   * Bulk-delete stale failed email_log rows older than N days. Default 7.
   * Returns { deleted: number, olderThanDays: number }.
   */
  adminCleanupFailedEmailLog: (olderThanDays = 7) =>
    apiFetch(`/admin/email-log/cleanup-failed?olderThanDays=${olderThanDays}`, {
      method: 'POST',
    }, API_TIMEOUT, true),
  getAdminAnalytics: () => apiFetch('/admin/analytics', {}, API_TIMEOUT, true),
  getAdminFunnel: (days = 30) =>
    apiFetch(`/admin/funnel?days=${days}`, {}, API_TIMEOUT, true),
  getAdminConversionQueues: (days = 30, limit = 8) =>
    apiFetch(`/admin/conversion-queues?days=${days}&limit=${limit}`, {}, API_TIMEOUT, true),
  /**
   * 2026-05-18 release-polish (admin gap #7): drill into a funnel stage to
   * see which users are sitting there. Returns up to `limit` user IDs +
   * lightweight profile snippets (email, name, plan, status, createdAt).
   * Stage must be one of the canonical event-type names enforced by
   * AdminAnalyticsController.FUNNEL_STAGE_NAMES.
   */
  getAdminFunnelUsersInStage: (stage: string, days = 30, limit = 50) =>
    apiFetch(
      `/admin/funnel/users-in-stage/${encodeURIComponent(stage)}?days=${days}&limit=${limit}`,
      {},
      API_TIMEOUT,
      true,
    ),
  /**
   * 2026-05-18 release-polish (admin gap #9): daily KPI snapshots feed.
   * Returns trailing weeks×7 daily rows + WoW deltas (latest vs
   * 7-days-prior) for totalUsers / paidUsers / activeCount / trialCount /
   * mrrCents / arrCents. UI uses it for the scorecard sparkline + WoW
   * delta chips.
   */
  getAdminKpiSnapshots: (weeks = 8) =>
    apiFetch(`/admin/kpi-snapshots?weeks=${weeks}`, {}, API_TIMEOUT, true),
  getAdminGrowth: (days = 30, since?: number, until?: number) => {
    const qs = new URLSearchParams();
    qs.set('days', String(days));
    if (since) qs.set('since', String(since));
    if (until) qs.set('until', String(until));
    return apiFetch(`/admin/growth?${qs.toString()}`, {}, API_TIMEOUT, true);
  },
  /**
   * Acquisition-channel breakdown for retargeting. Backend aggregates signups
   * by UTM / referral / referer-host in the given window and joins to
   * upgrades so the admin can see channel ROI, not just channel volume.
   * See com.barakah.controller.AdminAnalyticsController#getAcquisition.
   */
  getAdminAcquisition: (days = 30, since?: number, until?: number) => {
    const qs = new URLSearchParams();
    qs.set('days', String(days));
    if (since) qs.set('since', String(since));
    if (until) qs.set('until', String(until));
    return apiFetch(`/admin/acquisition?${qs.toString()}`, {}, API_TIMEOUT, true);
  },
  /** Pull the user-id cohort for a specific channel + window (for retargeting). */
  getAdminAcquisitionCohort: (channel: string, days = 30, since?: number, until?: number, limit = 500) => {
    const qs = new URLSearchParams();
    qs.set('channel', channel);
    qs.set('days', String(days));
    qs.set('limit', String(limit));
    if (since) qs.set('since', String(since));
    if (until) qs.set('until', String(until));
    return apiFetch(`/admin/acquisition/cohort?${qs.toString()}`, {}, API_TIMEOUT, true);
  },
  /** Drop-off analyzer (2026-04-22): signups-but-no-upgrade cohort +
   *  last-event histogram + up to 30 full per-user event timelines. */
  getAdminDropoffAnalysis: (days = 30) =>
    apiFetch(`/admin/dropoff-analysis?days=${days}`, {}, API_TIMEOUT, true),
  /**
   * Abandoned-checkout outreach list (2026-05-24): users who fired
   * upgrade_started (reached Stripe/RevenueCat checkout) but never reached
   * first_upgrade_completed. Returns plaintext contact details (email, name,
   * plan, status) — admin-only — for 1:1 founder-led conversion outreach.
   * See AdminAnalyticsController#getAbandonedCheckout.
   */
  getAdminAbandonedCheckout: (days = 30, limit = 100) =>
    apiFetch(`/admin/abandoned-checkout?days=${days}&limit=${limit}`, {}, API_TIMEOUT, true),
  getAdminFeatureUsage: () => apiFetch('/admin/feature-usage', {}, API_TIMEOUT, true),
  getAdminActivationSummary: (days = 30) =>
    apiFetch(`/admin/activation-summary?days=${days}`, {}, API_TIMEOUT, true),
  getAdminPlaidProspects: (params: { page?: number; size?: number; filter?: string; outreach?: string; q?: string } = {}) => {
    const qs = new URLSearchParams();
    qs.set('page', String(params.page ?? 0));
    qs.set('size', String(params.size ?? 50));
    qs.set('filter', params.filter ?? 'all');
    qs.set('outreach', params.outreach ?? 'all');
    if (params.q?.trim()) qs.set('q', params.q.trim());
    return apiFetch(`/admin/plaid-prospects?${qs.toString()}`, {}, API_TIMEOUT, true);
  },
  updateAdminPlaidOutreach: (userId: number, status: string) =>
    apiFetch(`/admin/plaid-prospects/${userId}/outreach`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    }, API_TIMEOUT, true),
  getAdminOverview: () => apiFetch('/admin/overview', {}, API_TIMEOUT, true),
  /**
   * Halal-screening run history. Religious-trust observability — admins
   * use this to confirm yesterday's daily scan ran, see what stocks
   * flipped halal/haram, and verify users were notified. Returns the
   * last 30 runs + a "lastSucceededAt" pointer for the dashboard badge.
   */
  getAdminHalalScreening: () =>
    apiFetch('/admin/halal-screening', {}, API_TIMEOUT, true),
  /**
   * 2026-05-18 release-polish: manual trigger so admins can verify the
   * scheduler is healthy without waiting for the 6 AM UTC cron. Returns
   * the freshly-written run row so the caller can render results inline.
   * Synchronous on the server — call can take 15-60s depending on symbol
   * count + backfill size. Use a longer timeout client-side.
   */
  triggerAdminHalalScreening: () =>
    apiFetch('/admin/halal-screening/trigger', { method: 'POST' }, 180_000, true),
  /**
   * 2026-05-18 release-polish: one-time seed of halal_screening_cache
   * from FMP /api/v3/stock/list. Fetches ~30k entries, filters to
   * US-exchange common stock (~7k), bulk-inserts. Idempotent via
   * ON CONFLICT DO NOTHING. Guarded against double-bootstrap unless
   * force=true. See AdminHalalScreeningController.bootstrapCache.
   */
  bootstrapAdminHalalScreeningCache: (force = false) =>
    apiFetch(
      `/admin/halal-screening/bootstrap-cache${force ? '?force=true' : ''}`,
      { method: 'POST' },
      180_000,
      true,
    ),
  /**
   * 2026-05-18 release-polish (admin gap #1): per-user audit trail.
   * Reads AdminAuditLog entries where this user was the target —
   * "who did what to this user, when". Default limit 20 (cap 200).
   * Renders on user detail modal under a new 'Audit trail' section.
   */
  getAdminUserAuditLog: (userId: number, limit = 20) =>
    apiFetch(`/admin/audit/user/${userId}?limit=${limit}`, {}, API_TIMEOUT, true),
  /**
   * 2026-05-18 release-polish (admin gap #5): cross-job failure feed.
   * UNIONs failed/abandoned rows from halal_screening_runs +
   * email_retry_queue + lifecycle_campaign_deliveries. Default window
   * 24h, limit 50/source. Renders on a new admin Overview "Job Health"
   * card so admin can spot what broke in the last day at a glance.
   */
  getAdminJobFailures: (hours = 24, limit = 50) =>
    apiFetch(`/admin/jobs/failures?hours=${hours}&limit=${limit}`, {}, API_TIMEOUT, true),
  getAdminOnboardingTrialSettings: () =>
    apiFetch('/admin/settings/onboarding-trial', {}, API_TIMEOUT, true),
  updateAdminOnboardingTrialSettings: (settings: { enabled: boolean; plan: string; durationDays: number }) =>
    apiFetch('/admin/settings/onboarding-trial', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }, API_TIMEOUT, true),
  /**
   * Per-locale kill switch for transactional email rendering. Returns the
   * list of supported locales with their current enabled flag. English is
   * always returned with canDisable=false.
   */
  getAdminEmailLocales: () =>
    apiFetch('/admin/settings/email-locales', {}, API_TIMEOUT, true),
  /** Flip a single locale on or off. English can't be disabled. */
  setAdminEmailLocale: (locale: string, enabled: boolean) =>
    apiFetch(`/admin/settings/email-locales/${encodeURIComponent(locale)}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }, API_TIMEOUT, true),
  /** List of email templates supported by the preview renderer. */
  getAdminEmailPreviewTemplates: () =>
    apiFetch('/admin/settings/email-preview/templates', {}, API_TIMEOUT, true),
  /** Render a single template in a single locale with canned sample data.
   *  Bypasses the kill switch so reviewers can see what a locale looks like
   *  BEFORE flipping it on. */
  getAdminEmailPreview: (template: string, locale: string) => {
    const qs = new URLSearchParams({ template, locale });
    return apiFetch(`/admin/settings/email-preview?${qs.toString()}`, {}, API_TIMEOUT, true);
  },
  // ── Feature flags / experiments (V74, 2026-04-22) ─────────────────────
  // Internal replacement for PostHog feature-flag capability. See
  // barakah-backend/src/main/java/com/barakah/service/FeatureFlagService.java
  // for the deterministic-bucketing contract. Admin endpoints are nested
  // under /admin/feature-flags and require an admin session.
  getMyFeatureFlagVariants: () =>
    apiFetch('/api/feature-flags/me', {}, API_TIMEOUT, true),
  resolveFeatureFlag: (flag: string) =>
    apiFetch('/api/feature-flags/resolve', {
      method: 'POST',
      body: JSON.stringify({ flag }),
    }, API_TIMEOUT, true),
  listAdminFeatureFlags: () =>
    apiFetch('/admin/feature-flags', {}, API_TIMEOUT, true),
  createAdminFeatureFlag: (payload: {
    name: string;
    description?: string;
    variants: { key: string; weight: number }[];
    segment?: Record<string, unknown> | null;
    defaultVariant: string;
  }) =>
    apiFetch('/admin/feature-flags', {
      method: 'POST',
      body: JSON.stringify(payload),
    }, API_TIMEOUT, true),
  updateAdminFeatureFlagStatus: (name: string, status: 'draft' | 'active' | 'ended') =>
    apiFetch(`/admin/feature-flags/${encodeURIComponent(name)}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }, API_TIMEOUT, true),
  getAdminFeatureFlagResults: (name: string, outcomeEvent: string) =>
    apiFetch(
      `/admin/feature-flags/${encodeURIComponent(name)}/results?outcomeEvent=${encodeURIComponent(outcomeEvent)}`,
      {}, API_TIMEOUT, true),

  getAdminLifecycleOverview: () =>
    apiFetch('/admin/lifecycle/overview', {}, API_TIMEOUT, true),
  getAdminLifecycleTemplates: () =>
    apiFetch('/admin/lifecycle/templates', {}, API_TIMEOUT, true),
  getAdminLifecycleCampaigns: () =>
    apiFetch('/admin/lifecycle/campaigns', {}, API_TIMEOUT, true),
  saveAdminLifecycleCampaign: (campaign: Record<string, unknown>) =>
    apiFetch('/admin/lifecycle/campaigns', {
      method: 'POST',
      body: JSON.stringify(campaign),
    }, API_TIMEOUT, true),
  getAdminLifecycleDeliveries: (campaignId: number) =>
    apiFetch(`/admin/lifecycle/campaigns/${campaignId}/deliveries`, {}, API_TIMEOUT, true),
  getAdminLifecycleDeliveriesBreakdown: (campaignId: number) =>
    apiFetch(`/admin/lifecycle/campaigns/${campaignId}/deliveries/breakdown`, {}, API_TIMEOUT, true),
  sendAdminLifecycleCampaign: (campaignId: number) =>
    apiFetch(`/admin/lifecycle/campaigns/${campaignId}/send`, { method: 'POST', body: JSON.stringify({}) }, API_TIMEOUT, true),
  testAdminLifecycleCampaign: (campaignId: number, payload: Record<string, unknown>) =>
    apiFetch(`/admin/lifecycle/campaigns/${campaignId}/test`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }, API_TIMEOUT, true),
  getAdminRetentionOfferSettings: () =>
    apiFetch('/admin/lifecycle/settings/retention-offer', {}, API_TIMEOUT, true),
  updateAdminRetentionOfferSettings: (settings: Record<string, unknown>) =>
    apiFetch('/admin/lifecycle/settings/retention-offer', {
      method: 'PUT',
      body: JSON.stringify(settings),
    }, API_TIMEOUT, true),
  getAdminContactSubmissions: () =>
    apiFetch('/admin/lifecycle/contact-submissions', {}, API_TIMEOUT, true),
  getAdminNotificationTemplates: () =>
    apiFetch('/admin/notifications/templates', {}, API_TIMEOUT, true),
  broadcastPushNotification: (payload: {
    title: string;
    body: string;
    route?: string;
    /** @deprecated use `filters` — passes only a single plan string, ignored when `filters` is set */
    filter?: string;
    /** Full audience criteria. When provided, replaces the legacy `filter` field. */
    filters?: {
      plans?: string[];
      subscriptionStatuses?: string[];
      hasCompletedSetup?: boolean;
      hasLinkedAccounts?: boolean;
      hasTransactions?: boolean;
      inactiveDaysMin?: number;
      inactiveDaysMax?: number;
      trialEndingWithinDays?: number;
    };
  }) =>
    apiFetch('/admin/notifications/broadcast', {
      method: 'POST',
      body: JSON.stringify(payload),
    }, API_TIMEOUT, true),
  getBroadcastStats: (broadcastId: string) =>
    apiFetch(`/admin/notifications/broadcast/${broadcastId}/stats`, {}, API_TIMEOUT, true),

  // Plaid Bank Linking
  // 2026-05-13: optional `country` arg lets the caller pass an ISO-3166
  // alpha-2 freshly picked by the user — required for users whose stored
  // user.country is blank, otherwise Plaid Link falls back to US-only
  // institutions and EU/UK users see "No results found". Backend also
  // persists the picked country on the user row so subsequent calls
  // don't need the prompt.
  plaidCreateLinkToken: (country?: string) =>
    apiFetch('/api/plaid/create-link-token', {
      method: 'POST',
      body: JSON.stringify(country ? { country } : {}),
    }),
  plaidExchangeToken: (publicToken: string, institutionName?: string) =>
    apiFetch('/api/plaid/exchange-token', { method: 'POST', body: JSON.stringify({ publicToken, institutionName }) }),
  plaidSync: (linkedAccountId: number) =>
    apiFetch(`/api/plaid/sync/${linkedAccountId}`, { method: 'POST', body: JSON.stringify({}) }),
  plaidRepair: (linkedAccountId: number) =>
    apiFetch(`/api/plaid/repair/${linkedAccountId}`, { method: 'POST', body: JSON.stringify({}) }, 90_000),
  plaidDisconnectedAccounts: () => apiFetch('/api/plaid/accounts/disconnected'),
  plaidSyncAll: () =>
    apiFetch('/api/plaid/sync-all', { method: 'POST', body: JSON.stringify({}) }),
  // SYNC-1: sync-all is now async (returns 202 + {status:"started"}).
  // Poll this for the final result. suppressUnauthorized=true so a
  // transient 401 during the poll loop never force-logs-out the user
  // (same rule as the other background/polling fetches).
  plaidSyncAllStatus: () =>
    apiFetch('/api/plaid/sync-all/status', {}, API_TIMEOUT, true),
  // R12 hotfix (2026-04-23): suppressUnauthorized=true.
  //
  // plaidGetAccounts fires on mount from SyncBanksButton on
  // /dashboard/assets and /dashboard/transactions — high-traffic
  // pages users hit on every navigation. A transient 401 + refresh
  // race on this call was cascading through onUnauthorizedCallback
  // and force-logging-out active users. Same failure mode as the
  // NotificationBell (commit 57a4945) + subscriptionStatus +
  // lifecycleTrackEvent (commit 1578640) fixes. Background /
  // mount-fired fetches must NEVER drive the logout decision — only
  // user-initiated actions should.
  plaidGetAccounts: () =>
    apiFetch('/api/plaid/accounts', {}, API_TIMEOUT, true),
  plaidUnlinkAccount: (linkedAccountId: number) =>
    apiFetch(`/api/plaid/accounts/${linkedAccountId}`, { method: 'DELETE' }),
  /**
   * 2026-06-11 (Monarch parity): liabilities-coverage probe backing the
   * debts-page reconnect banner. Hits the SAME /items-needing-relink
   * endpoint the mobile app already consumes — returns { items: [{
   * plaidItemId, institutionName, creditAccountCount }] }; empty array
   * means every linked credit/loan item still has liabilities coverage.
   * Mount-fired on /dashboard/debts → suppressUnauthorized=true so a
   * transient 401 never cascades into a global logout (same rule as
   * plaidGetAccounts above; regression: backgroundPollsDoNotLogout.test.ts).
   */
  getPlaidLiabilitiesCoverage: (suppressUnauthorized = true) =>
    apiFetch('/api/plaid/items-needing-relink', {}, API_TIMEOUT, suppressUnauthorized),

  // Exports
  downloadTransactionsCsv: (period = 'month', filters?: Record<string, string>) => {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return apiDownload(`/api/transactions/export/csv?${new URLSearchParams({period, ...filters})}`, `barakah_transactions_${date}.csv`);
  },
  downloadTransactionsPdf: (period = 'month', filters?: Record<string, string>) => {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return apiDownload(`/api/transactions/export/pdf?${new URLSearchParams({period, ...filters})}`, `barakah_transactions_${date}.pdf`);
  },
  downloadZakatReport: () => {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return apiDownload('/api/zakat/export-report', `barakah_zakat_${date}.pdf`);
  },

  // Import (generic bank CSV — client-side column mapping; rows are
  // validated per-row server-side. Parity W2 with mobile's CSV mapper.)
  bulkImportTransactions: (transactions: Record<string, unknown>[]) =>
    apiFetch('/api/transactions/bulk-import', {
      method: 'POST', body: JSON.stringify({ transactions }),
    }, IMPORT_TIMEOUT),

  // Import (Monarch Money — Balances or Transactions CSV)
  monarchPreview: (file: File, currency?: string) =>
    apiUpload('/api/import/monarch/preview', file, 'file', currency ? { currencyCode: currency } : {}),
  statementPreview: (file: File, currency?: string) =>
    apiUpload('/api/import/statement/preview', file, 'file', currency ? { currencyCode: currency } : {}),
  monarchExecute: (payload: Record<string, unknown>) =>
    apiFetch('/api/import/monarch/execute', { method: 'POST', body: JSON.stringify(payload) }, IMPORT_TIMEOUT),

  /**
   * Chunked execute — splits large transaction imports into batches to avoid
   * gateway/proxy timeouts. Results are aggregated across all chunks.
   */
  monarchExecuteChunked: async (payload: Record<string, unknown>, chunkSize = 100) => {
    const format = payload.format as string;

    // Balances imports are small; send in one shot
    if (format !== 'transactions') {
      return apiFetch('/api/import/monarch/execute', {
        method: 'POST', body: JSON.stringify(payload),
      }, IMPORT_TIMEOUT);
    }

    // Split transactions into chunks
    const allTxns = (payload.transactions as unknown[]) || [];
    if (allTxns.length <= chunkSize) {
      return apiFetch('/api/import/monarch/execute', {
        method: 'POST', body: JSON.stringify(payload),
      }, IMPORT_TIMEOUT);
    }

    let totalCreated = 0;
    let totalSkipped = 0;
    let totalDuplicates = 0;
    const allErrors: string[] = [];
    const chunks: unknown[][] = [];
    for (let i = 0; i < allTxns.length; i += chunkSize) {
      chunks.push(allTxns.slice(i, i + chunkSize));
    }

    let failedChunks = 0;
    for (const chunk of chunks) {
      const chunkPayload = { ...payload, format: 'transactions', transactions: chunk };
      try {
        // BUG FIX: guard against null response body (e.g. 204 No Content)
        const data = await apiFetch('/api/import/monarch/execute', {
          method: 'POST', body: JSON.stringify(chunkPayload),
        }, IMPORT_TIMEOUT) ?? {};
        if (data?.error) allErrors.push(data.error);
        totalCreated += data?.transactionsCreated || 0;
        totalSkipped += data?.skipped || 0;
        totalDuplicates += data?.duplicatesSkipped || 0;
        if (data?.errors) allErrors.push(...data.errors);
      } catch {
        failedChunks++;
      }
    }

    if (failedChunks > 0) {
      throw new Error(`${failedChunks} of ${chunks.length} chunks failed to import`);
    }

    return {
      format: 'transactions',
      success: allErrors.length === 0,
      transactionsCreated: totalCreated,
      skipped: totalSkipped,
      duplicatesSkipped: totalDuplicates,
      ...(allErrors.length > 0 ? { errors: allErrors } : {}),
    };
  },

  // ── Stripe Billing ──────────────────────────────────────────────────────────
  /**
   * Create a Stripe Checkout session (new subscriber). Returns { url }.
   *
   * ACTIVATION-2 (2026-05-24): pass `trialDays` (e.g. 7) to start a
   * card-on-file, auto-converting trial — Stripe collects the card at
   * checkout but takes no charge until the trial ends, then auto-charges.
   * This is the conversion lever for free/expired users. Omit (or 0) for
   * the immediate-billing path.
   *
   * 2026-06-11: cancelPath now DEFAULTS to '/dashboard/billing?canceled=true'
   * so a user who backs out of Stripe Checkout lands on the billing page's
   * localized "checkout canceled" banner. Callers with a deliberate flow
   * still override it (e.g. /setup onboarding, billing-page trial CTA which
   * routes to /dashboard?checkout=canceled per SUB-002).
   */

  createCheckout: (
    plan: 'plus' | 'family',
    billing: 'monthly' | 'yearly' = 'monthly',
    options?: { successPath?: string; cancelPath?: string; trialDays?: number },
  ) =>
    apiFetch('/api/stripe/create-checkout', {
      method: 'POST',
      body: JSON.stringify({
        plan,
        billing,
        successPath: options?.successPath,
        cancelPath: options?.cancelPath ?? '/dashboard/billing?canceled=true',
        // Stringified so it matches the backend's Map<String,String> body
        // contract; the backend parses + clamps it to 1..30.
        ...(options?.trialDays ? { trialDays: String(options.trialDays) } : {}),
      }),
    }),

  /**
   * Upgrade/downgrade an existing subscription in-place (no redirect needed).
   * Falls back to createCheckout for free users with no subscription.
   * Returns { success, plan, status } OR { url } if redirect is needed.
   *
   * 2026-06-11: same default cancelPath as createCheckout — the free-user
   * fallback redirects to Stripe Checkout, and backing out should land on
   * the billing page's localized "checkout canceled" banner.
   */
  upgradeSubscription: (
    plan: 'plus' | 'family',
    billing: 'monthly' | 'yearly' = 'monthly',
    options?: { successPath?: string; cancelPath?: string },
  ) =>
    apiFetch('/api/stripe/upgrade', {
      method: 'POST',
      body: JSON.stringify({
        plan,
        billing,
        successPath: options?.successPath,
        cancelPath: options?.cancelPath ?? '/dashboard/billing?canceled=true',
      }),
    }),

  /** Open Stripe Customer Portal (manage/cancel/update card). Returns { url }. */
  openPortal: () =>
    apiFetch('/api/stripe/portal', { method: 'POST', body: JSON.stringify({}) }),

  /**
   * Cancel an active trial without going through the Stripe Customer Portal
   * (which is awkward for users who never entered a payment method). Backend
   * returns 409 if the user isn't actually in a trial state. On success the
   * caller should refresh /api/stripe/status — the user's plan is now 'free'.
   */
  cancelTrial: () =>
    apiFetch('/api/stripe/cancel-trial', { method: 'POST', body: JSON.stringify({}) }),

  /**
   * Skip the remaining trial and start billing immediately. Backend handles
   * two paths internally:
   *   • Stripe-trial user: subscription.update with trial_end=now → returns
   *     { success, path: 'stripe_update', status }.
   *   • Onboarding-trial user (no Stripe sub yet): backend creates a
   *     skipTrial=true checkout session → returns { success, path:
   *     'checkout_required', url }. Caller redirects to that url.
   * Optional plan/billing args let a Family-trial user pay early on the Plus
   * tier (or vice versa) — default is the user's current plan + monthly.
   */
  endTrialNow: (options?: { plan?: 'plus' | 'family'; billing?: 'monthly' | 'yearly' }) =>
    apiFetch('/api/stripe/end-trial-now', {
      method: 'POST',
      body: JSON.stringify({
        plan: options?.plan,
        billing: options?.billing,
      }),
    }),

  /** Aggregated dashboard widget data (spending, budget, transactions, bills, net worth). */
  // R14: mount-fired on /dashboard — suppress 401 default.
  getDashboardWidgets: (period?: string, suppressUnauthorized = true) =>
    apiFetch(`/api/dashboard/widgets${period ? `?period=${encodeURIComponent(period)}` : ''}`, {}, API_TIMEOUT, suppressUnauthorized),

  /** Personalized financial insights (spending trends, nisab streak, zakat estimates, etc.). */
  // R14: mount-fired on /dashboard — suppress 401 default.
  getDashboardInsights: (suppressUnauthorized = true) => {
    // Render insights in the active UI locale (the stored user.locale can
    // diverge across devices). Backend falls back to user.locale if absent.
    let lang = 'en';
    try { if (typeof window !== 'undefined') lang = localStorage.getItem('barakah_locale') || 'en'; } catch { /* localStorage blocked/absent */ }
    return apiFetch(`/api/dashboard/insights?lang=${encodeURIComponent(lang)}`, {}, API_TIMEOUT, suppressUnauthorized);
  },

  /** Start churn save flow — returns personalized save offers. */
  startChurnSaveFlow: () =>
    apiFetch('/api/churn/start', { method: 'POST', body: JSON.stringify({}) }),

  /** Pause subscription for N months. */
  pauseSubscription: (months: number, reason?: string) =>
    apiFetch('/api/churn/pause', { method: 'POST', body: JSON.stringify({ months, reason }) }),

  /** Record exit survey on cancel. */
  recordExitSurvey: (reason: string, detail?: string) =>
    apiFetch('/api/churn/exit-survey', { method: 'POST', body: JSON.stringify({ reason, detail, offeredPause: true, offeredDowngrade: true, offeredDiscount: true }) }),

  /** Seed sample demo data for new users (one-time). */
  seedDemoData: () =>
    apiFetch('/api/onboarding/seed-demo', { method: 'POST', body: JSON.stringify({}) }),

  /** Current subscription status for the logged-in user.
   *
   * R12 hardening (2026-04-22): suppressUnauthorized=true.
   * Called on mount from TrialBanner, AnnualUpgradeBanner, and
   * AnnualUpgradeModal — all background-ish refreshes triggered by the
   * [user] dependency, not by user interaction. Same failure mode as
   * NotificationBell (commit 57a4945): a transient 401 on this call
   * must never force a logout. User-initiated actions stay the
   * authoritative session check.
   */
  subscriptionStatus: () => {
    if (!_subStatusInFlight) {
      _subStatusInFlight = apiFetch('/api/stripe/status', {}, API_TIMEOUT, true).finally(() => {
        _subStatusInFlight = null;
      });
    }
    return _subStatusInFlight;
  },

  // ── Contact / Feedback ──────────────────────────────────────────────────────
  /**
   * Send a feedback or contact message from a logged-in user.
   * name/email are auto-filled by the backend for logged-in users and required
   * from the public contact page for guests.
   */
  contact: (data: { name?: string; email?: string; phone?: string; subject: string; message: string }) =>
    apiFetch('/api/contact', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  // ── Referral ────────────────────────────────────────────────────────────────
  // R13 hardening (2026-04-23): suppressUnauthorized=true.
  // Fires on mount from ReferralPromptModal, ShareReceiptButton (on every
  // receipt + pdf download in the app), the referral page, and the billing
  // page. All are NON-CRITICAL mount-time reads that must NOT force a
  // logout on a transient 401 — the user is actively using the app and the
  // next real user-initiated action will surface a genuine auth failure if
  // the session actually died. Same bug class as R12.
  // Regression test: backgroundPollsDoNotLogout.test.ts.
  getReferralCode: (suppressUnauthorized = true) =>
    apiFetch('/api/referral/code', {}, API_TIMEOUT, suppressUnauthorized),
  trackReferralClick: (code: string) => apiFetch(`/api/referrals/click/${encodeURIComponent(code)}`, { method: 'POST', body: JSON.stringify({}) }),

  // ── Household profile (gender/DOB/marital + dependents/spouse) ─────────────
  // Drives Faraid prefill, Wasiyyah beneficiary suggestions, and the gender-
  // aware gold jewelry fiqh classifier. See HouseholdController.java.
  // 2026-06-11 (sweep): mount-fired on HouseholdSection + faraid prefill —
  // MUST suppress 401-logout per the backgroundPollsDoNotLogout rule.
  getHousehold: (suppressUnauthorized = true) =>
    apiFetch('/api/household', {}, API_TIMEOUT, suppressUnauthorized),
  updateHouseholdProfile: (data: { gender?: string | null; dateOfBirth?: number | null; maritalStatus?: string | null }) =>
    apiFetch('/api/household/profile', { method: 'PUT', body: JSON.stringify(data) }),
  createHouseholdMember: (data: { relationship: string; fullName: string; dateOfBirth?: number | null; gender?: string | null; notes?: string | null }) =>
    apiFetch('/api/household/members', { method: 'POST', body: JSON.stringify(data) }),
  updateHouseholdMember: (id: number, data: { relationship?: string; fullName?: string; dateOfBirth?: number | null; gender?: string | null; notes?: string | null }) =>
    apiFetch(`/api/household/members/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteHouseholdMember: (id: number) =>
    apiFetch(`/api/household/members/${id}`, { method: 'DELETE' }),

  // ── Family Plan ─────────────────────────────────────────────────────────────
  // Owner can invite up to 5 additional members onto a single Family subscription.
  // See FamilyController.java for the server contract; preview is public (no auth).
  // 2026-06-11 (sweep): mount-fired on /dashboard/family — suppress
  // 401-logout per the backgroundPollsDoNotLogout rule.
  getFamily: (suppressUnauthorized = true) =>
    apiFetch('/api/family', {}, API_TIMEOUT, suppressUnauthorized),
  createFamilyInvite: (email: string) =>
    apiFetch('/api/family/invites', { method: 'POST', body: JSON.stringify({ email }) }),
  listFamilyInvites: () => apiFetch('/api/family/invites'),
  cancelFamilyInvite: (inviteId: number) =>
    apiFetch(`/api/family/invites/${inviteId}`, { method: 'DELETE' }),
  listFamilyMembers: () => apiFetch('/api/family/members'),
  removeFamilyMember: (userId: number) =>
    apiFetch(`/api/family/members/${userId}`, { method: 'DELETE' }),
  leaveFamily: () => apiFetch('/api/family/leave', { method: 'POST', body: JSON.stringify({}) }),
  acceptFamilyInvite: (token: string) =>
    apiFetch('/api/family/accept', { method: 'POST', body: JSON.stringify({ token }) }),
  previewFamilyInvite: (token: string) =>
    apiFetch(`/api/family/invite/preview?token=${encodeURIComponent(token)}`),

  // ── Assets bulk delete ───────────────────────────────────────────────────────
  bulkDeleteAssets: (ids: number[]) =>
    apiFetch('/api/assets/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) }),

  // ── Islamic Calendar ─────────────────────────────────────────────────────────
  // R14: mount-fired on /dashboard — suppress 401 default.
  getIslamicCalendarToday: (suppressUnauthorized = true) => apiFetch('/api/islamic-calendar/today', {}, API_TIMEOUT, suppressUnauthorized),
  getIslamicCalendarEvents: (year?: number) =>
    apiFetch(`/api/islamic-calendar/events${year ? `?year=${year}` : ''}`),

  // ── Halal Spending Analysis ─────────────────────────────────────────────────
  getHalalAnalysis: (period = 'month') =>
    apiFetch(`/api/transactions/halal-analysis?period=${encodeURIComponent(period)}`, {}, API_TIMEOUT, true),

  // ── Multi-Currency Zakat Summary ────────────────────────────────────────────
  // 2026-06-08 (ERR-UNAUTH-WEB-3): mount-fired on /dashboard/zakat.
  getZakatSummary: (currency = 'USD', suppressUnauthorized = true) =>
    apiFetch(`/api/hawl/zakat-summary?currency=${encodeURIComponent(currency)}`, {}, API_TIMEOUT, suppressUnauthorized),

  // ── Hawl Due Reminders ──────────────────────────────────────────────────────
  // R14: mount-fired on /dashboard — suppress 401 default.
  getHawlDue: (days = 30, suppressUnauthorized = true) => apiFetch(`/api/hawl/due?days=${days}`, {}, API_TIMEOUT, suppressUnauthorized),

  // ── Wasiyyah PDF Export ─────────────────────────────────────────────────────
  // BUG FIX: use apiDownload() instead of raw fetch() so auth/CSRF/timeout/retry
  // are all handled consistently with the rest of the API surface.
  /**
   * 2026-05-10 — optional jurisdiction code (US, UK, CA, AU, AE, SA,
   * OTHER) appends the matching wills-law warnings block to the PDF.
   * Defaults to OTHER (generic) when omitted.
   */
  downloadWasiyyahPdf: (jurisdiction?: string) => {
    const qs = jurisdiction ? `?jurisdiction=${encodeURIComponent(jurisdiction)}` : '';
    return apiDownload(
      `/api/wasiyyah/export/pdf${qs}`,
      `wasiyyah_${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.pdf`,
    );
  },

  // ── Sadaqah / Donation to Barakah ────────────────────────────────────────────
  /**
   * Create a one-time Stripe Checkout session for a Sadaqah donation.
   * Barakah collects and distributes the funds to verified causes.
   * Returns { url } — redirect the user to this URL.
   */
  donateToBarakah: (amountCents: number, description: string) =>
    apiFetch('/api/stripe/donate', {
      method: 'POST',
      body: JSON.stringify({ amountCents, description }),
    }),

  // ─── Fiqh Configuration ──────────────────────────────────────
  // R15 hardening (2026-04-26): default suppressUnauthorized=true.
  // Mount-fired from /dashboard/retirement-zakat; without the guard a stale-
  // session 401 silently logs the user out.
  getFiqhConfig: (suppressUnauthorized = true) =>
    apiFetch('/api/fiqh/config', {}, API_TIMEOUT, suppressUnauthorized),

  setMadhab: (madhab: string) =>
    apiFetch('/api/fiqh/madhab', { method: 'POST', body: JSON.stringify({ madhab }) }),

  updateFiqhRules: (rules: Record<string, unknown>) =>
    apiFetch('/api/fiqh/rules', { method: 'PUT', body: JSON.stringify(rules) }),

  // R15 hardening: mount-fired from /dashboard/fiqh, must suppress 401.
  getFiqhSchools: (suppressUnauthorized = true) =>
    apiFetch('/api/fiqh/schools', {}, API_TIMEOUT, suppressUnauthorized),

  // ─── Financial Ledger ────────────────────────────────────────
  // 2026-06-11 (sweep): both fire on /dashboard/ledger mount — suppress
  // 401-logout per the backgroundPollsDoNotLogout rule.
  getFinancialLedger: (page = 0, size = 50, suppressUnauthorized = true) =>
    apiFetch(`/api/ledger?page=${page}&size=${size}`, {}, API_TIMEOUT, suppressUnauthorized),

  getLedgerByType: (type: string, page = 0, size = 50, suppressUnauthorized = true) =>
    apiFetch(`/api/ledger/type/${encodeURIComponent(type)}?page=${page}&size=${size}`, {}, API_TIMEOUT, suppressUnauthorized),

  // ─── Zakat Snapshots ─────────────────────────────────────────
  getZakatSnapshots: () =>
    apiFetch('/api/zakat/snapshots'),

  getLockedSnapshots: () =>
    apiFetch('/api/zakat/snapshots/locked'),
};
