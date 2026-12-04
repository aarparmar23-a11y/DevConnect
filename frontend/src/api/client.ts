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

export function getStoredAccessToken(): string | null {
  return localStorage.getItem(ACCESS_KEY);
}

export function getStoredRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY);
}

export function setStoredTokens(access: string, refresh: string) {
  localStorage.setItem(ACCESS_KEY, access);
  localStorage.setItem(REFRESH_KEY, refresh);
}

export function clearStoredTokens() {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let refreshPromise: Promise<string | null> | null = null;

async function tryRefreshToken(): Promise<string | null> {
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
        clearStoredTokens();
        return null;
      }
      const data = await resp.json();
      setStoredTokens(data.access_token, data.refresh_token);
      return data.access_token as string;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function apiFetchWithMeta<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<{ data: T; headers: Headers }> {
  const { skipAuth, headers: customHeaders, ...rest } = options;
  const headers = new Headers(customHeaders);

  if (!(rest.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (!skipAuth) {
    const token = getStoredAccessToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  let resp = await fetch(`${API_PREFIX}${path}`, { ...rest, headers });

  if (resp.status === 401 && !skipAuth) {
    const newAccess = await tryRefreshToken();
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
