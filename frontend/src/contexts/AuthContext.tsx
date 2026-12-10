import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  apiFetch,
  clearStoredTokens,
  getCachedUserProfile,
  getStoredAccessToken,
  getStoredRefreshToken,
  setCachedUserProfile,
  setStoredTokens,
} from '../api/client';
import { TokenPair, UserProfile } from '../types';

interface AuthContextValue {
  user: UserProfile | null;
  sessionVersion: number;
  loading: boolean;
  login: (email: string, password: string, options?: { rememberMe?: boolean }) => Promise<UserProfile>;
  register: (data: { email: string; username: string; full_name: string; password: string }) => Promise<UserProfile>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateLocalUser: (patch: Partial<UserProfile>) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(() => {
    if (!getStoredAccessToken()) return null;
    return getCachedUserProfile<UserProfile>();
  });
  const [sessionVersion, setSessionVersion] = useState(0);
  const [loading, setLoading] = useState(() => {
    if (!getStoredAccessToken()) return false;
    return !getCachedUserProfile<UserProfile>();
  });

  const refreshUser = useCallback(async () => {
    const token = getStoredAccessToken();
    if (!token) {
      setCachedUserProfile(null);
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const prevCached = getCachedUserProfile<UserProfile>();
      const me = await apiFetch<UserProfile>('/auth/me', { fresh: true });
      setCachedUserProfile(me);
      setUser(me);
      const identityChanged =
        prevCached &&
        (prevCached.full_name !== me.full_name ||
          prevCached.username !== me.username ||
          prevCached.avatar_url !== me.avatar_url ||
          prevCached.presence_status !== me.presence_status);
      if (identityChanged) {
        window.dispatchEvent(new Event('devspace:profile-updated'));
      }
    } catch {
      clearStoredTokens();
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = async (email: string, password: string, options?: { rememberMe?: boolean }) => {
    const data = await apiFetch<TokenPair>('/auth/login', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify({ email, password }),
    });
    const rememberMe = options?.rememberMe ?? true;
    setStoredTokens(data.access_token, data.refresh_token, rememberMe);
    setCachedUserProfile(data.user);
    setUser(data.user);
    setSessionVersion((v) => v + 1);
    return data.user;
  };

  const register = async (payload: {
    email: string;
    username: string;
    full_name: string;
    password: string;
  }) => {
    const data = await apiFetch<TokenPair>('/auth/register', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify(payload),
    });
    setStoredTokens(data.access_token, data.refresh_token);
    setCachedUserProfile(data.user);
    setUser(data.user);
    setSessionVersion((v) => v + 1);
    return data.user;
  };

  const logout = async () => {
    const refresh = getStoredRefreshToken();
    clearStoredTokens();
    localStorage.removeItem('devspace_active_workspace_id');
    setUser(null);
    setSessionVersion((v) => v + 1);
    if (refresh) {
      try {
        await apiFetch('/auth/logout', {
          method: 'POST',
          skipAuth: true,
          body: JSON.stringify({ refresh_token: refresh }),
        });
      } catch {
        // ignore network errors on logout
      }
    }
  };

  const updateLocalUser = useCallback((patch: Partial<UserProfile>) => {
    setUser((prev) => {
      const next = prev ? { ...prev, ...patch } : prev;
      if (next) setCachedUserProfile(next);
      return next;
    });
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, sessionVersion, loading, login, register, logout, refreshUser, updateLocalUser }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
