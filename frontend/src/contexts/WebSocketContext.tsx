import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, getStoredAccessToken, getWsUrl, invalidateApiCache } from '../api/client';
import { PresenceStatus, UserProfile } from '../types';
import { useAuth } from './AuthContext';
import { useToast } from './ToastContext';
import { useWorkspace } from './WorkspaceContext';

export type WSEvent = {
  type: string;
  room?: string;
  user_id?: string;
  user_name?: string;
  status?: string;
  is_online?: boolean;
  message?: any;
  message_id?: string;
  notification?: {
    id: string;
    title: string;
    body: string;
    type: string;
    link?: string | null;
    project_id?: string | null;
    actor_id?: string | null;
    created_at?: string;
  };
  task?: any;
  task_id?: string;
  file?: any;
  file_id?: string;
  folder?: any;
  folder_id?: string;
  label?: any;
  label_id?: string;
  role?: any;
  deleted_role_id?: string;
  project_id?: string;
  old_name?: string;
};

type Listener = (event: WSEvent) => void;

interface WebSocketActionsValue {
  connected: boolean;
  sendEvent: (payload: Record<string, unknown>) => void;
  joinRoom: (room: string) => void;
  leaveRoom: (room: string) => void;
  subscribe: (fn: Listener) => () => void;
}

interface WebSocketContextValue extends WebSocketActionsValue {
  onlineUserIds: Set<string>;
  presenceMap: Record<string, PresenceStatus>;
  getUserPresence: (userId?: string | null, fallback?: string | null) => PresenceStatus;
  updatePresence: (status: PresenceStatus) => Promise<void>;
  refreshProjectPresence: (projectId: string) => void;
}

const WebSocketActionsContext = createContext<WebSocketActionsValue | null>(null);
const WebSocketContext = createContext<WebSocketContextValue | null>(null);

function normalizePresence(raw?: string | null): PresenceStatus {
  if (!raw) return 'offline';
  if (raw === 'idle') return 'away';
  if (raw === 'online' || raw === 'away' || raw === 'busy' || raw === 'dnd' || raw === 'offline') {
    return raw;
  }
  return 'online';
}

export function WebSocketProvider({ children }: { children: React.ReactNode }) {
  const { user, updateLocalUser } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const { pushToast } = useToast();
  const [connected, setConnected] = useState(false);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const [presenceMap, setPresenceMap] = useState<Record<string, PresenceStatus>>({});
  const wsRef = useRef<WebSocket | null>(null);
  const listenersRef = useRef<Set<Listener>>(new Set());
  const joinedRoomsRef = useRef<Set<string>>(new Set());
  const userStatusRef = useRef<PresenceStatus>('online');

  useEffect(() => {
    if (user?.presence_status) {
      userStatusRef.current = normalizePresence(user.presence_status);
    }
  }, [user?.presence_status]);

  const subscribe = useCallback((fn: Listener) => {
    listenersRef.current.add(fn);
    return () => {
      listenersRef.current.delete(fn);
    };
  }, []);

  const sendEvent = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    }
  }, []);

  const joinRoom = useCallback((room: string) => {
    joinedRoomsRef.current.add(room);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:join', room }));
    }
  }, []);

  const leaveRoom = useCallback((room: string) => {
    joinedRoomsRef.current.delete(room);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:leave', room }));
    }
  }, []);

  const updatePresence = useCallback(
    async (status: PresenceStatus) => {
      userStatusRef.current = status;
      if (user) {
        updateLocalUser({ presence_status: status });
        setPresenceMap((prev) => ({ ...prev, [user.id]: status }));
        setOnlineUserIds((prev) => {
          const next = new Set(prev);
          if (status !== 'offline') next.add(user.id);
          else next.delete(user.id);
          return next;
        });
      }
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'presence:status', status }));
      }
      const updated = await apiFetch<UserProfile>('/users/me/presence', {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      updateLocalUser({ presence_status: updated.presence_status });
    },
    [user?.id, updateLocalUser]
  );

  const getUserPresence = useCallback(
    (userId?: string | null, fallback?: string | null): PresenceStatus => {
      if (userId && presenceMap[userId]) {
        return presenceMap[userId];
      }
      if (userId && onlineUserIds.has(userId)) {
        return normalizePresence(fallback || 'online');
      }
      if (fallback) {
        return normalizePresence(fallback);
      }
      return 'offline';
    },
    [presenceMap, onlineUserIds]
  );

  const refreshProjectPresence = useCallback(
    (projectId: string) => {
      if (!user || !projectId) return;
      const token = getStoredAccessToken();
      if (!token) return;
      apiFetch<{ online_user_ids: string[]; statuses?: Record<string, string> }>(
        `/projects/${projectId}/presence?token=${encodeURIComponent(token)}`
      )
        .then((res) => {
          setOnlineUserIds((prev) => {
            const next = new Set(prev);
            res.online_user_ids.forEach((uid) => next.add(uid));
            return next;
          });
          if (res.statuses) {
            const parsed: Record<string, PresenceStatus> = {};
            for (const [uid, st] of Object.entries(res.statuses)) {
              parsed[uid] = normalizePresence(st);
            }
            setPresenceMap((prev) => ({ ...prev, ...parsed }));
          }
        })
        .catch(() => {});
    },
    [user?.id]
  );

  useEffect(() => {
    if (!user || !activeWorkspace) return;
    const token = getStoredAccessToken();
    if (!token) return;
    apiFetch<{ online_user_ids: string[]; statuses?: Record<string, string> }>(
      `/workspaces/${activeWorkspace.id}/presence?token=${encodeURIComponent(token)}`
    )
      .then((res) => {
        setOnlineUserIds(new Set(res.online_user_ids));
        if (res.statuses) {
          const parsed: Record<string, PresenceStatus> = {};
          for (const [uid, st] of Object.entries(res.statuses)) {
            parsed[uid] = normalizePresence(st);
          }
          setPresenceMap((prev) => ({ ...prev, ...parsed }));
        }
      })
      .catch(() => {});
  }, [user?.id, activeWorkspace?.id]);

  // Automatic inactivity -> away handling (only when manually set to 'online')
  useEffect(() => {
    if (!user) return;
    let autoAway = false;
    let idleTimer: number | undefined;
    const IDLE_MS = 10 * 60 * 1000;

    const resetIdle = () => {
      if (autoAway && userStatusRef.current === 'away') {
        autoAway = false;
        sendEvent({ type: 'presence:status', status: 'online' });
        updateLocalUser({ presence_status: 'online' });
        setPresenceMap((prev) => ({ ...prev, [user.id]: 'online' }));
      }
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        if (userStatusRef.current === 'online') {
          autoAway = true;
          sendEvent({ type: 'presence:status', status: 'away' });
          updateLocalUser({ presence_status: 'away' });
          setPresenceMap((prev) => ({ ...prev, [user.id]: 'away' }));
        }
      }, IDLE_MS);
    };

    const events = ['mousemove', 'keydown', 'click', 'scroll'] as const;
    events.forEach((ev) => window.addEventListener(ev, resetIdle, { passive: true }));
    resetIdle();

    return () => {
      if (idleTimer) clearTimeout(idleTimer);
      events.forEach((ev) => window.removeEventListener(ev, resetIdle));
    };
  }, [user?.id, sendEvent, updateLocalUser]);

  useEffect(() => {
    if (!user) {
      wsRef.current?.close();
      wsRef.current = null;
      setConnected(false);
      return;
    }

    let cancelled = false;
    let retryMs = 1000;
    let timer: number | undefined;
    let heartbeat: number | undefined;

    const connect = () => {
      const token = getStoredAccessToken();
      if (!token || cancelled) return;

      const ws = new WebSocket(getWsUrl(token));
      wsRef.current = ws;

      ws.onopen = () => {
        retryMs = 1000;
        setConnected(true);
        joinedRoomsRef.current.forEach((room) => {
          ws.send(JSON.stringify({ type: 'room:join', room }));
        });
        heartbeat = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'presence:heartbeat' }));
          }
        }, 25000);
      };

      ws.onmessage = (evt) => {
        try {
          const data: WSEvent = JSON.parse(evt.data);
          if (data.type === 'connected' && data.user_id && data.status) {
            const st = normalizePresence(data.status);
            setPresenceMap((prev) => ({ ...prev, [data.user_id!]: st }));
          }
          if (data.type === 'presence:update' && data.user_id) {
            const st = normalizePresence(data.status);
            setPresenceMap((prev) => ({ ...prev, [data.user_id!]: st }));
            setOnlineUserIds((prev) => {
              const next = new Set(prev);
              if (data.is_online ?? st !== 'offline') next.add(data.user_id!);
              else next.delete(data.user_id!);
              return next;
            });
          }
          if (data.type === 'notification:new' && data.notification) {
            invalidateApiCache('/notifications');
            const n = data.notification;
            if (n.actor_id !== user.id) {
              if (userStatusRef.current !== 'dnd') {
                pushToast(`${n.title}${n.body ? ` — ${n.body}` : ''}`, 'info');
              }
              if (
                typeof window !== 'undefined' &&
                'Notification' in window &&
                Notification.permission === 'granted' &&
                document.hidden &&
                userStatusRef.current !== 'dnd'
              ) {
                try {
                  new Notification(n.title, { body: n.body });
                } catch {
                  // ignore browser notification block
                }
              }
            }
          }
          listenersRef.current.forEach((fn) => fn(data));
        } catch {
          // ignore malformed messages
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (heartbeat) clearInterval(heartbeat);
        if (!cancelled) {
          timer = window.setTimeout(connect, retryMs);
          retryMs = Math.min(retryMs * 2, 15000);
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      if (heartbeat) clearInterval(heartbeat);
      wsRef.current?.close();
    };
  }, [user?.id, pushToast]);

  const actionsValue = useMemo<WebSocketActionsValue>(
    () => ({
      connected,
      sendEvent,
      joinRoom,
      leaveRoom,
      subscribe,
    }),
    [connected, sendEvent, joinRoom, leaveRoom, subscribe]
  );

  const value = useMemo(
    () => ({
      connected,
      onlineUserIds,
      presenceMap,
      getUserPresence,
      updatePresence,
      refreshProjectPresence,
      sendEvent,
      joinRoom,
      leaveRoom,
      subscribe,
    }),
    [
      connected,
      onlineUserIds,
      presenceMap,
      getUserPresence,
      updatePresence,
      refreshProjectPresence,
      sendEvent,
      joinRoom,
      leaveRoom,
      subscribe,
    ]
  );

  return (
    <WebSocketActionsContext.Provider value={actionsValue}>
      <WebSocketContext.Provider value={value}>
        {children}
      </WebSocketContext.Provider>
    </WebSocketActionsContext.Provider>
  );
}

export function useWSActions() {
  const ctx = useContext(WebSocketActionsContext);
  if (!ctx) throw new Error('useWSActions must be used inside WebSocketProvider');
  return ctx;
}

export function useWS() {
  const ctx = useContext(WebSocketContext);
  if (!ctx) throw new Error('useWS must be used inside WebSocketProvider');
  return ctx;
}
