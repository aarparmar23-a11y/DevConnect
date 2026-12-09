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
const responseCache = new Map<string, { data: unknown; ts: number }>();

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

async function _executeFetch<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<{ data: T; headers: Headers }> {
  const { skipAuth, headers: customHeaders, ...rest } = options;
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

  let resp = await fetch(`${API_PREFIX}${path}`, { ...rest, headers });

  if (resp.status === 401 && !skipAuth) {
    const newAccess = await tryRefreshToken(usedToken);
    if (newAccess) {
      headers.set('Authorization', `Bearer ${newAccess}`);
      resp = await fetch(`${API_PREFIX}${path}`, { ...rest, headers });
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

export async function apiFetchWithMeta<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<{ data: T; headers: Headers }> {
  const method = (options.method || 'GET').toUpperCase();
  const isGet = method === 'GET';
  const key = _cacheKey(path, options.skipAuth);

  if (isGet && !options.signal) {
    const existing = inflightGets.get(key);
    if (existing) {
      return existing as Promise<{ data: T; headers: Headers }>;
    }
    const req = _executeFetch<T>(path, options)
      .then((res) => {
        responseCache.set(key, { data: res.data, ts: Date.now() });
        return res;
      })
      .finally(() => {
        inflightGets.delete(key);
      });
    inflightGets.set(key, req);
    return req;
  }

  const res = await _executeFetch<T>(path, options);
  if (isGet) {
    responseCache.set(key, { data: res.data, ts: Date.now() });
  } else {
    // Mutation: clear cached GET entries to avoid stale data across tabs
    responseCache.clear();
  }
  return res;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<T> {
  const { data } = await apiFetchWithMeta<T>(path, options);
  return data;
}

export function getFileDownloadUrl(fileId: string, inline = false): string {
  const token = getStoredAccessToken() || '';
  return `${API_PREFIX}/files/${fileId}/download?inline=${inline ? 'true' : 'false'}&token=${encodeURIComponent(token)}`;
}
