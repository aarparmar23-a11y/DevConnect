import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, BellRing, Check, CheckCheck } from 'lucide-react';
import { apiFetch, getCachedApiData, invalidateApiCache } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import { useWS } from '../contexts/WebSocketContext';
import { NotificationItem } from '../types';
import { Avatar, Badge, Button, EmptyState, SkeletonList } from '../components/ui/Primitives';

export function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>(() =>
    getCachedApiData<NotificationItem[]>('/notifications?unread_only=false') ?? []
  );
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(() =>
    !getCachedApiData<NotificationItem[]>('/notifications?unread_only=false')
  );
  const [pushPerm, setPushPerm] = useState<NotificationPermission>(
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'denied'
  );
  const { pushToast } = useToast();
  const { subscribe } = useWS();
  const navigate = useNavigate();

  const load = useCallback(async () => {
    const path = `/notifications?unread_only=${unreadOnly ? 'true' : 'false'}`;
    if (!getCachedApiData<NotificationItem[]>(path)) {
      setLoading(true);
    }
    try {
      const list = await apiFetch<NotificationItem[]>(path);
      setItems(list);
    } catch (err: any) {
      pushToast(err.message || 'Failed to load notifications', 'error');
    } finally {
      setLoading(false);
    }
  }, [unreadOnly, pushToast]);

  useEffect(() => {
    load();
    const unsub = subscribe((ev) => {
      if (ev.type === 'notification:new' && ev.notification) {
        const n = ev.notification as NotificationItem;
        setItems((prev) => (prev.some((x) => x.id === n.id) ? prev : [n, ...prev]));
      }
    });
    return unsub;
  }, [load, subscribe]);

  const markRead = async (id: string, link?: string | null) => {
    const snapshot = items;
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    try {
      await apiFetch(`/notifications/${id}/read`, { method: 'POST' });
      invalidateApiCache('/notifications');
      window.dispatchEvent(new Event('devspace:notifications-changed'));
      if (link) navigate(link);
    } catch (err: any) {
      setItems(snapshot);
      pushToast(err.message || 'Could not update notification', 'error');
    }
  };

  const markAll = async () => {
    const snapshot = items;
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    try {
      await apiFetch('/notifications/read-all', { method: 'POST' });
      invalidateApiCache('/notifications');
      window.dispatchEvent(new Event('devspace:notifications-changed'));
      pushToast('All notifications marked as read', 'success');
    } catch (err: any) {
      setItems(snapshot);
      pushToast(err.message || 'Could not mark notifications as read', 'error');
    }
  };

  const enableBrowserPush = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      pushToast('Desktop notifications are not supported in this browser', 'error');
      return;
    }
    const perm = await window.Notification.requestPermission();
    setPushPerm(perm);
    if (perm === 'granted') {
      pushToast('Desktop push notifications enabled', 'success');
    } else {
      pushToast('Desktop notification permission was not granted', 'info');
    }
  };

  const unreadItems = items.filter((i) => !i.is_read);
  const readItems = items.filter((i) => i.is_read);

  const renderItem = (n: NotificationItem) => (
    <div
      key={n.id}
      className={`p-4 flex items-start justify-between gap-4 transition-colors ${
        n.is_read ? 'opacity-75' : 'bg-[var(--accent-soft)]/30'
      }`}
    >
      <div className="flex items-start gap-3 flex-1 min-w-0">
        {n.actor && (
          <Link
            to={`/profile/${encodeURIComponent(n.actor.username)}`}
            title={`View ${n.actor.full_name}'s profile`}
            className="shrink-0 mt-0.5 hover:opacity-85 transition-opacity"
          >
            <Avatar
              name={n.actor.full_name}
              avatarUrl={n.actor.avatar_url}
              size="sm"
            />
          </Link>
        )}

        <div className="flex-1 min-w-0">
          <button
            type="button"
            onClick={() => markRead(n.id, n.link)}
            className="text-left w-full cursor-pointer"
          >
            <div className="flex flex-wrap items-center gap-2 mb-1">
              {!n.is_read && <span className="w-2 h-2 rounded-full bg-[var(--accent)]" />}
              <span className="text-sm font-semibold text-primary">{n.title}</span>
              <Badge className="capitalize">{n.type.replace('_', ' ')}</Badge>
            </div>
            <p className="text-xs text-secondary leading-relaxed">{n.body}</p>
          </button>

          <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] font-mono text-muted tabular-nums">
            {n.actor && (
              <Link
                to={`/profile/${encodeURIComponent(n.actor.username)}`}
                className="text-secondary hover:text-primary hover:underline"
              >
                @{n.actor.username}
              </Link>
            )}
            {n.actor && <span>·</span>}
            <span>{new Date(n.created_at).toLocaleString()}</span>
          </div>
        </div>
      </div>

      {!n.is_read && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => markRead(n.id)}
          title="Mark as read"
          aria-label="Mark notification as read"
        >
          <Check className="w-4 h-4" />
        </Button>
      )}
    </div>
  );

  return (
    <div className="px-6 sm:px-10 py-6 sm:py-8 max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <div className="kicker mb-1">Inbox</div>
          <h1 className="text-2xl font-semibold tracking-tight text-primary">Notifications</h1>
          <p className="text-xs text-secondary mt-0.5">
            Real-time updates on mentions, replies, invitations, task changes, and file uploads.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pushPerm === 'default' && (
            <Button variant="secondary" size="sm" onClick={enableBrowserPush}>
              <BellRing className="w-4 h-4" />
              Enable Desktop Push
            </Button>
          )}
          <Button
            variant={unreadOnly ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setUnreadOnly((v) => !v)}
          >
            {unreadOnly ? 'Unread Only' : 'All'}
          </Button>
          <Button variant="secondary" size="sm" onClick={markAll}>
            <CheckCheck className="w-3.5 h-3.5" />
            Mark All Read
          </Button>
        </div>
      </div>

      {loading ? (
        <SkeletonList rows={4} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell className="w-4 h-4" />}
          title="All caught up"
          description={
            unreadOnly
              ? 'You have no unread notifications.'
              : 'Notifications for messages, mentions, tasks, files, and invitations will appear here.'
          }
        />
      ) : (
        <div className="space-y-5">
          {unreadItems.length > 0 && (
            <section className="space-y-2">
              <h2 className="kicker">Unread ({unreadItems.length})</h2>
              <div className="surface-card rounded-xl overflow-hidden divide-y divide-[var(--border-subtle)]">
                {unreadItems.map(renderItem)}
              </div>
            </section>
          )}
          {!unreadOnly && readItems.length > 0 && (
            <section className="space-y-2">
              <h2 className="kicker">Earlier ({readItems.length})</h2>
              <div className="surface-card rounded-xl overflow-hidden divide-y divide-[var(--border-subtle)]">
                {readItems.map(renderItem)}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
