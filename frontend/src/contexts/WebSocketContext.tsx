import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch, getStoredAccessToken, getWsUrl } from '../api/client';
import { useAuth } from './AuthContext';
import { useWorkspace } from './WorkspaceContext';

export type WSEvent = {
  type: string;
  room?: string;
  user_id?: string;
  user_name?: string;
  status?: string;
  message?: any;
  message_id?: string;
};

type Listener = (event: WSEvent) => void;

interface WebSocketContextValue {
  connected: boolean;
  onlineUserIds: Set<string>;
  sendEvent: (payload: Record<string, unknown>) => void;
  joinRoom: (room: string) => void;
  leaveRoom: (room: string) => void;
  subscribe: (fn: Listener) => () => void;
}

const WebSocketContext = createContext<WebSocketContextValue | null>(null);

export function WebSocketProvider({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const [connected, setConnected] = useState(false);
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set());
  const wsRef = useRef<WebSocket | null>(null);
  const listenersRef = useRef<Set<Listener>>(new Set());
  const joinedRoomsRef = useRef<Set<string>>(new Set());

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

  useEffect(() => {
    if (!user || !activeWorkspace) return;
    const token = getStoredAccessToken();
    if (!token) return;
    apiFetch<{ online_user_ids: string[] }>(
      `/workspaces/${activeWorkspace.id}/presence?token=${encodeURIComponent(token)}`
    )
      .then((res) => setOnlineUserIds(new Set(res.online_user_ids)))
      .catch(() => {});
  }, [user?.id, activeWorkspace?.id]);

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
        // Re-join any active rooms immediately upon initial connect or reconnect
        joinedRoomsRef.current.forEach((room) => {
          ws.send(JSON.stringify({ type: 'room:join', room }));
        });
        heartbeat = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (evt) => {
        try {
          const data: WSEvent = JSON.parse(evt.data);
          if (data.type === 'presence:update' && data.user_id) {
            setOnlineUserIds((prev) => {
              const next = new Set(prev);
              if (data.status === 'online') next.add(data.user_id!);
              else next.delete(data.user_id!);
              return next;
            });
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
  }, [user?.id]);

  return (
    <WebSocketContext.Provider
      value={{ connected, onlineUserIds, sendEvent, joinRoom, leaveRoom, subscribe }}
    >
      {children}
    </WebSocketContext.Provider>
  );
}

export function useWS() {
  const ctx = useContext(WebSocketContext);
  if (!ctx) throw new Error('useWS must be used inside WebSocketProvider');
  return ctx;
}
