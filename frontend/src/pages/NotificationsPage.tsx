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
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <div className="kicker mb-1">Inbox</div>
          <h1 className="text-xl font-semibold tracking-tight text-primary">Notifications</h1>
          <p className="text-xs text-secondary mt-0.5">
            Replies, invitations, task assignments, file shares, and GitHub events.
          </p>
        </div>

        <div className="flex items-center gap-2">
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
              : 'Notifications for messages, tasks, files, and invitations will appear here.'
          }
        />
      ) : (
        <div className="surface-card rounded-[3px] overflow-hidden divide-y divide-[var(--border-subtle)]">
          {items.map((n) => (
            <div
              key={n.id}
              className={`p-4 flex items-start justify-between gap-4 transition-colors ${
                n.is_read ? 'opacity-70' : 'border-l-2 border-l-[var(--accent)] bg-[var(--bg-surface)]'
              }`}
            >
              <button
                type="button"
                onClick={() => markRead(n.id, n.link)}
                className="text-left flex-1 min-w-0 cursor-pointer"
              >
                <div className="flex items-center gap-2 mb-1">
                  {!n.is_read && <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />}
                  <span className="text-[13px] font-semibold text-primary">{n.title}</span>
                  <Badge className="uppercase">{n.type.replace('_', ' ')}</Badge>
                </div>
                <p className="text-xs text-secondary leading-relaxed">{n.body}</p>
                <span className="text-[10px] font-mono text-muted mt-1.5 block tabular-nums">
                  {new Date(n.created_at).toLocaleString()}
                </span>
              </button>

              {!n.is_read && (
                <button
                  type="button"
                  onClick={() => markRead(n.id)}
                  aria-label="Mark as read"
                  className="p-1.5 rounded-[3px] hover:bg-[var(--bg-hover)] text-secondary hover:text-primary cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
