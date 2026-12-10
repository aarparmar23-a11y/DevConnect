import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { apiFetch, getCachedApiData } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWS } from '../contexts/WebSocketContext';

export function NotificationBell() {
  const { user } = useAuth();
  const [unread, setUnread] = useState<number>(
    () => getCachedApiData<{ count: number }>('/notifications/unread-count')?.count ?? 0
  );
  const { connected, subscribe } = useWS();
  const wasConnectedRef = useRef(connected);
  const seenNotifIdsRef = useRef<Set<string>>(new Set());

  const loadCount = useCallback(() => {
    apiFetch<{ count: number }>('/notifications/unread-count')
      .then((res) => setUnread(res.count))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadCount();
    const unsub = subscribe((ev) => {
      if (ev.type === 'notification:new') {
        const nid = ev.notification?.id;
        if (nid) {
          if (seenNotifIdsRef.current.has(nid)) return;
          seenNotifIdsRef.current.add(nid);
        }
        if (!ev.notification || ev.notification.actor_id !== user?.id) {
          setUnread((prev) => prev + 1);
        }
      }
    });
    const onLocalChange = () => loadCount();
    window.addEventListener('devspace:notifications-changed', onLocalChange);
    return () => {
      window.removeEventListener('devspace:notifications-changed', onLocalChange);
      unsub();
    };
  }, [loadCount, subscribe, user?.id]);

  // Poll only while WS is disconnected; refresh once on reconnect after drop
  useEffect(() => {
    if (connected) {
      if (!wasConnectedRef.current) {
        loadCount();
      }
      wasConnectedRef.current = true;
      return;
    }
    wasConnectedRef.current = false;
    const timer = window.setInterval(loadCount, 60000);
    return () => clearInterval(timer);
  }, [connected, loadCount]);

  return (
    <Link
      to="/app/notifications"
      aria-label={`Notifications (${unread} unread)`}
      className="relative inline-flex items-center justify-center w-8 h-8 rounded-lg hover:bg-[var(--bg-hover)] text-secondary hover:text-primary transition-colors"
    >
      <Bell className="w-4 h-4" />
      {unread > 0 && (
        <span className="absolute top-0.5 right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[var(--accent)] text-[var(--accent-text)] font-mono text-[9px] font-semibold flex items-center justify-center tabular-nums">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </Link>
  );
}
