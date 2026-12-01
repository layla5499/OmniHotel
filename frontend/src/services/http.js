// HTTP client for the OmniHotel Django REST API (/api/v1).
// - JWT: the short-lived access token lives in memory only; the rotating refresh token is kept in
//   sessionStorage (or localStorage when "keep me signed in" is ticked) so a page refresh keeps the session.
// - On 401 the client refreshes once and retries; if that fails the session is ended.
// - Every failure becomes an ApiError { status, detail, fields } with camelCase field keys for the forms.

export const API_BASE = (import.meta.env?.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');
const REFRESH_KEY = 'omnihotel.refresh';

export class ApiError extends Error {
  constructor(status, detail, fields = {}) {
    super(detail);
    this.status = status;
    this.detail = detail;
    this.fields = fields;
  }
}

// Server field names that differ from the frontend form field names.
const FIELD_ALIASES = {
  task_type: 'type',
  assigned_to_id: 'assignedTo',
  housekeeping_status: 'housekeeping',
  is_active: 'active',
  non_field_errors: '_form',
};
export const camel = (k) => FIELD_ALIASES[k] || k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());

function camelFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[camel(k)] = Array.isArray(v) ? v.map(String) : [String(v)];
  return out;
}

// ── token storage ────────────────────────────────────────────────────────────
let access = null;
let refreshPromise = null;
let onSessionLost = () => {};
export function setSessionLostHandler(fn) {
  onSessionLost = fn;
}

function storage() {
  try {
    return localStorage.getItem(REFRESH_KEY) ? localStorage : sessionStorage;
  } catch {
    return null;
  }
}
function readRefresh() {
  try {
    return sessionStorage.getItem(REFRESH_KEY) || localStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
}
function writeRefresh(token, remember) {
  try {
    const target = remember === undefined ? storage() : remember ? localStorage : sessionStorage;
    sessionStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(REFRESH_KEY);
    if (token && target) target.setItem(REFRESH_KEY, token);
  } catch {
    /* storage unavailable: session lasts until the tab closes */
  }
}
export function hasStoredSession() {
  return !!readRefresh();
}
export function clearSession() {
  access = null;
  writeRefresh(null);
}

// ── core request ─────────────────────────────────────────────────────────────
function buildUrl(path, query) {
  const url = `${API_BASE}/${path.replace(/^\//, '')}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') params.append(k, v);
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

async function parse(res) {
  if (res.status === 204 || res.status === 205) return null;
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { detail: text.slice(0, 200) };
  }
}

function toError(status, body) {
  if (status === 0) return new ApiError(0, 'Cannot reach the OmniHotel API. Check that the backend server is running.');
  const detail =
    body?.detail ||
    {
      400: 'Please correct the highlighted fields.',
      401: 'Your session has expired. Please sign in again.',
      403: 'You do not have permission to perform this action.',
      404: 'Record not found.',
      409: 'This action conflicts with the current state.',
      429: 'Too many attempts. Please wait a moment and try again.',
    }[status] ||
    'Unexpected server error. Please try again.';
  return new ApiError(status, detail, camelFields(body?.fields));
}

async function rawFetch(method, path, { body, query, token } = {}) {
  let res;
  try {
    res = await fetch(buildUrl(path, query), {
      method,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw toError(0);
  }
  const data = await parse(res);
  if (!res.ok) throw toError(res.status, data);
  return data;
}

async function refreshAccess() {
  const token = readRefresh();
  if (!token) throw new ApiError(401, 'Please sign in.');
  if (!refreshPromise) {
    refreshPromise = rawFetch('POST', 'auth/refresh/', { body: { refresh: token } })
      .then((d) => {
        access = d.access;
        if (d.refresh) writeRefresh(d.refresh); // rotation: keep the newest refresh token
        return access;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

/** Authenticated request with one transparent refresh-and-retry on 401. */
export async function request(method, path, opts = {}) {
  if (!access) {
    try {
      await refreshAccess();
    } catch (e) {
      clearSession();
      onSessionLost();
      throw e.status === 0 ? e : new ApiError(401, 'Your session has expired. Please sign in again.');
    }
  }
  try {
    return await rawFetch(method, path, { ...opts, token: access });
  } catch (e) {
    if (e.status !== 401) throw e;
    try {
      await refreshAccess();
    } catch {
      clearSession();
      onSessionLost();
      throw new ApiError(401, 'Your session has expired. Please sign in again.');
    }
    return rawFetch(method, path, { ...opts, token: access });
  }
}

export const http = {
  get: (path, query) => request('GET', path, { query }),
  post: (path, body = {}) => request('POST', path, { body }),
  patch: (path, body = {}) => request('PATCH', path, { body }),
};

/** GET every page of a paginated list endpoint. */
export async function getAll(path, query = {}) {
  const out = [];
  let page = 1;
  for (;;) {
    const d = await http.get(path, { ...query, page, page_size: 200 });
    if (Array.isArray(d)) return d;
    out.push(...d.results);
    if (!d.next) return out;
    page += 1;
  }
}

// ── auth endpoints ───────────────────────────────────────────────────────────
export async function login(username, password, remember) {
  const fields = {};
  if (!String(username || '').trim()) fields.username = ['Username is required.'];
  if (!password) fields.password = ['Password is required.'];
  if (Object.keys(fields).length) throw new ApiError(400, 'Please correct the highlighted fields.', fields);
  const d = await rawFetch('POST', 'auth/login/', { body: { username: String(username).trim(), password } });
  access = d.access;
  writeRefresh(d.refresh, !!remember);
  return d.user;
}

export async function logout() {
  const token = readRefresh();
  try {
    if (token && access) await rawFetch('POST', 'auth/logout/', { body: { refresh: token }, token: access });
  } catch {
    /* best effort: the token expires anyway */
  } finally {
    clearSession();
  }
}
