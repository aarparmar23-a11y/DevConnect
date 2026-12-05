import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useWS } from '../contexts/WebSocketContext';

export function NotificationBell() {
  const [unread, setUnread] = useState(0);
  const { connected, subscribe } = useWS();

  const loadCount = () => {
    apiFetch<{ count: number }>('/notifications/unread-count')
      .then((res) => setUnread(res.count))
      .catch(() => {});
  };

  useEffect(() => {
    loadCount();
    const unsub = subscribe((ev) => {
      if (ev.type === 'notification:new') loadCount();
    });
    const onLocalChange = () => loadCount();
    window.addEventListener('devspace:notifications-changed', onLocalChange);
    // Only poll as a fallback when WebSocket is disconnected
    let timer: number | undefined;
    if (!connected) {
      timer = window.setInterval(loadCount, 60000);
    }
    return () => {
      if (timer) clearInterval(timer);
      window.removeEventListener('devspace:notifications-changed', onLocalChange);
      unsub();
    };
  }, [connected, subscribe]);

  return (
    <Link
      to="/app/notifications"
      aria-label={`Notifications (${unread} unread)`}
      className="relative inline-flex items-center justify-center w-8 h-8 rounded-[3px] hover:bg-[var(--bg-hover)] text-secondary hover:text-primary transition-colors"
    >
      <Bell className="w-3.5 h-3.5" />
      {unread > 0 && (
        <span className="absolute top-1 right-1 min-w-[14px] h-3.5 px-1 rounded-[2px] bg-[var(--accent)] text-[var(--accent-text)] font-mono text-[9px] font-semibold flex items-center justify-center tabular-nums">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </Link>
  );
}
