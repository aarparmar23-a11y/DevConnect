import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Check, CheckCheck } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useToast } from '../contexts/ToastContext';
import { NotificationItem } from '../types';
import { Badge, Button, EmptyState, SkeletonList } from '../components/ui/Primitives';

export function NotificationsPage() {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const load = async () => {
    setLoading(true);
    try {
      const list = await apiFetch<NotificationItem[]>(
        `/notifications?unread_only=${unreadOnly ? 'true' : 'false'}`
      );
      setItems(list);
    } catch (err: any) {
      pushToast(err.message || 'Failed to load notifications', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [unreadOnly]);

  const markRead = async (id: string, link?: string | null) => {
    await apiFetch(`/notifications/${id}/read`, { method: 'POST' });
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    if (link) navigate(link);
  };

  const markAll = async () => {
    await apiFetch('/notifications/read-all', { method: 'POST' });
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    pushToast('All notifications marked as read', 'success');
  };

  return (
    <div className="p-5 md:p-7 max-w-4xl mx-auto space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-primary">Notifications Centre</h1>
          <p className="text-xs text-secondary mt-0.5">
            Stay up to date on replies, invitations, task assignments, file shares, and GitHub events.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant={unreadOnly ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setUnreadOnly((v) => !v)}
          >
            {unreadOnly ? 'Showing Unread' : 'All Notifications'}
          </Button>
          <Button variant="secondary" size="sm" onClick={markAll}>
            <CheckCheck className="w-4 h-4" />
            Mark All Read
          </Button>
        </div>
      </div>

      {loading ? (
        <SkeletonList rows={4} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<Bell className="w-5 h-5" />}
          title="All caught up"
          description={
            unreadOnly
              ? 'You have no unread notifications.'
              : 'Notifications for messages, tasks, files, and invitations will appear here.'
          }
        />
      ) : (
        <div className="surface-card rounded-xl overflow-hidden divide-y divide-[var(--border-subtle)]">
          {items.map((n) => (
            <div
              key={n.id}
              className={`p-4 flex items-start justify-between gap-4 transition-colors ${
                n.is_read ? 'opacity-75' : 'bg-[var(--accent-soft)]/30'
              }`}
            >
              <button
                type="button"
                onClick={() => markRead(n.id, n.link)}
                className="text-left flex-1 min-w-0 cursor-pointer"
              >
                <div className="flex items-center gap-2 mb-1">
                  {!n.is_read && <span className="w-2 h-2 rounded-full bg-[var(--accent)]" />}
                  <span className="text-sm font-semibold text-primary">{n.title}</span>
                  <Badge className="capitalize">{n.type.replace('_', ' ')}</Badge>
                </div>
                <p className="text-xs text-secondary leading-relaxed">{n.body}</p>
                <span className="text-[11px] text-muted mt-1 block">
                  {new Date(n.created_at).toLocaleString()}
                </span>
              </button>

              {!n.is_read && (
                <button
                  type="button"
                  onClick={() => markRead(n.id)}
                  aria-label="Mark as read"
                  className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-secondary hover:text-primary cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
