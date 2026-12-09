import React, { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertCircle,
  ChevronUp,
  CornerUpLeft,
  Edit3,
  Hash,
  MessageSquarePlus,
  Paperclip,
  Plus,
  RotateCcw,
  Send,
  SmilePlus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, apiFetchWithMeta, getFileDownloadUrl } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useWS } from '../contexts/WebSocketContext';
import { useToast } from '../contexts/ToastContext';
import { Channel, DMThread, FileItem, Message, Project } from '../types';
import { Avatar, Badge, Button, Input, Modal } from '../components/ui/Primitives';
import { resolveProjectPermissions } from '../utils/permissions';

const QUICK_EMOJIS = ['🚀', '👍', '🔥', '👀', '✅', '❤️'];
const PAGE_SIZE = 40;

type OptimisticMessage = Message & {
  _optimistic?: 'sending' | 'failed';
  _payload?: {
    content: string;
    reply_to_id: string | null;
    attachment_file_ids: string[];
  };
};

export function ChatPage() {
  const { projectId, threadId } = useParams<{ projectId?: string; threadId?: string }>();
  const { user } = useAuth();
  const { activeWorkspace, members } = useWorkspace();
  const { getUserPresence, sendEvent, joinRoom, leaveRoom, subscribe } = useWS();
  const { pushToast } = useToast();

  const [project, setProject] = useState<Project | null>(null);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [dms, setDms] = useState<DMThread[]>([]);
  const [activeMode, setActiveMode] = useState<'channel' | 'dm'>('channel');
  const [activeId, setActiveId] = useState<string | null>(null);

  const [messages, setMessages] = useState<OptimisticMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editingMsg, setEditingMsg] = useState<Message | null>(null);
  const [editContent, setEditContent] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<FileItem[]>([]);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const [showMembersPanel, setShowMembersPanel] = useState(true);

  const [newChannelOpen, setNewChannelOpen] = useState(false);
  const [chName, setChName] = useState('');
  const [chTopic, setChTopic] = useState('');
  const [reactionPickerFor, setReactionPickerFor] = useState<string | null>(null);

  const listContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const typingTimerRef = useRef<number | null>(null);
  const messageCacheRef = useRef<Record<string, { items: OptimisticMessage[]; hasMore: boolean }>>({});

  const { perms } = resolveProjectPermissions(project, activeWorkspace);
  const canSendMessages = !projectId || activeMode === 'dm' || perms.has('send_messages');
  const canEditOwnMessages = !projectId || activeMode === 'dm' || perms.has('edit_own_messages');
  const canDeleteAnyMessage = projectId ? perms.has('delete_messages') : false;

  const activeRoomKey = activeId ? `${activeMode}:${activeId}` : null;
  const activeChannel = activeMode === 'channel' ? channels.find((c) => c.id === activeId) : null;
  const activeDm = activeMode === 'dm' ? dms.find((d) => d.id === activeId) : null;

  const updateRoomCache = (roomKey: string, items: OptimisticMessage[], more: boolean) => {
    messageCacheRef.current[roomKey] = {
      items: items.filter((m) => !m._optimistic),
      hasMore: more,
    };
  };

  useEffect(() => {
    if (!activeWorkspace) return;
    const controller = new AbortController();
    let cancelled = false;

    setActiveId(null);
    Promise.all([
      projectId
        ? apiFetch<Project>(`/projects/${projectId}`, { signal: controller.signal })
        : Promise.resolve(null),
      projectId
        ? apiFetch<Channel[]>(`/projects/${projectId}/channels`, { signal: controller.signal })
        : Promise.resolve([] as Channel[]),
      apiFetch<DMThread[]>(`/workspaces/${activeWorkspace.id}/dms`, { signal: controller.signal }),
    ])
      .then(([proj, chs, dmList]) => {
        if (cancelled) return;
        setProject(proj);
        setChannels(chs);
        setDms(dmList);
        if (threadId) {
          setActiveMode('dm');
          setActiveId(threadId);
        } else if (chs.length > 0) {
          setActiveMode('channel');
          setActiveId(chs[0].id);
        } else if (dmList.length > 0) {
          setActiveMode('dm');
          setActiveId(dmList[0].id);
        }
      })
      .catch((err: any) => {
        if (err?.name !== 'AbortError' && !cancelled) {
          pushToast(err.message || 'Failed to load channels', 'error');
        }
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [projectId, threadId, activeWorkspace?.id]);

  // Fetch initial page of messages & persist WS room membership
  useEffect(() => {
    if (!activeId) return;
    const room = `${activeMode}:${activeId}`;
    joinRoom(room);
    setTypingUsers({});

    const cached = messageCacheRef.current[room];
    if (cached) {
      setMessages(cached.items);
      setHasMore(cached.hasMore);
      setLoadingMessages(false);
    } else {
      setMessages([]);
      setHasMore(false);
      setLoadingMessages(true);
    }

    const controller = new AbortController();
    const endpoint =
      activeMode === 'channel'
        ? `/channels/${activeId}/messages?limit=${PAGE_SIZE}`
        : `/dms/${activeId}/messages?limit=${PAGE_SIZE}`;

    const t0 = performance.now();
    apiFetchWithMeta<Message[]>(endpoint, { signal: controller.signal })
      .then(({ data: list, headers }) => {
        const more = headers.get('X-Has-More') === 'true';
        const serverMs = headers.get('X-Process-Time-Ms');
        console.debug(
          `[OUTPOST Chat] loaded ${list.length} msgs for ${room} in ${Math.round(
            performance.now() - t0
          )}ms (server=${serverMs || '?'}ms)`
        );
        setMessages((prev) => {
          // Preserve any optimistic messages still in flight for this room
          const inFlight = prev.filter((m) => m._optimistic);
          const merged = [...list, ...inFlight.filter((o) => !list.some((s) => s.id === o.id))];
          updateRoomCache(room, list, more);
          return merged;
        });
        setHasMore(more);

        if (activeMode === 'channel') {
          setChannels((prev) =>
            prev.map((c) => (c.id === activeId ? { ...c, unread_count: 0 } : c))
          );
        } else {
          setDms((prev) => prev.map((d) => (d.id === activeId ? { ...d, unread_count: 0 } : d)));
        }
        if (!cached) {
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'auto' }), 20);
        }
      })
      .catch((err: any) => {
        if (err?.name !== 'AbortError') {
          pushToast(err.message || 'Failed to load messages', 'error');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoadingMessages(false);
        }
      });

    return () => {
      controller.abort();
      leaveRoom(room);
    };
  }, [activeId, activeMode, joinRoom, leaveRoom]);

  // Keep project permissions synced in real time when roles change
  useEffect(() => {
    if (!projectId) return;
    const projRoom = `project:${projectId}`;
    joinRoom(projRoom);
    const unsub = subscribe((ev) => {
      if (ev.room === projRoom && (ev.type === 'role:updated' || ev.type === 'member:updated')) {
        apiFetch<Project>(`/projects/${projectId}`).then(setProject).catch(() => {});
      }
    });
    return () => {
      unsub();
      leaveRoom(projRoom);
    };
  }, [projectId, joinRoom, leaveRoom, subscribe]);

  const handleLoadOlder = async () => {
    if (!activeId || !hasMore || loadingOlder || messages.length === 0) return;
    const oldest = messages.find((m) => !m._optimistic);
    if (!oldest) return;

    const el = listContainerRef.current;
    const prevScrollHeight = el ? el.scrollHeight : 0;

    setLoadingOlder(true);
    try {
      const endpoint =
        activeMode === 'channel'
          ? `/channels/${activeId}/messages?limit=${PAGE_SIZE}&before_id=${encodeURIComponent(oldest.id)}`
          : `/dms/${activeId}/messages?limit=${PAGE_SIZE}&before_id=${encodeURIComponent(oldest.id)}`;
      const { data: older, headers } = await apiFetchWithMeta<Message[]>(endpoint);
      const more = headers.get('X-Has-More') === 'true';
      setHasMore(more);
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const uniqueOlder = older.filter((m) => !existingIds.has(m.id));
        const next = [...uniqueOlder, ...prev];
        if (activeRoomKey) updateRoomCache(activeRoomKey, next, more);
        return next;
      });
      requestAnimationFrame(() => {
        if (el) {
          el.scrollTop = el.scrollHeight - prevScrollHeight;
        }
      });
    } catch (err: any) {
      pushToast(err.message || 'Failed to load older messages', 'error');
    } finally {
      setLoadingOlder(false);
    }
  };

  // Listen to real-time WS events
  useEffect(() => {
    const unsub = subscribe((ev) => {
      if (ev.room !== activeRoomKey) return;
      if (ev.type === 'message:new' && ev.message) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === ev.message.id)) return prev;
          // If this is our own message arriving via WS before the HTTP response finishes,
          // reconcile the oldest matching optimistic "sending" item.
          const optIdx = prev.findIndex(
            (m) =>
              m._optimistic === 'sending' &&
              m.sender_id === ev.message.sender_id &&
              m.content === ev.message.content
          );
          let next: OptimisticMessage[];
          if (optIdx !== -1) {
            next = [...prev];
            next[optIdx] = ev.message;
          } else {
            next = [...prev, ev.message];
          }
          if (activeRoomKey) updateRoomCache(activeRoomKey, next, hasMore);
          return next;
        });
        setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 30);
      } else if (ev.type === 'message:updated' && ev.message) {
        setMessages((prev) => {
          const next = prev.map((m) => (m.id === ev.message.id ? ev.message : m));
          if (activeRoomKey) updateRoomCache(activeRoomKey, next, hasMore);
          return next;
        });
      } else if (ev.type === 'message:deleted' && ev.message_id) {
        setMessages((prev) => {
          const next = prev.filter((m) => m.id !== ev.message_id);
          if (activeRoomKey) updateRoomCache(activeRoomKey, next, hasMore);
          return next;
        });
      } else if (ev.type === 'typing:start' && ev.user_id && ev.user_id !== user?.id) {
        setTypingUsers((prev) => ({ ...prev, [ev.user_id!]: ev.user_name || 'Someone' }));
      } else if (ev.type === 'typing:stop' && ev.user_id) {
        setTypingUsers((prev) => {
          const next = { ...prev };
          delete next[ev.user_id!];
          return next;
        });
      }
    });
    return unsub;
  }, [activeRoomKey, hasMore, subscribe, user?.id]);

  const handleTyping = (value: string) => {
    setDraft(value);
    if (!activeRoomKey) return;
    sendEvent({ type: 'typing:start', room: activeRoomKey });
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      sendEvent({ type: 'typing:stop', room: activeRoomKey });
    }, 1800);
  };

  const dispatchMessagePost = async (
    tempId: string,
    targetMode: 'channel' | 'dm',
    targetId: string,
    payload: { content: string; reply_to_id: string | null; attachment_file_ids: string[] }
  ) => {
    const endpoint =
      targetMode === 'channel' ? `/channels/${targetId}/messages` : `/dms/${targetId}/messages`;
    const room = `${targetMode}:${targetId}`;
    const t0 = performance.now();

    try {
      const { data: created, headers } = await apiFetchWithMeta<Message>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      console.debug(
        `[OUTPOST Chat] persisted ${created.id} in ${Math.round(
          performance.now() - t0
        )}ms (server=${headers.get('X-Process-Time-Ms') || '?'}ms)`
      );
      setMessages((prev) => {
        const alreadyConfirmedViaWs = prev.some((m) => m.id === created.id);
        let next: OptimisticMessage[];
        if (alreadyConfirmedViaWs) {
          next = prev.filter((m) => m.id !== tempId);
        } else {
          const exists = prev.some((m) => m.id === tempId);
          next = exists
            ? prev.map((m) => (m.id === tempId ? created : m))
            : [...prev, created];
        }
        updateRoomCache(room, next, hasMore);
        return next;
      });
    } catch (err: any) {
      setMessages((prev) =>
        prev.map((m) => (m.id === tempId ? { ...m, _optimistic: 'failed' } : m))
      );
      pushToast(err.message || 'Failed to send message', 'error');
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeId || !user || (!draft.trim() && pendingAttachments.length === 0)) return;

    const targetMode = activeMode;
    const targetId = activeId;
    const roomKey = `${targetMode}:${targetId}`;
    if (activeRoomKey) sendEvent({ type: 'typing:stop', room: activeRoomKey });

    const content = draft.trim() || `Shared ${pendingAttachments.length} attachment(s)`;
    const payload = {
      content,
      reply_to_id: replyTo?.id || null,
      attachment_file_ids: pendingAttachments.map((a) => a.id),
    };
    const nowIso = new Date().toISOString();
    const tempId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const optimisticMsg: OptimisticMessage = {
      id: tempId,
      workspace_id: activeWorkspace?.id || '',
      channel_id: targetMode === 'channel' ? targetId : null,
      dm_thread_id: targetMode === 'dm' ? targetId : null,
      sender_id: user.id,
      sender: user,
      content,
      reply_to_id: replyTo?.id || null,
      reply_preview: replyTo
        ? {
            id: replyTo.id,
            sender_name: replyTo.sender.full_name,
            content: replyTo.content.slice(0, 140),
          }
        : null,
      is_edited: false,
      created_at: nowIso,
      updated_at: nowIso,
      reactions: [],
      attachments: pendingAttachments.map((f) => ({
        id: f.id,
        file_id: f.id,
        filename: f.name,
        content_type: f.mime_type,
        size_bytes: f.size_bytes,
      })),
      _optimistic: 'sending',
      _payload: payload,
    };

    // Optimistically render immediately
    setMessages((prev) => [...prev, optimisticMsg]);
    setDraft('');
    setReplyTo(null);
    setPendingAttachments([]);
    setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);

    void dispatchMessagePost(tempId, targetMode, targetId, payload);
  };

  const handleRetrySend = (m: OptimisticMessage) => {
    if (!activeId || !m._payload) return;
    setMessages((prev) =>
      prev.map((item) => (item.id === m.id ? { ...item, _optimistic: 'sending' } : item))
    );
    void dispatchMessagePost(m.id, activeMode, activeId, m._payload);
  };

  const handleAttachFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !projectId) return;
    const form = new FormData();
    form.append('file', file);
    form.append('visibility', 'project');
    try {
      const uploaded = await apiFetch<FileItem>(`/projects/${projectId}/files/upload`, {
        method: 'POST',
        body: form,
      });
      setPendingAttachments((prev) => [...prev, uploaded]);
      pushToast(`Attached ${uploaded.name}`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Attachment upload failed', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleToggleReaction = async (messageId: string, emoji: string) => {
    setReactionPickerFor(null);
    try {
      const updated = await apiFetch<Message>(`/messages/${messageId}/reactions`, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      });
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } catch (err: any) {
      pushToast(err.message || 'Could not update reaction', 'error');
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMsg || !editContent.trim()) return;
    try {
      const updated = await apiFetch<Message>(`/messages/${editingMsg.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: editContent }),
      });
      setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setEditingMsg(null);
    } catch (err: any) {
      pushToast(err.message || 'Failed to edit message', 'error');
    }
  };

  const handleDeleteMsg = async (id: string) => {
    try {
      await apiFetch(`/messages/${id}`, { method: 'DELETE' });
      setMessages((prev) => prev.filter((m) => m.id !== id));
    } catch (err: any) {
      pushToast(err.message || 'Failed to delete message', 'error');
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !chName.trim()) return;
    try {
      const created = await apiFetch<Channel>(`/projects/${projectId}/channels`, {
        method: 'POST',
        body: JSON.stringify({
          name: chName.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
          topic: chTopic,
        }),
      });
      setChannels((prev) => [...prev, created]);
      setActiveMode('channel');
      setActiveId(created.id);
      setNewChannelOpen(false);
      setChName('');
      setChTopic('');
      pushToast(`Channel #${created.name} created`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to create channel', 'error');
    }
  };

  const startDirectMessage = async (recipientId: string) => {
    if (!activeWorkspace || recipientId === user?.id) return;
    try {
      const thread = await apiFetch<DMThread>('/dms', {
        method: 'POST',
        body: JSON.stringify({ workspace_id: activeWorkspace.id, recipient_id: recipientId }),
      });
      setDms((prev) => (prev.some((d) => d.id === thread.id) ? prev : [...prev, thread]));
      setActiveMode('dm');
      setActiveId(thread.id);
    } catch (err: any) {
      pushToast(err.message || 'Could not open direct message', 'error');
    }
  };

  const typingNames = Object.values(typingUsers);

  return (
    <div className="h-full flex min-h-0 overflow-hidden">
      {/* Channels & DMs Sidebar */}
      <aside className="w-56 lg:w-60 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col">
        <div className="p-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <h1 className="text-xs font-semibold uppercase tracking-wider text-muted">Channels</h1>
          {projectId && (
            <button
              type="button"
              onClick={() => setNewChannelOpen(true)}
              aria-label="Create channel"
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-muted hover:text-primary cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-5 scroll-region">
          <div className="space-y-0.5">
            {channels.map((ch) => {
              const selected = activeMode === 'channel' && activeId === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => {
                    setActiveMode('channel');
                    setActiveId(ch.id);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[13px] cursor-pointer border ${
                    selected
                      ? 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-primary font-medium'
                      : 'border-transparent text-secondary hover:text-primary hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Hash className="w-3.5 h-3.5 text-muted shrink-0" />
                    <span className="truncate">{ch.name}</span>
                  </span>
                  {ch.unread_count > 0 && !selected && (
                    <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded-[2px] bg-[var(--accent)] text-[var(--accent-text)] tabular-nums">
                      {ch.unread_count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div>
            <div className="px-2 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
              Direct Messages
            </div>
            <div className="space-y-0.5">
              {dms.map((dm) => {
                const selected = activeMode === 'dm' && activeId === dm.id;
                const dmPresence = getUserPresence(dm.other_user.id, dm.other_user.presence_status);
                return (
                  <button
                    key={dm.id}
                    type="button"
                    onClick={() => {
                      setActiveMode('dm');
                      setActiveId(dm.id);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-[13px] cursor-pointer border ${
                      selected
                        ? 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-primary font-medium'
                        : 'border-transparent text-secondary hover:text-primary hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Avatar
                        name={dm.other_user.full_name}
                        avatarUrl={dm.other_user.avatar_url}
                        size="xs"
                        presence={dmPresence}
                      />
                      <span className="truncate text-xs">{dm.other_user.full_name}</span>
                    </span>
                    {dm.unread_count > 0 && !selected && (
                      <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded-[2px] bg-[var(--accent)] text-[var(--accent-text)] tabular-nums">
                        {dm.unread_count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </aside>

      {/* Chat Stage */}
      <section className="flex-1 flex flex-col min-w-0 bg-[var(--bg-canvas)]">
        {/* Channel Header */}
        <div className="h-12 px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {activeChannel ? (
              <>
                <Hash className="w-4 h-4 text-muted shrink-0" />
                <span className="font-semibold text-sm text-primary">{activeChannel.name}</span>
                {activeChannel.topic && (
                  <span className="hidden sm:inline text-xs text-muted truncate border-l border-[var(--border-subtle)] pl-2.5">
                    {activeChannel.topic}
                  </span>
                )}
              </>
            ) : activeDm ? (
              <>
                <Avatar
                  name={activeDm.other_user.full_name}
                  size="xs"
                  presence={getUserPresence(activeDm.other_user.id, activeDm.other_user.presence_status)}
                />
                <span className="font-semibold text-sm text-primary">
                  {activeDm.other_user.full_name}
                </span>
                <span className="text-xs text-muted">@{activeDm.other_user.username}</span>
              </>
            ) : (
              <span className="text-sm text-muted">Select a channel</span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowMembersPanel((v) => !v)}
            aria-label="Toggle members sidebar"
            className="p-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Users className="w-4 h-4" />
          </button>
        </div>

        {/* Message List */}
        <div ref={listContainerRef} className="flex-1 overflow-y-auto p-4 space-y-3 scroll-region">
          {hasMore && (
            <div className="flex justify-center pb-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleLoadOlder}
                loading={loadingOlder}
              >
                <ChevronUp className="w-3.5 h-3.5" />
                Load older messages
              </Button>
            </div>
          )}

          {loadingMessages && messages.length === 0 && (
            <p className="text-xs text-muted">Loading conversation…</p>
          )}
          {!loadingMessages && messages.length === 0 && (
            <div className="py-12 text-center text-xs text-muted">
              No messages here yet. Start the conversation below!
            </div>
          )}

          {messages.map((m) => {
            const isOwn = m.sender_id === user?.id;
            const isSending = m._optimistic === 'sending';
            const isFailed = m._optimistic === 'failed';

            return (
              <div
                key={m.id}
                className={`group relative flex items-start gap-3 px-2.5 py-2 rounded-[3px] hover:bg-[var(--bg-surface)] transition-colors ${
                  isSending ? 'opacity-70' : ''
                }`}
              >
                <Avatar
                  name={m.sender.full_name}
                  avatarUrl={m.sender.avatar_url}
                  presence={getUserPresence(m.sender_id, m.sender.presence_status)}
                />
                <div className="flex-1 min-w-0">
                  {m.reply_preview && (
                    <div className="flex items-center gap-1.5 text-[11px] text-muted mb-1 pl-2 border-l-2 border-[var(--accent)]">
                      <CornerUpLeft className="w-3 h-3" />
                      <span className="font-medium text-secondary">{m.reply_preview.sender_name}:</span>
                      <span className="truncate">{m.reply_preview.content}</span>
                    </div>
                  )}

                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-semibold text-primary">{m.sender.full_name}</span>
                    <span className="text-[11px] text-muted">
                      {new Date(m.created_at).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {m.is_edited && <span className="text-[10px] text-muted">(edited)</span>}
                    {isSending && <span className="text-[10px] text-muted">Sending…</span>}
                    {isFailed && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-rose-400">
                        <AlertCircle className="w-3 h-3" />
                        Failed
                        <button
                          type="button"
                          onClick={() => handleRetrySend(m)}
                          className="underline hover:text-rose-300 ml-1 inline-flex items-center gap-0.5 cursor-pointer"
                        >
                          <RotateCcw className="w-2.5 h-2.5" /> Retry
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setMessages((prev) => prev.filter((item) => item.id !== m.id))
                          }
                          className="underline text-muted hover:text-primary ml-1 cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </span>
                    )}
                  </div>

                  {editingMsg?.id === m.id ? (
                    <form onSubmit={handleSaveEdit} className="mt-1.5 flex items-center gap-2">
                      <input
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 text-sm rounded-lg bg-[var(--bg-canvas)] border border-[var(--accent)] text-primary"
                        autoFocus
                      />
                      <Button type="submit" size="sm">
                        Save
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setEditingMsg(null)}>
                        Cancel
                      </Button>
                    </form>
                  ) : (
                    <p className="text-sm text-secondary whitespace-pre-wrap break-words mt-0.5 leading-relaxed">
                      {m.content}
                    </p>
                  )}

                  {m.attachments.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {m.attachments.map((att) => (
                        <a
                          key={att.id}
                          href={att.file_id ? getFileDownloadUrl(att.file_id, false) : '#'}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-primary hover:border-[var(--accent)]"
                        >
                          <Paperclip className="w-3.5 h-3.5 text-muted" />
                          <span>{att.filename}</span>
                          <span className="text-muted">({Math.ceil(att.size_bytes / 1024)} KB)</span>
                        </a>
                      ))}
                    </div>
                  )}

                  {m.reactions.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {m.reactions.map((r) => {
                        const reacted = user ? r.user_ids.includes(user.id) : false;
                        return (
                          <button
                            key={r.emoji}
                            type="button"
                            onClick={() => handleToggleReaction(m.id, r.emoji)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border cursor-pointer ${
                              reacted
                                ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-primary'
                                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-secondary'
                            }`}
                          >
                            <span>{r.emoji}</span>
                            <span>{r.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Hover Actions (disabled while optimistic message is unsaved) */}
                {!m._optimistic && (
                  <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded-lg p-0.5 shadow-sm">
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() =>
                          setReactionPickerFor(reactionPickerFor === m.id ? null : m.id)
                        }
                        aria-label="Add reaction"
                        className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-secondary cursor-pointer"
                      >
                        <SmilePlus className="w-3.5 h-3.5" />
                      </button>
                      {reactionPickerFor === m.id && (
                        <div className="absolute right-0 bottom-8 z-30 flex items-center gap-1 p-1.5 rounded-xl surface-elevated shadow-xl">
                          {QUICK_EMOJIS.map((em) => (
                            <button
                              key={em}
                              type="button"
                              onClick={() => handleToggleReaction(m.id, em)}
                              className="p-1 rounded hover:bg-[var(--bg-hover)] text-sm cursor-pointer"
                            >
                              {em}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyTo(m)}
                      aria-label="Reply to message"
                      className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-secondary cursor-pointer"
                    >
                      <CornerUpLeft className="w-3.5 h-3.5" />
                    </button>
                    {isOwn && canEditOwnMessages && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMsg(m);
                          setEditContent(m.content);
                        }}
                        aria-label="Edit message"
                        className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-secondary cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {((isOwn && canEditOwnMessages) || canDeleteAnyMessage) && (
                      <button
                        type="button"
                        onClick={() => handleDeleteMsg(m.id)}
                        aria-label="Delete message"
                        className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>

        {/* Typing indicator + Composer */}
        <div className="p-3 pt-1 shrink-0">
          {typingNames.length > 0 && (
            <div className="text-[11px] text-muted px-2 pb-1">
              {typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing…
            </div>
          )}

          {replyTo && (
            <div className="flex items-center justify-between px-3 py-1.5 mb-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs">
              <span className="text-secondary truncate">
                Replying to <strong className="text-primary">{replyTo.sender.full_name}</strong>:{' '}
                {replyTo.content}
              </span>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                aria-label="Cancel reply"
                className="text-muted hover:text-primary p-1 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {pendingAttachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-1.5">
              {pendingAttachments.map((att) => (
                <Badge key={att.id} tone="accent">
                  <Paperclip className="w-3 h-3" />
                  {att.name}
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id))
                    }
                    aria-label={`Remove ${att.name}`}
                    className="ml-1 hover:text-rose-400 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}

          <form
            onSubmit={handleSend}
            className="flex items-center gap-2 p-2 rounded-[3px] surface-card"
          >
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleAttachFile}
            />
            <button
              type="button"
              disabled={!canSendMessages}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach file"
              className="p-2 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <input
              type="text"
              disabled={!canSendMessages}
              value={draft}
              onChange={(e) => handleTyping(e.target.value)}
              placeholder={
                !canSendMessages
                  ? 'Read-only access in this channel'
                  : activeChannel
                  ? `Message #${activeChannel.name} (use @username to mention)`
                  : activeDm
                  ? `Message @${activeDm.other_user.username}`
                  : 'Select a channel...'
              }
              aria-label="Message input"
              className="flex-1 bg-transparent text-sm text-primary placeholder:text-muted focus:outline-none disabled:opacity-50"
            />
            <Button type="submit" size="sm" disabled={!activeId || !canSendMessages}>
              <Send className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Send</span>
            </Button>
          </form>
        </div>
      </section>

      {/* Right Presence Panel */}
      {showMembersPanel && (
        <aside className="hidden lg:flex w-56 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-col">
          <div className="p-3 border-b border-[var(--border-subtle)] text-xs font-semibold uppercase tracking-wider text-muted">
            Team Presence ({members.length})
          </div>
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2 scroll-region">
            {members.map((m) => {
              const st = getUserPresence(m.user_id, m.user.presence_status);
              const statusLabel =
                st === 'dnd' ? 'Do Not Disturb' : st.charAt(0).toUpperCase() + st.slice(1);
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg hover:bg-[var(--bg-hover)]"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Avatar
                      name={m.user.full_name}
                      avatarUrl={m.user.avatar_url}
                      size="sm"
                      presence={st}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-primary truncate">
                        {m.user.full_name}
                      </div>
                      <div className="text-[10px] text-muted truncate">{statusLabel}</div>
                    </div>
                  </div>
                  {m.user_id !== user?.id && (
                    <button
                      type="button"
                      onClick={() => startDirectMessage(m.user_id)}
                      title={`Message ${m.user.full_name}`}
                      aria-label={`Direct message ${m.user.full_name}`}
                      className="p-1.5 rounded hover:bg-[var(--bg-elevated)] text-muted hover:text-primary cursor-pointer"
                    >
                      <MessageSquarePlus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </aside>
      )}

      {/* New Channel Modal */}
      <Modal open={newChannelOpen} onClose={() => setNewChannelOpen(false)} title="Create Channel">
        <form onSubmit={handleCreateChannel} className="space-y-4">
          <Input
            label="Channel Name"
            placeholder="e.g., release-ops"
            value={chName}
            onChange={(e) => setChName(e.target.value.toLowerCase().replace(/\s+/g, '-'))}
            required
          />
          <Input
            label="Topic"
            placeholder="What is discussed in this channel?"
            value={chTopic}
            onChange={(e) => setChTopic(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setNewChannelOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Create Channel</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
