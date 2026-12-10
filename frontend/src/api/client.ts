const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const API_PREFIX = `${API_BASE}/api/v1`;

export function getWsUrl(token: string): string {
  const explicitWs = (import.meta.env.VITE_WS_URL || '').trim().replace(/\/$/, '');
  if (explicitWs) {
    const normalized = explicitWs
      .replace(/^https:\/\//, 'wss://')
      .replace(/^http:\/\//, 'ws://');
    const safeWs =
      window.location.protocol === 'https:' && normalized.startsWith('ws://')
        ? normalized.replace(/^ws:\/\//, 'wss://')
        : normalized;
    return `${safeWs}/ws?token=${encodeURIComponent(token)}`;
  }

  if (API_BASE) {
    const wsFromApi = API_BASE
      .replace(/^https:\/\//, 'wss://')
      .replace(/^http:\/\//, 'ws://');
    return `${wsFromApi}/ws?token=${encodeURIComponent(token)}`;
  }

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
}

const ACCESS_KEY = 'devspace_access_token';
const REFRESH_KEY = 'devspace_refresh_token';
const CACHED_USER_KEY = 'devspace_cached_user';

export function getStoredAccessToken(): string | null {
  return localStorage.getItem(ACCESS_KEY) || sessionStorage.getItem(ACCESS_KEY);
}

export function getStoredRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY) || sessionStorage.getItem(REFRESH_KEY);
}

export function isSessionPersistent(): boolean {
  return Boolean(localStorage.getItem(REFRESH_KEY) || localStorage.getItem(ACCESS_KEY));
}

export function setStoredTokens(access: string, refresh: string, persist = true) {
  if (persist) {
    localStorage.setItem(ACCESS_KEY, access);
    localStorage.setItem(REFRESH_KEY, refresh);
    sessionStorage.removeItem(ACCESS_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
  } else {
    sessionStorage.setItem(ACCESS_KEY, access);
    sessionStorage.setItem(REFRESH_KEY, refresh);
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
  }
  clearApiCache();
}

export function clearStoredTokens() {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
  try {
    sessionStorage.removeItem(ACCESS_KEY);
    sessionStorage.removeItem(REFRESH_KEY);
    sessionStorage.removeItem(CACHED_USER_KEY);
  } catch {
    // ignore
  }
  clearApiCache();
}

export function getCachedUserProfile<T>(): T | null {
  try {
    const raw = sessionStorage.getItem(CACHED_USER_KEY);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function setCachedUserProfile(profile: unknown) {
  try {
    if (profile) {
      sessionStorage.setItem(CACHED_USER_KEY, JSON.stringify(profile));
    } else {
      sessionStorage.removeItem(CACHED_USER_KEY);
    }
  } catch {
    // ignore
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// In-flight GET deduplication & short-lived per-session GET cache
const inflightGets = new Map<string, Promise<{ data: unknown; headers: Headers }>>();
const responseCache = new Map<string, { data: unknown; headers: Headers; ts: number }>();
const DEFAULT_GET_CACHE_TTL_MS = 30000;
const DEFAULT_TIMEOUT_MS = 15000;

function _cacheKey(path: string, skipAuth?: boolean): string {
  const token = skipAuth ? '' : getStoredAccessToken() || '';
  const suffix = token ? token.slice(-12) : 'anon';
  return `${suffix}:${path}`;
}

export function clearApiCache() {
  inflightGets.clear();
  responseCache.clear();
}

export function invalidateApiCache(pathSubstring?: string) {
  if (!pathSubstring) {
    responseCache.clear();
    return;
  }
  for (const key of responseCache.keys()) {
    if (key.includes(pathSubstring)) {
      responseCache.delete(key);
    }
  }
}

function _invalidateForMutation(path: string) {
  if (path.includes('/notifications')) {
    invalidateApiCache('/notifications');
    return;
  }
  if (path.includes('/channels/') || path.includes('/messages')) {
    invalidateApiCache('/channels/');
    invalidateApiCache('/messages');
    invalidateApiCache('/dms');
    return;
  }
  if (path.includes('/dms')) {
    invalidateApiCache('/dms');
    return;
  }
  if (path.includes('/tasks') || path.includes('/labels')) {
    invalidateApiCache('/tasks');
    invalidateApiCache('/labels');
    invalidateApiCache('/activity');
    invalidateApiCache('/projects/');
    return;
  }
  if (path.includes('/files') || path.includes('/folders')) {
    invalidateApiCache('/files');
    invalidateApiCache('/folders');
    invalidateApiCache('/file-activity');
    return;
  }
  if (path.includes('/users/me') || path.includes('/profile')) {
    invalidateApiCache('/auth/me');
    invalidateApiCache('/users/profile');
    invalidateApiCache('/members');
    return;
  }
  if (path.includes('/workspaces') || path.includes('/projects') || path.includes('/roles') || path.includes('/invitations')) {
    invalidateApiCache('/workspaces');
    invalidateApiCache('/projects');
    invalidateApiCache('/roles');
    invalidateApiCache('/invitations');
    invalidateApiCache('/activity');
    return;
  }
  if (path.includes('/github')) {
    invalidateApiCache('/github');
    return;
  }
  // Auth/unknown mutation fallback
  responseCache.clear();
}

export function getCachedApiData<T>(path: string, maxAgeMs = 45000): T | undefined {
  const entry = responseCache.get(_cacheKey(path));
  if (!entry) return undefined;
  if (Date.now() - entry.ts > maxAgeMs) return undefined;
  return entry.data as T;
}

let refreshPromise: Promise<string | null> | null = null;

async function tryRefreshToken(failedAccessToken: string | null): Promise<string | null> {
  const currentAccess = getStoredAccessToken();
  if (currentAccess && failedAccessToken && currentAccess !== failedAccessToken) {
    return currentAccess;
  }
  if (refreshPromise) return refreshPromise;
  const refresh = getStoredRefreshToken();
  if (!refresh) return null;

  refreshPromise = (async () => {
    try {
      const resp = await fetch(`${API_PREFIX}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refresh }),
      });
      if (!resp.ok) {
        if (getStoredRefreshToken() === refresh) {
          clearStoredTokens();
        }
        return null;
      }
      const data = await resp.json();
      setStoredTokens(data.access_token, data.refresh_token, isSessionPersistent());
      return data.access_token as string;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export type ApiFetchOptions = RequestInit & {
  skipAuth?: boolean;
  fresh?: boolean;
  cacheTtlMs?: number;
  timeoutMs?: number;
};

async function _fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = window.setTimeout(() => controller.abort(new DOMException('Request timeout', 'TimeoutError')), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function _executeFetch<T>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<{ data: T; headers: Headers }> {
  const { skipAuth, fresh: _fresh, cacheTtlMs: _ttl, timeoutMs = DEFAULT_TIMEOUT_MS, headers: customHeaders, ...rest } = options;
  const headers = new Headers(customHeaders);

  if (!(rest.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let usedToken: string | null = null;
  if (!skipAuth) {
    usedToken = getStoredAccessToken();
    if (usedToken) {
      headers.set('Authorization', `Bearer ${usedToken}`);
    }
  }

  const isGet = (rest.method || 'GET').toUpperCase() === 'GET';
  let resp: Response;
  try {
    resp = await _fetchWithTimeout(`${API_PREFIX}${path}`, { ...rest, headers }, timeoutMs);
  } catch (err: any) {
    // Retry once on transient network failure for idempotent GETs (never on caller abort)
    if (isGet && err?.name !== 'AbortError' && !rest.signal?.aborted) {
      await new Promise((r) => setTimeout(r, 250));
      resp = await _fetchWithTimeout(`${API_PREFIX}${path}`, { ...rest, headers }, timeoutMs);
    } else {
      throw err;
    }
  }

  if (isGet && (resp.status === 502 || resp.status === 503 || resp.status === 504)) {
    await new Promise((r) => setTimeout(r, 250));
    resp = await _fetchWithTimeout(`${API_PREFIX}${path}`, { ...rest, headers }, timeoutMs);
  }

  if (resp.status === 401 && !skipAuth) {
    const newAccess = await tryRefreshToken(usedToken);
    if (newAccess) {
      headers.set('Authorization', `Bearer ${newAccess}`);
      resp = await _fetchWithTimeout(`${API_PREFIX}${path}`, { ...rest, headers }, timeoutMs);
    }
  }

  if (!resp.ok) {
    let detail = `Request failed (${resp.status})`;
    try {
      const errBody = await resp.json();
      if (typeof errBody.detail === 'string') {
        detail = errBody.detail;
      } else if (Array.isArray(errBody.detail)) {
        detail = errBody.detail.map((d: any) => d.msg || JSON.stringify(d)).join(', ');
      }
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(detail, resp.status);
  }

  if (resp.status === 204) {
    return { data: undefined as T, headers: resp.headers };
  }

  return { data: (await resp.json()) as T, headers: resp.headers };
}

function _withCallerSignal<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

export async function apiFetchWithMeta<T>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<{ data: T; headers: Headers }> {
  const method = (options.method || 'GET').toUpperCase();
  const isGet = method === 'GET';
  const key = _cacheKey(path, options.skipAuth);
  const ttlMs = options.fresh ? 0 : options.cacheTtlMs ?? DEFAULT_GET_CACHE_TTL_MS;

  if (isGet) {
    if (ttlMs > 0) {
      const cached = responseCache.get(key);
      if (cached && Date.now() - cached.ts <= ttlMs) {
        return { data: cached.data as T, headers: cached.headers };
      }
    }

    const existing = inflightGets.get(key);
    if (existing) {
      return _withCallerSignal(existing as Promise<{ data: T; headers: Headers }>, options.signal);
    }

    // Run underlying shared request without caller-specific signal so an unmount abort doesn't break sibling callers
    const { signal: _callerSig, ...sharedOpts } = options;
    const req = _executeFetch<T>(path, sharedOpts)
      .then((res) => {
        responseCache.set(key, { data: res.data, headers: res.headers, ts: Date.now() });
        return res;
      })
      .finally(() => {
        inflightGets.delete(key);
      });
    inflightGets.set(key, req);
    return _withCallerSignal(req, options.signal);
  }

  const res = await _executeFetch<T>(path, options);
  _invalidateForMutation(path);
  return res;
}

export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const { data } = await apiFetchWithMeta<T>(path, options);
  return data;
}

export async function uploadWithProgress<T>(
  path: string,
  formData: FormData,
  onProgress?: (pct: number) => void
): Promise<T> {
  const sendOnce = (token: string | null) =>
    new Promise<{ status: number; bodyText: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_PREFIX}${path}`);
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && onProgress) {
          onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)));
        }
      };
      xhr.onload = () => {
        resolve({ status: xhr.status, bodyText: xhr.responseText || '' });
      };
      xhr.onerror = () => {
        reject(new ApiError('Network error during file upload', 0));
      };
      xhr.onabort = () => {
        reject(new ApiError('Upload cancelled', 0));
      };
      xhr.send(formData);
    });

  let usedToken = getStoredAccessToken();
  let res = await sendOnce(usedToken);
  if (res.status === 401) {
    const refreshed = await tryRefreshToken(usedToken);
    if (refreshed) {
      usedToken = refreshed;
      res = await sendOnce(usedToken);
    }
  }

  if (res.status < 200 || res.status >= 300) {
    let detail = `Upload failed (${res.status})`;
    try {
      const parsed = JSON.parse(res.bodyText);
      if (typeof parsed.detail === 'string') {
        detail = parsed.detail;
      } else if (Array.isArray(parsed.detail)) {
        detail = parsed.detail.map((d: any) => d.msg || JSON.stringify(d)).join(', ');
      }
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(detail, res.status);
  }

  responseCache.clear();
  return JSON.parse(res.bodyText) as T;
}

export function resolveMediaUrl(url?: string | null): string | null {
  if (!url) return null;
  if (url.startsWith('/api/') && API_BASE) {
    return `${API_BASE}${url}`;
  }
  return url;
}

export function getFileDownloadUrl(fileId: string, inline = false): string {
  const token = getStoredAccessToken() || '';
  return `${API_PREFIX}/files/${fileId}/download?inline=${inline ? 'true' : 'false'}&token=${encodeURIComponent(token)}`;
}

export function getAttachmentDownloadUrl(
  att: { id?: string | null; file_id?: string | null },
  inline = false
): string {
  const token = getStoredAccessToken() || '';
  if (att.id && !att.id.startsWith('optimistic-')) {
    return `${API_PREFIX}/attachments/${att.id}/download?inline=${inline ? 'true' : 'false'}&token=${encodeURIComponent(token)}`;
  }
  if (att.file_id) {
    return getFileDownloadUrl(att.file_id, inline);
  }
  return '#';
}
