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
    // Only poll as a fallback when WebSocket is disconnected
    let timer: number | undefined;
    if (!connected) {
      timer = window.setInterval(loadCount, 60000);
    }
    return () => {
      if (timer) clearInterval(timer);
      unsub();
    };
  }, [connected, subscribe]);

  return (
    <Link
      to="/app/notifications"
      aria-label={`Notifications (${unread} unread)`}
      className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg hover:bg-[var(--bg-hover)] text-secondary hover:text-primary transition-colors"
    >
      <Bell className="w-4 h-4" />
      {unread > 0 && (
        <span className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-semibold flex items-center justify-center">
          {unread > 9 ? '9+' : unread}
        </span>
      )}
    </Link>
  );
}
