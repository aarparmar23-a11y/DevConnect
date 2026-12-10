import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  BarChart2,
  Calendar as CalendarIcon,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  CornerUpLeft,
  Edit3,
  FileText,
  Hash,
  Image as ImageIcon,
  MessageSquarePlus,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  PhoneOff,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Send,
  SmilePlus,
  Square,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  apiFetch,
  apiFetchWithMeta,
  getAttachmentDownloadUrl,
  getFileDownloadUrl,
  uploadWithProgress,
} from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useWS } from '../contexts/WebSocketContext';
import { useToast } from '../contexts/ToastContext';
import {
  Channel,
  DMThread,
  FileItem,
  Message,
  Project,
  ProjectMember,
  UserSearchResult,
} from '../types';
import {
  Avatar,
  Badge,
  Button,
  Input,
  Modal,
  PresenceDot,
  Textarea,
} from '../components/ui/Primitives';
import { BrandLogo } from '../components/ui/BrandLogo';
import { MentionText } from '../components/ui/MentionText';
import { resolveProjectPermissions } from '../utils/permissions';

type BubbleThemeKey = 'smile' | 'fire' | 'love' | 'cool' | null;

type RichMessagePayload =
  | { kind: 'text' }
  | { kind: 'image'; src: string; caption?: string }
  | { kind: 'file'; fileName: string; fileSize: string; url: string }
  | { kind: 'audio'; url: string }
  | { kind: 'code'; file: string; code: string; errorLine?: number | null }
  | {
      kind: 'poll';
      question: string;
      options: { label: string; votes: number }[];
    };

type ExtendedMessage = Message & {
  _optimistic?: 'sending' | 'failed';
  _payload?: {
    content: string;
    reply_to_id: string | null;
    attachment_file_ids: string[];
  };
  _rich?: RichMessagePayload;
};

interface PendingUploadItem {
  id: string;
  file: File;
  kind: 'image' | 'file';
  previewUrl?: string;
  name: string;
  sizeBytes: number;
}

interface LocalTeamRoom {
  id: string;
  name: string;
  pinned: boolean;
  memberIds: string[];
  channelId?: string;
}

interface ScheduledMeetingItem {
  id: string;
  title: string;
  timeLabel: string;
}

const BUBBLE_THEMES: { key: BubbleThemeKey; emoji: string; label: string; cls: string }[] = [
  {
    key: 'smile',
    emoji: '😊',
    label: 'Happy',
    cls: '!bg-amber-300/95 !text-slate-900 !border-amber-500/80',
  },
  {
    key: 'fire',
    emoji: '🔥',
    label: 'Fire',
    cls: '!bg-orange-300/95 !text-orange-950 !border-orange-500/80',
  },
  {
    key: 'love',
    emoji: '❤️',
    label: 'Love',
    cls: '!bg-rose-300/95 !text-rose-950 !border-rose-500/80',
  },
  {
    key: 'cool',
    emoji: '😎',
    label: 'Cool',
    cls: '!bg-sky-300/95 !text-sky-950 !border-sky-500/80',
  },
  {
    key: null,
    emoji: '✕',
    label: 'Reset',
    cls: '',
  },
];

const QUICK_EMOJIS = ['🚀', '👍', '🔥', '👀', '✅', '❤️'];
const PAGE_SIZE = 40;

export function ChatPage() {
  const { projectId, threadId } = useParams<{ projectId?: string; threadId?: string }>();
  const { user } = useAuth();
  const { activeWorkspace, members } = useWorkspace();
  const { getUserPresence, refreshProjectPresence, sendEvent, joinRoom, leaveRoom, subscribe } = useWS();
  const { pushToast } = useToast();

  // Backend entities
  const [project, setProject] = useState<Project | null>(null);
  const [projMembers, setProjMembers] = useState<ProjectMember[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [dms, setDms] = useState<DMThread[]>([]);

  // Active room selection (channel, DM thread, or Outpost team room)
  const [activeMode, setActiveMode] = useState<'channel' | 'dm'>('channel');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [localTeams, setLocalTeams] = useState<LocalTeamRoom[]>([]);
  const [pinnedContactIds, setPinnedContactIds] = useState<Record<string, boolean>>({});
  const [pinnedChannelIds, setPinnedChannelIds] = useState<Record<string, boolean>>({});
  const [meetings, setMeetings] = useState<ScheduledMeetingItem[]>([]);

  // Drawer & UI popovers
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [showPresencePanel, setShowPresencePanel] = useState(true);
  const [drawerSearch, setDrawerSearch] = useState('');
  const [pinnedOnlyFilter, setPinnedOnlyFilter] = useState(false);
  const [logoMenuOpen, setLogoMenuOpen] = useState(false);
  const [roomMenuOpen, setRoomMenuOpen] = useState(false);
  const [meetingMenuOpen, setMeetingMenuOpen] = useState(false);
  const [selectPeopleOpen, setSelectPeopleOpen] = useState(false);
  const [selectedMeetMembers, setSelectedMeetMembers] = useState<string[]>([]);
  const [activeCallLabel, setActiveCallLabel] = useState<string | null>(null);

  // Composer & horizontal tray
  const [trayOpen, setTrayOpen] = useState(false);
  const [selectedDmRecipientIds, setSelectedDmRecipientIds] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<FileItem[]>([]);
  const [pendingUploads, setPendingUploads] = useState<PendingUploadItem[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const pendingUploadsRef = useRef<PendingUploadItem[]>([]);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});

  // Voice recording
  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);

  // Messages, pagination, actions & local bubble moods
  const [messages, setMessages] = useState<ExtendedMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [openActionMsgId, setOpenActionMsgId] = useState<string | null>(null);
  const [openThemeMsgId, setOpenThemeMsgId] = useState<string | null>(null);
  const [reactionPickerFor, setReactionPickerFor] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [bubbleThemes, setBubbleThemes] = useState<Record<string, BubbleThemeKey>>({});
  const [pinnedMsgIdByRoom, setPinnedMsgIdByRoom] = useState<Record<string, string>>({});
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  // Modals
  const [newChannelOpen, setNewChannelOpen] = useState(false);
  const [chName, setChName] = useState('');
  const [chTopic, setChTopic] = useState('');

  const [createGroupOpen, setCreateGroupOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupSelectedIds, setNewGroupSelectedIds] = useState<string[]>([]);

  const [renameGroupOpen, setRenameGroupOpen] = useState(false);
  const [renameGroupValue, setRenameGroupValue] = useState('');

  const [addMembersOpen, setAddMembersOpen] = useState(false);
  const [addMemberIds, setAddMemberIds] = useState<string[]>([]);

  const [removeMembersOpen, setRemoveMembersOpen] = useState(false);
  const [pinMsgModalOpen, setPinMsgModalOpen] = useState(false);
  const [contactsModalOpen, setContactsModalOpen] = useState(false);
  const [globalUserQuery, setGlobalUserQuery] = useState('');
  const [globalUserResults, setGlobalUserResults] = useState<UserSearchResult[]>([]);
  const [searchingGlobalUsers, setSearchingGlobalUsers] = useState(false);

  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [codeFile, setCodeFile] = useState('');
  const [codeBody, setCodeBody] = useState('');
  const [codeErrorLine, setCodeErrorLine] = useState('');

  const [pollModalOpen, setPollModalOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOpt1, setPollOpt1] = useState('');
  const [pollOpt2, setPollOpt2] = useState('');

  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [schedTitle, setSchedTitle] = useState('');
  const [schedTime, setSchedTime] = useState('');

  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);

  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const messageCacheRef = useRef<
    Record<string, { items: ExtendedMessage[]; hasMore: boolean }>
  >({});

  const { perms } = resolveProjectPermissions(project, activeWorkspace);
  const canSendMessages = !projectId || activeMode === 'dm' || perms.has('send_messages');
  const canEditOwnMessages =
    !projectId || activeMode === 'dm' || perms.has('edit_own_messages');
  const canDeleteAnyMessage = projectId ? perms.has('delete_messages') : false;

  // Directory of server members + active DM partners (so global DMs appear in Contacts)
  const directoryMembers = useMemo(() => {
    const base =
      projectId && projMembers.length > 0
        ? projMembers.map((pm) => ({
            id: pm.user_id,
            name: pm.user.full_name,
            username: pm.user.username,
            avatar_url: pm.user.avatar_url,
            presence_status: pm.user.presence_status,
          }))
        : members.map((m) => ({
            id: m.user_id,
            name: m.user.full_name,
            username: m.user.username,
            avatar_url: m.user.avatar_url,
            presence_status: m.user.presence_status,
          }));
    const seen = new Set(base.map((b) => b.id));
    const extras = dms
      .map((d) => d.other_user)
      .filter((u) => {
        if (!u || seen.has(u.id)) return false;
        seen.add(u.id);
        return true;
      })
      .map((u) => ({
        id: u.id,
        name: u.full_name,
        username: u.username,
        avatar_url: u.avatar_url,
        presence_status: u.presence_status,
      }));
    return [...base, ...extras];
  }, [projectId, projMembers, members, dms]);

  // Cleanup camera & recording streams on unmount
  useEffect(() => {
    return () => {
      if (recTimerRef.current) clearInterval(recTimerRef.current);
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      if (camStreamRef.current) {
        camStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.onstop = null;
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  // Restore local team rooms, pin preferences, and meetings per workspace
  useEffect(() => {
    if (!activeWorkspace) return;
    try {
      const savedTeams = localStorage.getItem(`outpost_teams_${activeWorkspace.id}`);
      setLocalTeams(savedTeams ? JSON.parse(savedTeams) : []);
      const savedPins = localStorage.getItem(`outpost_pinned_contacts_${activeWorkspace.id}`);
      setPinnedContactIds(savedPins ? JSON.parse(savedPins) : {});
      const savedChPins = localStorage.getItem(`outpost_pinned_channels_${activeWorkspace.id}`);
      setPinnedChannelIds(savedChPins ? JSON.parse(savedChPins) : {});
      const savedMeetings = localStorage.getItem(`outpost_meetings_${activeWorkspace.id}`);
      setMeetings(savedMeetings ? JSON.parse(savedMeetings) : []);
    } catch {
      setLocalTeams([]);
      setPinnedContactIds({});
      setPinnedChannelIds({});
      setMeetings([]);
    }
  }, [activeWorkspace?.id]);

  const persistWorkspaceExtras = useCallback(
    (
      nextTeams: LocalTeamRoom[],
      nextPins: Record<string, boolean>,
      nextChPins: Record<string, boolean>,
      nextMeetings: ScheduledMeetingItem[]
    ) => {
      if (!activeWorkspace) return;
      try {
        localStorage.setItem(`outpost_teams_${activeWorkspace.id}`, JSON.stringify(nextTeams));
        localStorage.setItem(`outpost_pinned_contacts_${activeWorkspace.id}`, JSON.stringify(nextPins));
        localStorage.setItem(`outpost_pinned_channels_${activeWorkspace.id}`, JSON.stringify(nextChPins));
        localStorage.setItem(`outpost_meetings_${activeWorkspace.id}`, JSON.stringify(nextMeetings));
      } catch {
        // ignore storage quota errors
      }
    },
    [activeWorkspace]
  );

  const updateRoomCache = (
    roomKey: string,
    items: ExtendedMessage[],
    more: boolean
  ) => {
    messageCacheRef.current[roomKey] = {
      items: items.filter((m) => !m._optimistic),
      hasMore: more,
    };
  };

  // Load project, channels, and DMs from backend without aborting project requests when workspace metadata updates
  const targetWorkspaceId =
    activeWorkspace?.id ||
    (() => {
      try {
        return localStorage.getItem('devspace_active_workspace_id');
      } catch {
        return null;
      }
    })();

  useEffect(() => {
    if (projectId) {
      refreshProjectPresence(projectId);
    }
  }, [projectId, refreshProjectPresence]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    if (!projectId) {
      setProject(null);
      setProjMembers([]);
      setChannels([]);
      if (threadId) {
        setActiveMode('dm');
        setActiveId(threadId);
      }
      return () => {
        cancelled = true;
        controller.abort();
      };
    }

    setActiveId(null);
    Promise.all([
      apiFetch<Project>(`/projects/${projectId}`, { signal: controller.signal }),
      apiFetch<ProjectMember[]>(`/projects/${projectId}/members`, {
        signal: controller.signal,
      }).catch(() => [] as ProjectMember[]),
      apiFetch<Channel[]>(`/projects/${projectId}/channels`, {
        signal: controller.signal,
      }),
    ])
      .then(([proj, pMembers, chs]) => {
        if (cancelled) return;
        setProject(proj);
        if (Array.isArray(pMembers)) setProjMembers(pMembers);
        setChannels(chs);

        if (threadId) {
          setActiveMode('dm');
          setActiveId(threadId);
        } else if (chs.length > 0) {
          setActiveMode('channel');
          setActiveId(chs[0].id);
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
  }, [projectId, threadId]);

  useEffect(() => {
    if (projectId) {
      refreshProjectPresence(projectId);
    }
  }, [projectId, refreshProjectPresence]);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    apiFetch<DMThread[]>('/dms', { signal: controller.signal })
      .then((dmList) => {
        if (cancelled) return;
        setDms(dmList);
        if (!projectId && !threadId && dmList.length > 0) {
          setActiveMode('dm');
          setActiveId(dmList[0].id);
        } else if (projectId && !threadId && dmList.length > 0) {
          setActiveId((prev) => prev || dmList[0].id);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [targetWorkspaceId, projectId, threadId]);

  // Determine active channel / DM / team metadata
  const activeLocalTeam = useMemo(
    () => localTeams.find((t) => t.id === activeId) || null,
    [localTeams, activeId]
  );

  const backendTargetId = useMemo(() => {
    if (!activeId) return null;
    if (activeLocalTeam?.channelId) return activeLocalTeam.channelId;
    if (activeLocalTeam) return null;
    return activeId;
  }, [activeId, activeLocalTeam]);

  const backendTargetMode: 'channel' | 'dm' = activeLocalTeam ? 'channel' : activeMode;
  const activeRoomKey = activeId ? `${backendTargetMode}:${backendTargetId || activeId}` : null;

  const activeChannel = useMemo(() => {
    if (activeLocalTeam?.channelId) {
      return channels.find((c) => c.id === activeLocalTeam.channelId) || null;
    }
    return activeMode === 'channel' ? channels.find((c) => c.id === activeId) || null : null;
  }, [activeLocalTeam, activeMode, activeId, channels]);

  const activeDm = useMemo(
    () => (activeMode === 'dm' ? dms.find((d) => d.id === activeId) || null : null),
    [activeMode, activeId, dms]
  );

  // Fetch initial page of messages & join WS room
  useEffect(() => {
    if (!activeId) return;
    const roomKey = `${backendTargetMode}:${backendTargetId || activeId}`;
    setTypingUsers({});
    setOpenActionMsgId(null);
    setOpenThemeMsgId(null);
    setEditingMsgId(null);

    if (!backendTargetId) {
      setMessages([]);
      setHasMore(false);
      setLoadingMessages(false);
      return;
    }

    joinRoom(roomKey);

    const cached = messageCacheRef.current[roomKey];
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
      backendTargetMode === 'channel'
        ? `/channels/${backendTargetId}/messages?limit=${PAGE_SIZE}`
        : `/dms/${backendTargetId}/messages?limit=${PAGE_SIZE}`;

    const t0 = performance.now();
    apiFetchWithMeta<Message[]>(endpoint, { signal: controller.signal })
      .then(({ data: list, headers }) => {
        const more = headers.get('X-Has-More') === 'true';
        const serverMs = headers.get('X-Process-Time-Ms');
        console.debug(
          `[OUTPOST Chat] loaded ${list.length} msgs for ${roomKey} in ${Math.round(
            performance.now() - t0
          )}ms (server=${serverMs || '?'}ms)`
        );
        setMessages((prev) => {
          const inFlight = prev.filter((m) => m._optimistic);
          const merged = [
            ...list,
            ...inFlight.filter((o) => !list.some((s) => s.id === o.id)),
          ];
          updateRoomCache(roomKey, list, more);
          return merged;
        });
        setHasMore(more);

        if (backendTargetMode === 'channel') {
          setChannels((prev) =>
            prev.map((c) => (c.id === backendTargetId ? { ...c, unread_count: 0 } : c))
          );
        } else {
          setDms((prev) =>
            prev.map((d) => (d.id === backendTargetId ? { ...d, unread_count: 0 } : d))
          );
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
      leaveRoom(roomKey);
    };
  }, [activeId, backendTargetId, backendTargetMode, joinRoom, leaveRoom]);

  // Keep project permissions & members synced in real time
  useEffect(() => {
    if (!projectId) return;
    const projRoom = `project:${projectId}`;
    joinRoom(projRoom);
    const unsub = subscribe((ev) => {
      if (
        ev.room === projRoom &&
        (ev.type === 'role:updated' ||
          ev.type === 'member:updated' ||
          ev.type === 'member:added' ||
          ev.type === 'member:removed')
      ) {
        apiFetch<Project>(`/projects/${projectId}`, { fresh: true }).then(setProject).catch(() => {});
        apiFetch<ProjectMember[]>(`/projects/${projectId}/members`, { fresh: true })
          .then(setProjMembers)
          .catch(() => {});
      }
    });
    return () => {
      unsub();
      leaveRoom(projRoom);
    };
  }, [projectId, joinRoom, leaveRoom, subscribe]);

  // Global user search inside Contacts / Find People modal
  useEffect(() => {
    if (!contactsModalOpen) {
      setGlobalUserQuery('');
      setGlobalUserResults([]);
      setSearchingGlobalUsers(false);
      return;
    }
    const q = globalUserQuery.trim();
    if (!q) {
      setGlobalUserResults([]);
      setSearchingGlobalUsers(false);
      return;
    }
    setSearchingGlobalUsers(true);
    let cancelled = false;
    const timer = window.setTimeout(() => {
      apiFetch<UserSearchResult[]>(`/users/search?q=${encodeURIComponent(q)}`)
        .then((res) => {
          if (!cancelled) setGlobalUserResults(res);
        })
        .catch(() => {
          if (!cancelled) setGlobalUserResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingGlobalUsers(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [contactsModalOpen, globalUserQuery]);

  const hasMoreRef = useRef(hasMore);
  hasMoreRef.current = hasMore;

  // Real-time message & typing events
  useEffect(() => {
    const unsub = subscribe((ev) => {
      if (ev.type === 'notification:new' && ev.notification?.type === 'message') {
        const link = ev.notification.link || '';
        const dmMatch = link.match(/\/app\/dm\/([^/?#]+)/);
        const targetThreadId = dmMatch?.[1];
        if (targetThreadId) {
          let found = false;
          setDms((prev) =>
            prev.map((d) => {
              if (d.id !== targetThreadId) return d;
              found = true;
              const isActiveDm = activeRoomKey === `dm:${targetThreadId}`;
              return {
                ...d,
                unread_count: isActiveDm ? 0 : (d.unread_count || 0) + 1,
                last_message_preview: ev.notification?.body || d.last_message_preview,
              };
            })
          );
          if (!found) {
            apiFetch<DMThread[]>('/dms', { fresh: true }).then(setDms).catch(() => {});
          }
        } else {
          apiFetch<DMThread[]>('/dms', { fresh: true }).then(setDms).catch(() => {});
        }
      }
      if (ev.room !== activeRoomKey) return;
      if (ev.type === 'message:new' && ev.message) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === ev.message.id)) return prev;
          const optIdx = prev.findIndex(
            (m) =>
              m._optimistic === 'sending' &&
              m.sender_id === ev.message.sender_id &&
              m.content === ev.message.content
          );
          let next: ExtendedMessage[];
          if (optIdx !== -1) {
            const rich = prev[optIdx]._rich;
            next = [...prev];
            next[optIdx] = rich ? { ...ev.message, _rich: rich } : ev.message;
          } else {
            next = [...prev, ev.message];
          }
          if (activeRoomKey) updateRoomCache(activeRoomKey, next, hasMoreRef.current);
          return next;
        });
        setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 30);
      } else if (ev.type === 'message:updated' && ev.message) {
        setMessages((prev) => {
          const next = prev.map((m) => (m.id === ev.message.id ? { ...m, ...ev.message } : m));
          if (activeRoomKey) updateRoomCache(activeRoomKey, next, hasMoreRef.current);
          return next;
        });
      } else if (ev.type === 'message:deleted' && ev.message_id) {
        setMessages((prev) => {
          const next = prev.filter((m) => m.id !== ev.message_id);
          if (activeRoomKey) updateRoomCache(activeRoomKey, next, hasMoreRef.current);
          return next;
        });
      } else if (ev.type === 'typing:start' && ev.user_id && ev.user_id !== user?.id) {
        setTypingUsers((prev) => ({
          ...prev,
          [ev.user_id!]: ev.user_name || 'Someone',
        }));
      } else if (ev.type === 'typing:stop' && ev.user_id) {
        setTypingUsers((prev) => {
          const next = { ...prev };
          delete next[ev.user_id!];
          return next;
        });
      }
    });
    return unsub;
  }, [activeRoomKey, subscribe, user?.id]);

  // Close popovers on outside click
  useEffect(() => {
    const closePopovers = () => {
      setLogoMenuOpen(false);
      setRoomMenuOpen(false);
      setMeetingMenuOpen(false);
      setOpenActionMsgId(null);
      setOpenThemeMsgId(null);
      setReactionPickerFor(null);
    };
    window.addEventListener('click', closePopovers);
    return () => window.removeEventListener('click', closePopovers);
  }, []);

  const handleLoadOlder = async () => {
    if (!backendTargetId || !hasMore || loadingOlder || messages.length === 0) return;
    const oldest = messages.find((m) => !m._optimistic);
    if (!oldest) return;

    const el = listContainerRef.current;
    const prevScrollHeight = el ? el.scrollHeight : 0;

    setLoadingOlder(true);
    try {
      const endpoint =
        backendTargetMode === 'channel'
          ? `/channels/${backendTargetId}/messages?limit=${PAGE_SIZE}&before_id=${encodeURIComponent(
              oldest.id
            )}`
          : `/dms/${backendTargetId}/messages?limit=${PAGE_SIZE}&before_id=${encodeURIComponent(
              oldest.id
            )}`;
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

  const handleTyping = (value: string) => {
    setDraft(value);
    if (!activeRoomKey || !backendTargetId) return;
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
    payload: {
      content: string;
      reply_to_id: string | null;
      attachment_file_ids: string[];
    },
    rich?: RichMessagePayload
  ) => {
    const endpoint =
      targetMode === 'channel'
        ? `/channels/${targetId}/messages`
        : `/dms/${targetId}/messages`;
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
      const finalMsg: ExtendedMessage = rich ? { ...created, _rich: rich } : created;
      setMessages((prev) => {
        const alreadyConfirmedViaWs = prev.some((m) => m.id === created.id);
        let next: ExtendedMessage[];
        if (alreadyConfirmedViaWs) {
          next = prev
            .filter((m) => m.id !== tempId)
            .map((m) => (m.id === created.id && rich ? { ...m, _rich: rich } : m));
        } else {
          const exists = prev.some((m) => m.id === tempId);
          next = exists
            ? prev.map((m) => (m.id === tempId ? finalMsg : m))
            : [...prev, finalMsg];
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

  const sendRichOrTextMessage = async (
    contentText: string,
    rich?: RichMessagePayload,
    overrideRoom?: { mode: 'channel' | 'dm'; id: string; key: string },
    extraAttachmentIds?: string[]
  ) => {
    if (!user) return;
    const targetMode = overrideRoom ? overrideRoom.mode : backendTargetMode;
    const targetId = overrideRoom ? overrideRoom.id : backendTargetId;
    if (!targetId) {
      pushToast('Select or create a channel to post messages', 'info');
      return;
    }

    const attachmentIds =
      extraAttachmentIds ?? (overrideRoom ? [] : pendingAttachments.map((a) => a.id));
    const payload = {
      content: contentText,
      reply_to_id: overrideRoom ? null : replyTo?.id || null,
      attachment_file_ids: attachmentIds,
    };
    const nowIso = new Date().toISOString();
    const tempId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const optimisticMsg: ExtendedMessage = {
      id: tempId,
      workspace_id: activeWorkspace?.id || '',
      channel_id: targetMode === 'channel' ? targetId : null,
      dm_thread_id: targetMode === 'dm' ? targetId : null,
      sender_id: user.id,
      sender: user,
      content: contentText,
      reply_to_id: payload.reply_to_id,
      reply_preview:
        !overrideRoom && replyTo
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
      attachments: overrideRoom
        ? []
        : pendingAttachments.map((f) => ({
            id: f.id,
            file_id: f.id,
            filename: f.name,
            content_type: f.mime_type,
            size_bytes: f.size_bytes,
          })),
      _optimistic: 'sending',
      _payload: payload,
      _rich: rich,
    };

    if (!overrideRoom) {
      setMessages((prev) => [...prev, optimisticMsg]);
      setDraft('');
      setReplyTo(null);
      setPendingAttachments([]);
      setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 15);
    }

    await dispatchMessagePost(tempId, targetMode, targetId, payload, rich);
  };

  const clearPendingUploads = useCallback(() => {
    setPendingUploads((prev) => {
      prev.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
      return [];
    });
  }, []);

  useEffect(() => {
    pendingUploadsRef.current = pendingUploads;
  }, [pendingUploads]);

  useEffect(() => {
    return () => {
      pendingUploadsRef.current.forEach((item) => {
        if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      });
    };
  }, []);

  const handlePostMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (
      !user ||
      submittingRef.current ||
      (!draft.trim() && pendingAttachments.length === 0 && pendingUploads.length === 0)
    ) {
      return;
    }

    const text =
      draft.trim() ||
      (pendingUploads.length > 0
        ? ''
        : `Shared ${pendingAttachments.length} attachment(s)`);
    if (activeRoomKey) sendEvent({ type: 'typing:stop', room: activeRoomKey });

    submittingRef.current = true;
    setIsSubmitting(true);

    try {
      const uploadFilesToRoom = async (
        targetMode: 'channel' | 'dm',
        targetId: string,
        addToCurrentFeed: boolean
      ) => {
        const form = new FormData();
        form.append('content', text);
        if (addToCurrentFeed && replyTo?.id) {
          form.append('reply_to_id', replyTo.id);
        }
        pendingUploads.forEach((item) => {
          form.append('files', item.file, item.name);
        });
        setUploadProgress(0);
        const endpoint =
          targetMode === 'channel'
            ? `/channels/${targetId}/messages/upload`
            : `/dms/${targetId}/messages/upload`;
        const created = await uploadWithProgress<Message>(endpoint, form, (pct) => {
          setUploadProgress(pct);
        });
        const room = `${targetMode}:${targetId}`;
        if (addToCurrentFeed) {
          setMessages((prev) => {
            if (prev.some((m) => m.id === created.id)) return prev;
            const next = [...prev, created];
            updateRoomCache(room, next, hasMore);
            return next;
          });
          setTimeout(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }), 20);
        }
      };

      // Send privately to selected DM recipients if chosen from the tray (never posts in group)
      if (selectedDmRecipientIds.length > 0 && activeWorkspace) {
        const recipientNames: string[] = [];
        for (const recipientId of selectedDmRecipientIds) {
          if (recipientId === user.id) continue;
          const contact = directoryMembers.find((m) => m.id === recipientId);
          if (!contact) continue;
          recipientNames.push(contact.name);
          try {
            const dmThread = await apiFetch<DMThread>('/dms', {
              method: 'POST',
              body: JSON.stringify({
                workspace_id: activeWorkspace.id,
                recipient_id: recipientId,
              }),
            });
            setDms((prev) =>
              prev.some((d) => d.id === dmThread.id) ? prev : [...prev, dmThread]
            );
            if (pendingUploads.length > 0) {
              await uploadFilesToRoom('dm', dmThread.id, false);
            } else {
              await sendRichOrTextMessage(text, undefined, {
                mode: 'dm',
                id: dmThread.id,
                key: `dm:${dmThread.id}`,
              });
            }
          } catch (err: any) {
            pushToast(err.message || `Failed to DM ${contact.name}`, 'error');
          }
        }
        setDraft('');
        setSelectedDmRecipientIds([]);
        setPendingAttachments([]);
        clearPendingUploads();
        if (recipientNames.length > 0) {
          pushToast(`Sent privately to ${recipientNames.join(', ')}`, 'success');
        }
        return;
      }

      if (pendingUploads.length > 0) {
        if (!backendTargetId) {
          pushToast('Select or create a channel to post attachments', 'info');
          return;
        }
        try {
          await uploadFilesToRoom(backendTargetMode, backendTargetId, true);
          setDraft('');
          setReplyTo(null);
          setPendingAttachments([]);
          clearPendingUploads();
        } catch (err: any) {
          pushToast(err.message || 'Image/file upload failed', 'error');
        }
        return;
      }

      await sendRichOrTextMessage(text);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
      setUploadProgress(null);
    }
  };

  const handleRetrySend = (m: ExtendedMessage) => {
    if (!backendTargetId || !m._payload) return;
    setMessages((prev) =>
      prev.map((item) =>
        item.id === m.id ? { ...item, _optimistic: 'sending' } : item
      )
    );
    void dispatchMessagePost(
      m.id,
      backendTargetMode,
      backendTargetId,
      m._payload,
      m._rich
    );
  };

  const stageSelectedFiles = (fileList: FileList | null, imagesOnly: boolean) => {
    if (!fileList || fileList.length === 0) return;
    const allowedImageExts = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp']);
    const maxBytes = 25 * 1024 * 1024;
    const added: PendingUploadItem[] = [];

    for (const file of Array.from(fileList)) {
      const dotIdx = file.name.lastIndexOf('.');
      const ext = dotIdx >= 0 ? file.name.slice(dotIdx).toLowerCase() : '';
      const isImage = allowedImageExts.has(ext) || file.type.startsWith('image/');

      if (imagesOnly && !allowedImageExts.has(ext)) {
        pushToast(
          `Unsupported image '${file.name}'. Allowed: JPG, JPEG, PNG, GIF, WebP.`,
          'error'
        );
        continue;
      }
      if (file.size <= 0) {
        pushToast(`File '${file.name}' is empty.`, 'error');
        continue;
      }
      if (file.size > maxBytes) {
        pushToast(`File '${file.name}' exceeds the 25 MB limit.`, 'error');
        continue;
      }

      added.push({
        id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        kind: isImage ? 'image' : 'file',
        previewUrl: isImage ? URL.createObjectURL(file) : undefined,
        name: file.name,
        sizeBytes: file.size,
      });
    }

    if (added.length > 0) {
      setPendingUploads((prev) => [...prev, ...added].slice(0, 10));
    }
  };

  const handleAttachFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    stageSelectedFiles(e.target.files, false);
    e.target.value = '';
  };

  const handleGalleryPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    stageSelectedFiles(e.target.files, true);
    e.target.value = '';
  };

  const openCameraModal = async () => {
    setCameraModalOpen(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      camStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch {
      setCameraModalOpen(false);
      cameraFallbackInputRef.current?.click();
    }
  };

  const closeCameraModal = () => {
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    setCameraModalOpen(false);
  };

  const snapCameraPhoto = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        pushToast('Failed to capture camera image', 'error');
        return;
      }
      const file = new File([blob], `camera-${Date.now()}.png`, { type: 'image/png' });
      const previewUrl = URL.createObjectURL(file);
      setPendingUploads((prev) => [
        ...prev,
        {
          id: `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          kind: 'image',
          previewUrl,
          name: file.name,
          sizeBytes: file.size,
        },
      ]);
      closeCameraModal();
    }, 'image/png');
  };

  // Voice Note Recording
  const startRecordingUI = () => {
    setRecSeconds(0);
    setIsRecording(true);
    if (recTimerRef.current) clearInterval(recTimerRef.current);
    recTimerRef.current = window.setInterval(() => {
      setRecSeconds((s) => s + 1);
    }, 1000);
  };

  const stopRecordingUI = () => {
    if (recTimerRef.current) clearInterval(recTimerRef.current);
    setIsRecording(false);
  };

  const toggleMicrophone = async () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      stopAndSendRecording();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (audioChunksRef.current.length > 0) {
          const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
          const url = URL.createObjectURL(blob);
          void sendRichOrTextMessage('🎤 Voice Note', { kind: 'audio', url });
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      startRecordingUI();
    } catch {
      void sendRichOrTextMessage('🎤 Voice Message');
    }
  };

  const stopAndSendRecording = () => {
    stopRecordingUI();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    stopRecordingUI();
    audioChunksRef.current = [];
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.onstop = null;
      mediaRecorderRef.current.stop();
    }
  };

  // Code snippet & Poll creation
  const handleSubmitCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeBody.trim()) return;
    const errLine = parseInt(codeErrorLine, 10) || null;
    await sendRichOrTextMessage(`Code snippet: ${codeFile.trim() || 'snippet.ts'}`, {
      kind: 'code',
      file: codeFile.trim() || 'snippet.ts',
      code: codeBody,
      errorLine: errLine,
    });
    setCodeFile('');
    setCodeBody('');
    setCodeErrorLine('');
    setCodeModalOpen(false);
  };

  const handleSubmitPoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pollQuestion.trim() || !pollOpt1.trim() || !pollOpt2.trim()) return;
    await sendRichOrTextMessage(`Poll: ${pollQuestion.trim()}`, {
      kind: 'poll',
      question: pollQuestion.trim(),
      options: [
        { label: pollOpt1.trim(), votes: 0 },
        { label: pollOpt2.trim(), votes: 0 },
      ],
    });
    setPollQuestion('');
    setPollOpt1('');
    setPollOpt2('');
    setPollModalOpen(false);
  };

  const handleVotePoll = (msgId: string, optIdx: number) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== msgId || m._rich?.kind !== 'poll') return m;
        const nextOpts = m._rich.options.map((o, idx) =>
          idx === optIdx ? { ...o, votes: o.votes + 1 } : o
        );
        return { ...m, _rich: { ...m._rich, options: nextOpts } };
      })
    );
  };

  // Message Edit, Pin & Delete
  const handleSaveEditMessage = async (msgId: string) => {
    const trimmed = editContent.trim();
    if (!trimmed) return;
    setEditingMsgId(null);

    if (msgId.startsWith('optimistic-')) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId ? { ...m, content: trimmed, is_edited: true } : m
        )
      );
      return;
    }

    try {
      const updated = await apiFetch<Message>(`/messages/${msgId}`, {
        method: 'PATCH',
        body: JSON.stringify({ content: trimmed }),
      });
      setMessages((prev) =>
        prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m))
      );
    } catch (err: any) {
      pushToast(err.message || 'Failed to edit message', 'error');
    }
  };

  const handleDeleteMsg = async (id: string) => {
    setOpenActionMsgId(null);
    if (activeId && pinnedMsgIdByRoom[activeId] === id) {
      setPinnedMsgIdByRoom((prev) => {
        const copy = { ...prev };
        delete copy[activeId];
        return copy;
      });
    }
    if (id.startsWith('optimistic-')) {
      setMessages((prev) => prev.filter((m) => m.id !== id));
      return;
    }
    try {
      await apiFetch(`/messages/${id}`, { method: 'DELETE' });
      setMessages((prev) => prev.filter((m) => m.id !== id));
    } catch (err: any) {
      pushToast(err.message || 'Failed to delete message', 'error');
    }
  };

  const handlePinMessage = (msgId: string) => {
    if (!activeId) return;
    setOpenActionMsgId(null);
    setPinnedMsgIdByRoom((prev) => {
      if (prev[activeId] === msgId) {
        const next = { ...prev };
        delete next[activeId];
        return next;
      }
      return { ...prev, [activeId]: msgId };
    });
  };

  const handleToggleReaction = async (messageId: string, emoji: string) => {
    setReactionPickerFor(null);
    try {
      const updated = await apiFetch<Message>(`/messages/${messageId}/reactions`, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      });
      setMessages((prev) =>
        prev.map((m) => (m.id === updated.id ? { ...m, ...updated } : m))
      );
    } catch (err: any) {
      pushToast(err.message || 'Could not update reaction', 'error');
    }
  };

  // Create Channel or Outpost Team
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

  const handleConfirmCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newGroupName.trim();
    if (!trimmedName || newGroupSelectedIds.length === 0) return;

    let linkedChannelId: string | undefined;
    if (projectId) {
      try {
        const createdCh = await apiFetch<Channel>(`/projects/${projectId}/channels`, {
          method: 'POST',
          body: JSON.stringify({
            name: trimmedName.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
            topic: `Outpost team (${newGroupSelectedIds.length} members)`,
          }),
        });
        setChannels((prev) => [...prev, createdCh]);
        linkedChannelId = createdCh.id;
      } catch {
        // Fallback to first available channel or local team room
      }
    }

    const team: LocalTeamRoom = {
      id: `team-${Date.now()}`,
      name: trimmedName,
      pinned: false,
      memberIds: newGroupSelectedIds,
      channelId: linkedChannelId,
    };
    const nextTeams = [...localTeams, team];
    setLocalTeams(nextTeams);
    persistWorkspaceExtras(nextTeams, pinnedContactIds, pinnedChannelIds, meetings);
    setActiveMode('channel');
    setActiveId(team.id);
    setCreateGroupOpen(false);
    setNewGroupName('');
    setNewGroupSelectedIds([]);
    pushToast(`Created team "${trimmedName}"`, 'success');
  };

  const handleRenameGroup = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = renameGroupValue.trim();
    if (!trimmed || !activeId) return;

    if (activeLocalTeam) {
      const nextTeams = localTeams.map((t) =>
        t.id === activeLocalTeam.id ? { ...t, name: trimmed } : t
      );
      setLocalTeams(nextTeams);
      persistWorkspaceExtras(nextTeams, pinnedContactIds, pinnedChannelIds, meetings);
    }

    if (activeChannel) {
      setChannels((prev) =>
        prev.map((c) => (c.id === activeChannel.id ? { ...c, name: trimmed } : c))
      );
    }

    setRenameGroupOpen(false);
    pushToast(`Renamed to ${trimmed}`, 'success');
  };

  const handleAddMembersToTeam = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLocalTeam || addMemberIds.length === 0) return;
    const nextTeams = localTeams.map((t) =>
      t.id === activeLocalTeam.id
        ? { ...t, memberIds: Array.from(new Set([...t.memberIds, ...addMemberIds])) }
        : t
    );
    setLocalTeams(nextTeams);
    persistWorkspaceExtras(nextTeams, pinnedContactIds, pinnedChannelIds, meetings);
    setAddMemberIds([]);
    setAddMembersOpen(false);
    pushToast('Added members to team', 'success');
  };

  const handleRemoveMemberFromTeam = (memberId: string) => {
    if (!activeLocalTeam) return;
    const nextTeams = localTeams.map((t) =>
      t.id === activeLocalTeam.id
        ? { ...t, memberIds: t.memberIds.filter((id) => id !== memberId) }
        : t
    );
    setLocalTeams(nextTeams);
    persistWorkspaceExtras(nextTeams, pinnedContactIds, pinnedChannelIds, meetings);
  };

  const toggleContactPin = (contactId: string) => {
    const nextPins = {
      ...pinnedContactIds,
      [contactId]: !pinnedContactIds[contactId],
    };
    setPinnedContactIds(nextPins);
    persistWorkspaceExtras(localTeams, nextPins, pinnedChannelIds, meetings);
  };

  const toggleChannelPin = (channelId: string) => {
    const nextChPins = {
      ...pinnedChannelIds,
      [channelId]: !pinnedChannelIds[channelId],
    };
    setPinnedChannelIds(nextChPins);
    persistWorkspaceExtras(localTeams, pinnedContactIds, nextChPins, meetings);
  };

  const toggleTeamPin = (teamId: string) => {
    const nextTeams = localTeams.map((t) =>
      t.id === teamId ? { ...t, pinned: !t.pinned } : t
    );
    setLocalTeams(nextTeams);
    persistWorkspaceExtras(nextTeams, pinnedContactIds, pinnedChannelIds, meetings);
  };

  const startDirectMessage = async (recipientId: string) => {
    if (recipientId === user?.id) return;
    setSelectedDmRecipientIds([]);
    try {
      const thread = await apiFetch<DMThread>('/dms', {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: activeWorkspace?.id ?? null,
          recipient_id: recipientId,
        }),
      });
      setDms((prev) =>
        prev.some((d) => d.id === thread.id) ? prev : [...prev, thread]
      );
      setActiveMode('dm');
      setActiveId(thread.id);
      setContactsModalOpen(false);
    } catch (err: any) {
      pushToast(err.message || 'Could not open direct message', 'error');
    }
  };

  const handleScheduleMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedTitle.trim()) return;
    const label = schedTime
      ? new Date(schedTime).toLocaleString()
      : 'Scheduled';
    const item: ScheduledMeetingItem = {
      id: `mtg-${Date.now()}`,
      title: schedTitle.trim(),
      timeLabel: label,
    };
    const nextMeetings = [...meetings, item];
    setMeetings(nextMeetings);
    persistWorkspaceExtras(localTeams, pinnedContactIds, pinnedChannelIds, nextMeetings);
    setSchedTitle('');
    setSchedTime('');
    setScheduleModalOpen(false);
    if (backendTargetId) {
      await sendRichOrTextMessage(`📅 Scheduled Meeting: ${item.title} (${label})`);
    }
    pushToast(`Scheduled "${item.title}"`, 'success');
  };

  // Filtered lists for Left Drawer
  const filteredChannels = useMemo(() => {
    const q = drawerSearch.trim().toLowerCase();
    return channels.filter((c) => {
      if (q && !c.name.toLowerCase().includes(q)) return false;
      if (pinnedOnlyFilter && !pinnedChannelIds[c.id]) return false;
      return true;
    });
  }, [channels, drawerSearch, pinnedOnlyFilter, pinnedChannelIds]);

  const filteredContacts = useMemo(() => {
    const q = drawerSearch.trim().toLowerCase();
    return directoryMembers.filter((c) => {
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !c.username.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (pinnedOnlyFilter && !pinnedContactIds[c.id]) return false;
      return true;
    });
  }, [directoryMembers, drawerSearch, pinnedOnlyFilter, pinnedContactIds]);

  const filteredTeams = useMemo(() => {
    const q = drawerSearch.trim().toLowerCase();
    return localTeams.filter((t) => {
      if (q && !t.name.toLowerCase().includes(q)) return false;
      if (pinnedOnlyFilter && !t.pinned) return false;
      return true;
    });
  }, [localTeams, drawerSearch, pinnedOnlyFilter]);

  const filteredMeetings = useMemo(() => {
    const q = drawerSearch.trim().toLowerCase();
    return meetings.filter((m) => !q || m.title.toLowerCase().includes(q));
  }, [meetings, drawerSearch]);

  const pinnedContacts = useMemo(
    () =>
      directoryMembers.filter(
        (c) => c.id !== user?.id && Boolean(pinnedContactIds[c.id])
      ),
    [directoryMembers, pinnedContactIds, user?.id]
  );

  const activeRoomTitle = activeLocalTeam
    ? activeLocalTeam.name
    : activeChannel
    ? `#${activeChannel.name}`
    : activeDm
    ? activeDm.other_user.full_name
    : 'Select a room';

  const activeRoomBadge = activeLocalTeam
    ? `${activeLocalTeam.memberIds.length} members`
    : activeChannel
    ? activeChannel.topic || 'Channel'
    : activeDm
    ? `@${activeDm.other_user.username}`
    : '';

  const pinnedMsgId = activeId ? pinnedMsgIdByRoom[activeId] : undefined;
  const pinnedMsg = useMemo(
    () => (pinnedMsgId ? messages.find((m) => m.id === pinnedMsgId) || null : null),
    [pinnedMsgId, messages]
  );

  const typingNames = Object.values(typingUsers);

  const toggleSelection = (
    id: string,
    list: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const scrollToPinnedMessage = () => {
    if (!pinnedMsg) return;
    const el = document.getElementById(`msg-row-${pinnedMsg.id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus({ preventScroll: true });
      setHighlightedMsgId(pinnedMsg.id);
      window.setTimeout(() => setHighlightedMsgId(null), 1400);
    }
  };

  return (
    <div className="h-full flex min-h-0 overflow-hidden bg-[var(--bg-canvas)] text-primary">
      {/* Hidden native inputs for file / gallery / camera fallback */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={handleAttachFile}
      />
      <input
        ref={galleryInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/gif,image/webp,.jpg,.jpeg,.png,.gif,.webp"
        className="hidden"
        onChange={handleGalleryPicked}
      />
      <input
        ref={cameraFallbackInputRef}
        type="file"
        accept="image/jpeg,image/png,image/gif,image/webp,.jpg,.jpeg,.png,.gif,.webp"
        capture="environment"
        className="hidden"
        onChange={handleGalleryPicked}
      />

      {/* LEFT DRAWER: Channels, Contacts, Outpost Teams, Meetings */}
      {drawerOpen && (
        <aside className="w-64 lg:w-72 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col relative">
          <div className="h-14 px-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0 relative">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-semibold tracking-tight text-primary truncate">
                Chat &amp; DMs
              </span>
              <span className="kicker hidden sm:inline">Channels</span>
            </div>

            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              {/* BrandLogo Trigger: Create Team / Filter Pinned */}
              <button
                type="button"
                aria-label="OUTPOST chat actions"
                title="Create team or filter pinned"
                onClick={() => setLogoMenuOpen((v) => !v)}
                className="w-8 h-8 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] flex items-center justify-center transition-colors cursor-pointer"
              >
                <BrandLogo size={16} />
              </button>

              {projectId && (
                <button
                  type="button"
                  onClick={() => setNewChannelOpen(true)}
                  aria-label="Create channel"
                  title="Create channel"
                  className="w-8 h-8 rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:border-[var(--border-strong)] text-secondary hover:text-primary flex items-center justify-center transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Collapse chat sidebar"
                title="Collapse sidebar"
                className="w-8 h-8 rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] text-muted hover:text-primary flex items-center justify-center transition-colors cursor-pointer"
              >
                <PanelLeftClose className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* BrandLogo Popover (Select / Pinned) */}
            {logoMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-3 top-12 w-60 surface-elevated border border-[var(--border-strong)] rounded-xl shadow-2xl p-1.5 z-40 space-y-1 text-xs"
              >
                <button
                  type="button"
                  onClick={() => {
                    setLogoMenuOpen(false);
                    setNewGroupName('');
                    setNewGroupSelectedIds([]);
                    setCreateGroupOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                >
                  <div className="w-7 h-7 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                    <UserPlus className="w-3.5 h-3.5 text-primary" />
                  </div>
                  <div>
                    <div className="font-semibold">Select</div>
                    <div className="text-[11px] text-muted">Create group or Outpost team</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setLogoMenuOpen(false);
                    setPinnedOnlyFilter((p) => !p);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                    pinnedOnlyFilter
                      ? 'bg-[var(--bg-active)] text-primary'
                      : 'text-primary hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <div className="w-7 h-7 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                    <Pin className="w-3.5 h-3.5 text-primary" />
                  </div>
                  <div>
                    <div className="font-semibold">Pinned</div>
                    <div className="text-[11px] text-muted">
                      {pinnedOnlyFilter
                        ? 'Showing pinned items only'
                        : 'Filter to pinned chats & teams'}
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>

          <div className="p-2.5 border-b border-[var(--border-subtle)] space-y-2 shrink-0">
            {pinnedOnlyFilter && (
              <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-[11px] text-primary font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <Pin className="w-3 h-3" /> Pinned filter active
                </span>
                <button
                  type="button"
                  onClick={() => setPinnedOnlyFilter(false)}
                  className="underline text-secondary hover:text-primary font-semibold cursor-pointer"
                >
                  Show all
                </button>
              </div>
            )}

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={drawerSearch}
                onChange={(e) => setDrawerSearch(e.target.value)}
                placeholder="Search contacts, channels, teams..."
                aria-label="Search sidebar"
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] focus:outline-none text-primary placeholder:text-muted"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-5 scroll-region">
            {/* 1. Project Channels */}
            {channels.length > 0 && (
              <div>
                <div className="px-2 mb-1.5 flex items-center justify-between">
                  <span className="kicker">Channels</span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted tabular-nums">
                    {filteredChannels.length}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {filteredChannels.length === 0 ? (
                    <p className="px-2 py-1 text-[11px] text-muted">No matching channels.</p>
                  ) : (
                    filteredChannels.map((ch) => {
                      const selected =
                        activeMode === 'channel' &&
                        activeId === ch.id &&
                        !activeLocalTeam;
                      const isPinned = Boolean(pinnedChannelIds[ch.id]);
                      return (
                        <div
                          key={ch.id}
                          className={`group flex items-center justify-between rounded-lg border transition-colors ${
                            selected
                              ? 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'
                              : 'border-transparent hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setActiveMode('channel');
                              setActiveId(ch.id);
                              setSelectedDmRecipientIds([]);
                            }}
                            className="flex-1 min-w-0 flex items-center justify-between gap-2 px-2.5 py-2 text-left cursor-pointer"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <Hash className="w-3.5 h-3.5 text-muted shrink-0" />
                              <span
                                className={`text-[13px] truncate ${
                                  selected
                                    ? 'font-medium text-primary'
                                    : 'text-secondary group-hover:text-primary'
                                }`}
                              >
                                {ch.name}
                              </span>
                            </span>
                            {ch.unread_count > 0 && !selected && (
                              <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-text)] tabular-nums">
                                {ch.unread_count}
                              </span>
                            )}
                          </button>

                          <button
                            type="button"
                            aria-label={isPinned ? `Unpin #${ch.name}` : `Pin #${ch.name}`}
                            onClick={() => toggleChannelPin(ch.id)}
                            className={`p-1.5 mr-1 rounded-md cursor-pointer transition-opacity ${
                              isPinned
                                ? 'text-primary opacity-100'
                                : 'text-muted opacity-0 group-hover:opacity-100 hover:text-primary'
                            }`}
                          >
                            <Pin className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}

            {/* 2. Contacts (Direct Messages) */}
            <div>
              <div className="px-2 mb-1.5 flex items-center justify-between">
                <span className="kicker">Contacts</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setContactsModalOpen(true)}
                    title="Find people on OUTPOST"
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-secondary hover:text-primary hover:border-[var(--border-strong)] cursor-pointer"
                  >
                    <UserPlus className="w-3 h-3" />
                    <span>Find</span>
                  </button>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted tabular-nums">
                    {filteredContacts.length}
                  </span>
                </div>
              </div>
              <div className="space-y-0.5">
                {filteredContacts.length === 0 ? (
                  <p className="px-2 py-1 text-[11px] text-muted">No matching contacts.</p>
                ) : (
                  filteredContacts.map((c) => {
                    const existingDm = dms.find((d) => d.other_user.id === c.id);
                    const selected =
                      activeMode === 'dm' && existingDm && activeId === existingDm.id;
                    const st = getUserPresence(c.id, c.presence_status);
                    const isPinned = Boolean(pinnedContactIds[c.id]);

                    return (
                      <div
                        key={c.id}
                        className={`group flex items-center justify-between rounded-lg border transition-colors ${
                          selected
                            ? 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'
                            : 'border-transparent hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (c.id === user?.id) return;
                            setSelectedDmRecipientIds([]);
                            if (existingDm) {
                              setActiveMode('dm');
                              setActiveId(existingDm.id);
                            } else {
                              void startDirectMessage(c.id);
                            }
                          }}
                          className="flex-1 min-w-0 flex items-center justify-between gap-2 px-2 py-1.5 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Link
                              to={`/profile/${encodeURIComponent(c.username)}`}
                              onClick={(e) => e.stopPropagation()}
                              title={`View ${c.name}'s profile`}
                              className="shrink-0 hover:opacity-85 transition-opacity"
                            >
                              <Avatar
                                name={c.name}
                                avatarUrl={c.avatar_url}
                                size="xs"
                                presence={st}
                              />
                            </Link>
                            <div className="min-w-0">
                              <div
                                className={`text-xs truncate ${
                                  selected
                                    ? 'font-semibold text-primary'
                                    : 'text-secondary group-hover:text-primary'
                                }`}
                              >
                                {c.name}
                              </div>
                              <div className="text-[10px] text-muted truncate">
                                {c.id === user?.id ? 'You' : 'Personal DM'}
                              </div>
                            </div>
                          </div>

                          {existingDm && existingDm.unread_count > 0 && !selected && (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-text)] tabular-nums shrink-0">
                              {existingDm.unread_count}
                            </span>
                          )}
                        </button>

                        <button
                          type="button"
                          aria-label={isPinned ? `Unpin ${c.name}` : `Pin ${c.name}`}
                          onClick={() => toggleContactPin(c.id)}
                          className={`p-1.5 mr-1 rounded-md cursor-pointer transition-opacity ${
                            isPinned
                              ? 'text-primary opacity-100'
                              : 'text-muted opacity-0 group-hover:opacity-100 hover:text-primary'
                          }`}
                        >
                          <Pin className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 3. Outpost Teams */}
            <div>
              <div className="px-2 mb-1.5 flex items-center justify-between">
                <span className="kicker">Outpost Teams</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted tabular-nums">
                  {filteredTeams.length}
                </span>
              </div>
              <div className="space-y-0.5">
                {filteredTeams.length === 0 ? (
                  <p className="px-2 py-1 text-[11px] text-muted">
                    Use the top logo → Select to create a team.
                  </p>
                ) : (
                  filteredTeams.map((t) => {
                    const selected = activeId === t.id;
                    return (
                      <div
                        key={t.id}
                        className={`group flex items-center justify-between rounded-lg border transition-colors ${
                          selected
                            ? 'bg-[var(--bg-elevated)] border-[var(--border-subtle)]'
                            : 'border-transparent hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setActiveMode('channel');
                            setActiveId(t.id);
                            setSelectedDmRecipientIds([]);
                          }}
                          className="flex-1 min-w-0 flex items-center gap-2.5 px-2 py-1.5 text-left cursor-pointer"
                        >
                          <span
                            className={`w-6 h-6 rounded-md text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 border ${
                              selected
                                ? 'bg-[var(--accent)] text-[var(--accent-text)] border-transparent'
                                : 'bg-[var(--bg-elevated)] text-secondary border-[var(--border-subtle)]'
                            }`}
                          >
                            #
                          </span>
                          <div className="min-w-0">
                            <div
                              className={`text-xs truncate ${
                                selected
                                  ? 'font-semibold text-primary'
                                  : 'text-secondary group-hover:text-primary'
                              }`}
                            >
                              {t.name}
                            </div>
                            <div className="text-[10px] text-muted font-mono tabular-nums">
                              {t.memberIds.length} members
                            </div>
                          </div>
                        </button>

                        <button
                          type="button"
                          aria-label={t.pinned ? `Unpin ${t.name}` : `Pin ${t.name}`}
                          onClick={() => toggleTeamPin(t.id)}
                          className={`p-1.5 mr-1 rounded-md cursor-pointer transition-opacity ${
                            t.pinned
                              ? 'text-primary opacity-100'
                              : 'text-muted opacity-0 group-hover:opacity-100 hover:text-primary'
                          }`}
                        >
                          <Pin className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* 4. Scheduled Meetings */}
            <div>
              <div className="px-2 mb-1.5 flex items-center justify-between">
                <span className="kicker">Meetings</span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted tabular-nums">
                  {filteredMeetings.length}
                </span>
              </div>
              <div className="space-y-1">
                {filteredMeetings.length === 0 ? (
                  <p className="px-2 py-1 text-[11px] text-muted">No scheduled meetings.</p>
                ) : (
                  filteredMeetings.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setActiveCallLabel(m.title)}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)] text-left transition-colors cursor-pointer"
                    >
                      <CalendarIcon className="w-3.5 h-3.5 text-secondary shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-primary truncate">
                          {m.title}
                        </div>
                        <div className="text-[10px] text-muted truncate">{m.timeLabel}</div>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* MAIN CHAT & MEETING STAGE */}
      <section className="flex-1 flex flex-col min-w-0 bg-[var(--bg-canvas)]">
        {/* Room Header + Clickable Room Menu + Meeting Hub + Presence Toggle */}
        <header className="h-14 px-4 sm:px-5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-3 shrink-0 relative">
          <div className="flex items-center gap-2 min-w-0 relative" onClick={(e) => e.stopPropagation()}>
            {!drawerOpen && (
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open chat sidebar"
                className="w-8 h-8 rounded-lg border border-[var(--border-subtle)] text-secondary hover:text-primary hover:bg-[var(--bg-hover)] flex items-center justify-center transition-colors cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setRoomMenuOpen((v) => !v)}
              className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] border border-transparent hover:border-[var(--border-subtle)] text-left min-w-0 transition-colors cursor-pointer"
            >
              <span className="font-semibold text-sm text-primary truncate">
                {activeRoomTitle}
              </span>
              {activeRoomBadge && (
                <span className="hidden sm:inline-block px-2 py-0.5 text-[10px] font-mono rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-secondary truncate">
                  {activeRoomBadge}
                </span>
              )}
              <ChevronDown className="w-3.5 h-3.5 text-muted shrink-0" />
            </button>

            {activeDm && (
              <Link
                to={`/profile/${encodeURIComponent(activeDm.other_user.username)}`}
                title={`View ${activeDm.other_user.full_name}'s profile`}
                className="hidden sm:inline-flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-[var(--bg-hover)] text-xs text-secondary hover:text-primary transition-colors"
              >
                <Avatar
                  name={activeDm.other_user.full_name}
                  avatarUrl={activeDm.other_user.avatar_url}
                  size="xs"
                />
                <span className="font-mono text-[11px]">@{activeDm.other_user.username}</span>
              </Link>
            )}

            {/* Room Options Menu */}
            {roomMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute left-0 top-full mt-1.5 w-60 surface-elevated border border-[var(--border-strong)] rounded-xl shadow-2xl p-1.5 z-40 space-y-0.5 text-xs"
              >
                {(activeLocalTeam || activeChannel) && (
                  <button
                    type="button"
                    onClick={() => {
                      setRoomMenuOpen(false);
                      setRenameGroupValue(
                        activeLocalTeam ? activeLocalTeam.name : activeChannel?.name || ''
                      );
                      setRenameGroupOpen(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Change the group name
                  </button>
                )}

                {activeLocalTeam && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setRoomMenuOpen(false);
                        setAddMemberIds([]);
                        setAddMembersOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Add members
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRoomMenuOpen(false);
                        setRemoveMembersOpen(true);
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                    >
                      <UserMinus className="w-3.5 h-3.5" />
                      Remove members
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setRoomMenuOpen(false);
                    setPinMsgModalOpen(true);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                >
                  <Pin className="w-3.5 h-3.5" />
                  Pin a message
                </button>
              </div>
            )}
          </div>

          {/* Right Header Controls: Meeting Camera Button & Presence Sidebar Toggle */}
          <div className="flex items-center gap-2 relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              aria-label="Meeting controls"
              title="Video Meeting & Huddles"
              onClick={() => {
                setMeetingMenuOpen((v) => !v);
                setSelectPeopleOpen(false);
              }}
              className="w-9 h-9 rounded-full bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] shadow-sm flex items-center justify-center transition-colors cursor-pointer"
            >
              <Video className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setShowPresencePanel((v) => !v)}
              aria-label="Toggle team presence sidebar"
              title="Toggle team presence"
              className={`hidden lg:inline-flex items-center justify-center w-9 h-9 rounded-lg border transition-colors cursor-pointer ${
                showPresencePanel
                  ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)] text-primary'
                  : 'border-[var(--border-subtle)] text-secondary hover:text-primary hover:bg-[var(--bg-hover)]'
              }`}
            >
              <Users className="w-4 h-4" />
            </button>

            {meetingMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-2 w-72 surface-elevated border border-[var(--border-strong)] rounded-xl shadow-2xl p-2 z-40 space-y-1 text-xs"
              >
                <button
                  type="button"
                  onClick={() => {
                    setMeetingMenuOpen(false);
                    setActiveCallLabel(`Instant Meeting · ${activeRoomTitle}`);
                  }}
                  className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                >
                  <div className="w-8 h-8 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                    <Video className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <div className="font-semibold">Meet</div>
                    <div className="text-[11px] text-muted">Start instant room call</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectPeopleOpen((v) => !v)}
                  className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                >
                  <div className="w-8 h-8 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <div className="font-semibold">Select Meet People</div>
                    <div className="text-[11px] text-muted">Pick specific contacts</div>
                  </div>
                </button>

                {selectPeopleOpen && (
                  <div className="p-2.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2">
                    <div className="max-h-32 overflow-y-auto space-y-1 scroll-region">
                      {directoryMembers.map((m) => (
                        <label
                          key={m.id}
                          className="flex items-center justify-between px-2 py-1 rounded-md hover:bg-[var(--bg-hover)] cursor-pointer"
                        >
                          <span className="text-xs text-secondary truncate">{m.name}</span>
                          <input
                            type="checkbox"
                            checked={selectedMeetMembers.includes(m.name)}
                            onChange={() =>
                              toggleSelection(
                                m.name,
                                selectedMeetMembers,
                                setSelectedMeetMembers
                              )
                            }
                            className="accent-[var(--accent)]"
                          />
                        </label>
                      ))}
                    </div>
                    <Button
                      size="sm"
                      className="w-full"
                      disabled={selectedMeetMembers.length === 0}
                      onClick={() => {
                        setMeetingMenuOpen(false);
                        setActiveCallLabel(
                          `Meeting (${selectedMeetMembers.join(', ')})`
                        );
                      }}
                    >
                      Start Selected Call
                    </Button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMeetingMenuOpen(false);
                    setScheduleModalOpen(true);
                  }}
                  className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                >
                  <div className="w-8 h-8 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                    <CalendarIcon className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <div className="font-semibold">Schedule</div>
                    <div className="text-[11px] text-muted">Add to Meetings</div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Pinned Message Banner */}
        {pinnedMsg && (
          <div
            role="region"
            aria-label="Pinned message"
            className="px-4 sm:px-5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/80 flex items-center justify-between gap-3 text-xs shrink-0"
          >
            <button
              type="button"
              onClick={scrollToPinnedMessage}
              className="flex items-center gap-2 min-w-0 flex-1 text-left hover:opacity-85 transition-opacity cursor-pointer"
            >
              <Pin className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="font-semibold text-primary shrink-0">Pinned message:</span>
              <span className="text-secondary truncate">{pinnedMsg.content}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (activeId) handlePinMessage(pinnedMsg.id);
              }}
              className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] font-medium text-secondary hover:text-primary shrink-0 cursor-pointer"
            >
              Unpin
            </button>
          </div>
        )}

        {/* Active Call Banner */}
        {activeCallLabel && (
          <div className="px-4 sm:px-5 py-2.5 bg-[var(--bg-elevated)] border-b border-[var(--border-strong)] flex items-center justify-between text-xs shrink-0">
            <div className="flex items-center gap-2.5 font-medium text-primary">
              <span
                className="w-2 h-2 rounded-full bg-[var(--success)] inline-block"
                style={{ boxShadow: '0 0 8px rgba(34, 197, 94, 0.75)' }}
              />
              <span>{activeCallLabel}</span>
            </div>
            <button
              type="button"
              onClick={() => setActiveCallLabel(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-strong)] hover:bg-[var(--bg-hover)] text-primary font-semibold transition-colors cursor-pointer"
            >
              <PhoneOff className="w-3 h-3 text-[var(--danger)]" />
              Leave
            </button>
          </div>
        )}

        {/* Message Feed */}
        <div
          ref={listContainerRef}
          className="flex-1 overflow-y-auto overflow-x-hidden px-4 sm:px-6 py-5 space-y-4 scroll-region"
        >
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
            <div className="py-16 text-center text-xs text-muted">
              No messages here yet. Start the conversation below!
            </div>
          )}

          {messages.map((m) => {
            const isOwn = m.sender_id === user?.id;
            const isSending = m._optimistic === 'sending';
            const isFailed = m._optimistic === 'failed';
            const currentThemeKey = bubbleThemes[m.id] || null;
            const currentTheme = BUBBLE_THEMES.find((t) => t.key === currentThemeKey);
            const isPinned = pinnedMsgId === m.id;
            const isHighlighted = highlightedMsgId === m.id;

            return (
              <div
                key={m.id}
                id={`msg-row-${m.id}`}
                tabIndex={-1}
                className={`group flex flex-col max-w-[84%] sm:max-w-[74%] rounded-xl transition-colors focus:outline-none ${
                  isOwn ? 'ml-auto items-end' : 'mr-auto items-start'
                } ${isSending ? 'opacity-70' : ''} ${
                  isHighlighted ? 'ring-1 ring-[var(--border-strong)] bg-[var(--bg-elevated)]/60 p-2' : ''
                }`}
              >
                {/* Sender + Timestamp Meta */}
                <div
                  className={`flex items-center gap-2 mb-1.5 text-[11px] text-muted ${
                    isOwn ? 'flex-row-reverse' : ''
                  }`}
                >
                  <Link
                    to={`/profile/${encodeURIComponent(m.sender.username)}`}
                    className={`inline-flex items-center gap-2 hover:underline ${
                      isOwn ? 'flex-row-reverse' : ''
                    }`}
                  >
                    {!isOwn && (
                      <Avatar
                        name={m.sender.full_name}
                        avatarUrl={m.sender.avatar_url}
                        size="xs"
                        presence={getUserPresence(m.sender_id, m.sender.presence_status)}
                      />
                    )}
                    <span className="font-medium text-secondary">{m.sender.full_name}</span>
                  </Link>
                  <span className="font-mono text-[10px] tabular-nums">
                    {new Date(m.created_at).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  {isPinned && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-medium text-primary">
                      <Pin className="w-2.5 h-2.5" /> Pinned
                    </span>
                  )}
                  {m.is_edited && <span className="text-[10px] italic">(edited)</span>}
                  {isSending && <span className="text-[10px]">Sending…</span>}
                  {isFailed && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[var(--danger)]">
                      <AlertCircle className="w-3 h-3" />
                      Failed
                      <button
                        type="button"
                        onClick={() => handleRetrySend(m)}
                        className="underline ml-1 inline-flex items-center gap-0.5 cursor-pointer"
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

                {/* Bubble Row + Mood Trigger + Corner Actions */}
                <div
                  className={`relative flex items-center gap-2 max-w-full min-w-0 ${
                    isOwn ? 'flex-row-reverse' : ''
                  }`}
                >
                  <div
                    className={`relative min-w-0 max-w-full rounded-2xl border px-3.5 py-2.5 pr-8 text-[13.5px] leading-relaxed transition-colors ${
                      currentThemeKey && currentTheme
                        ? currentTheme.cls
                        : isOwn
                        ? 'bg-[var(--accent)] text-[var(--accent-text)] border-transparent rounded-br-sm shadow-sm'
                        : 'bg-[var(--bg-surface)] text-primary border-[var(--border-subtle)] rounded-bl-sm'
                    }`}
                  >
                    {m.reply_preview && (
                      <div
                        className={`flex items-center gap-1.5 text-[11px] mb-1.5 pl-2 border-l-2 min-w-0 max-w-full ${
                          isOwn && !currentThemeKey
                            ? 'border-[var(--accent-text)]/40 opacity-80'
                            : 'border-[var(--border-strong)] text-muted'
                        }`}
                      >
                        <CornerUpLeft className="w-3 h-3 shrink-0" />
                        <span className="font-medium truncate">
                          {m.reply_preview.sender_name}: {m.reply_preview.content}
                        </span>
                      </div>
                    )}

                    {editingMsgId === m.id ? (
                      <div className="flex flex-col gap-2 min-w-[220px]">
                        <input
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSaveEditMessage(m.id);
                            }
                            if (e.key === 'Escape') {
                              setEditingMsgId(null);
                            }
                          }}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-strong)] text-primary focus:outline-none"
                          autoFocus
                        />
                        <div className="flex justify-end gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setEditingMsgId(null)}
                          >
                            Cancel
                          </Button>
                          <Button size="sm" onClick={() => void handleSaveEditMessage(m.id)}>
                            Save
                          </Button>
                        </div>
                      </div>
                    ) : m._rich?.kind === 'image' ? (
                      <div className="space-y-1.5">
                        {m._rich.caption && (
                          <div className="text-xs opacity-90">{m._rich.caption}</div>
                        )}
                        <img
                          src={m._rich.src}
                          alt={m._rich.caption || 'Attachment'}
                          className="max-w-[260px] max-h-52 rounded-xl object-cover border border-black/15"
                        />
                      </div>
                    ) : m._rich?.kind === 'file' ? (
                      <a
                        href={m._rich.url}
                        download={m._rich.fileName}
                        className="inline-flex items-center gap-2 text-xs font-medium underline"
                      >
                        <Paperclip className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {m._rich.fileName} ({m._rich.fileSize})
                        </span>
                      </a>
                    ) : m._rich?.kind === 'audio' ? (
                      <div className="space-y-1">
                        <div className="text-xs font-medium">🎤 Voice Note</div>
                        <audio controls src={m._rich.url} className="h-8 max-w-[230px]" />
                      </div>
                    ) : m._rich?.kind === 'code' ? (
                      (() => {
                        const codeCard = m._rich;
                        return (
                          <div className="rounded-xl bg-[#09090b] text-zinc-100 border border-white/10 p-3 font-mono text-xs min-w-[250px] text-left">
                            <div className="flex items-center justify-between text-[10px] text-zinc-400 pb-1.5 mb-1.5 border-b border-white/10">
                              <span>{codeCard.file}</span>
                              <span>
                                {codeCard.errorLine ? `Line ${codeCard.errorLine}` : 'Snippet'}
                              </span>
                            </div>
                            <div className="space-y-0.5">
                              {codeCard.code.split('\n').map((line, idx) => (
                                <div
                                  key={idx}
                                  className={`flex gap-2.5 px-1.5 py-0.5 rounded ${
                                    idx + 1 === codeCard.errorLine
                                      ? 'bg-rose-500/25 text-rose-200'
                                      : ''
                                  }`}
                                >
                                  <span className="text-zinc-500 select-none">{idx + 1}</span>
                                  <span className="whitespace-pre-wrap">{line}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()
                    ) : m._rich?.kind === 'poll' ? (
                      <div className="space-y-2 min-w-[230px] text-left">
                        <div className="text-xs font-semibold">📊 {m._rich.question}</div>
                        <div className="space-y-1.5">
                          {m._rich.options.map((opt, i) => (
                            <button
                              key={i}
                              type="button"
                              onClick={() => handleVotePoll(m.id, i)}
                              className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-xs text-primary transition-colors cursor-pointer"
                            >
                              <span>{opt.label}</span>
                              <span className="font-mono text-[11px] font-semibold text-secondary tabular-nums">
                                {opt.votes}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                        {currentThemeKey && currentTheme && (
                          <span className="mr-1.5 text-base align-middle">
                            {currentTheme.emoji}
                          </span>
                        )}
                        <MentionText text={m.content} />
                      </p>
                    )}

                    {/* Corner Chevron Action Menu Trigger */}
                    {!m._optimistic && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenActionMsgId(openActionMsgId === m.id ? null : m.id);
                          setOpenThemeMsgId(null);
                          setReactionPickerFor(null);
                        }}
                        aria-label="Message options"
                        className={`absolute top-2 right-2 w-5 h-5 rounded-full flex items-center justify-center transition-opacity cursor-pointer ${
                          openActionMsgId === m.id
                            ? 'opacity-100'
                            : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                        } ${
                          isOwn && !currentThemeKey
                            ? 'bg-black/15 hover:bg-black/25 text-[var(--accent-text)]'
                            : 'bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-secondary'
                        }`}
                      >
                        <ChevronDown className="w-3 h-3" />
                      </button>
                    )}

                    {/* Action Popover (Reply, React, Edit, Pin, Delete) */}
                    {openActionMsgId === m.id && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className={`absolute top-8 ${
                          isOwn ? 'right-0' : 'left-0'
                        } w-44 surface-elevated border border-[var(--border-strong)] rounded-xl shadow-2xl p-1.5 z-40 text-xs space-y-0.5 text-primary`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setOpenActionMsgId(null);
                            setReplyTo(m);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                        >
                          <CornerUpLeft className="w-3.5 h-3.5" />
                          Reply
                        </button>
                        {isOwn && canEditOwnMessages && !m._rich && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpenActionMsgId(null);
                              setEditingMsgId(m.id);
                              setEditContent(m.content);
                            }}
                            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit message
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handlePinMessage(m.id)}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                        >
                          <Pin className="w-3.5 h-3.5" />
                          {isPinned ? 'Unpin message' : 'Pin message'}
                        </button>
                        {((isOwn && canEditOwnMessages) || canDeleteAnyMessage) && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteMsg(m.id)}
                            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-[var(--danger)] hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Delete message
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Quick Hover Mood + Reaction Triggers Beside Bubble */}
                  {!m._optimistic && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`flex items-center gap-1 transition-opacity ${
                        openThemeMsgId === m.id || reactionPickerFor === m.id
                          ? 'opacity-100'
                          : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setOpenThemeMsgId(openThemeMsgId === m.id ? null : m.id);
                          setReactionPickerFor(null);
                          setOpenActionMsgId(null);
                        }}
                        aria-label="Bubble mood"
                        title="Bubble mood"
                        className="w-7 h-7 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] flex items-center justify-center text-xs shadow-sm cursor-pointer"
                      >
                        😊
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setReactionPickerFor(reactionPickerFor === m.id ? null : m.id);
                          setOpenThemeMsgId(null);
                          setOpenActionMsgId(null);
                        }}
                        aria-label="Add reaction"
                        title="Add reaction"
                        className="w-7 h-7 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] flex items-center justify-center text-secondary hover:text-primary shadow-sm cursor-pointer"
                      >
                        <SmilePlus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Local Bubble Mood Picker */}
                  {openThemeMsgId === m.id && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`absolute -top-10 ${
                        isOwn ? 'right-0' : 'left-0'
                      } z-40 inline-flex items-center gap-1 p-1 rounded-full surface-elevated border border-[var(--border-strong)] shadow-xl`}
                    >
                      {BUBBLE_THEMES.map((th) => (
                        <button
                          key={th.label}
                          type="button"
                          title={th.label}
                          onClick={() => {
                            setBubbleThemes((prev) => ({
                              ...prev,
                              [m.id]: th.key,
                            }));
                            setOpenThemeMsgId(null);
                          }}
                          className="w-7 h-7 rounded-full hover:bg-[var(--bg-hover)] text-sm flex items-center justify-center cursor-pointer"
                        >
                          {th.emoji}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Quick Reaction Picker */}
                  {reactionPickerFor === m.id && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={`absolute -top-10 ${
                        isOwn ? 'right-0' : 'left-0'
                      } z-40 inline-flex items-center gap-1 p-1 rounded-full surface-elevated border border-[var(--border-strong)] shadow-xl`}
                    >
                      {QUICK_EMOJIS.map((em) => (
                        <button
                          key={em}
                          type="button"
                          onClick={() => void handleToggleReaction(m.id, em)}
                          className="w-7 h-7 rounded-full hover:bg-[var(--bg-hover)] text-sm flex items-center justify-center cursor-pointer"
                        >
                          {em}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Persistent Chat Attachments (Images rendered inline + Downloadable Files) */}
                {m.attachments.length > 0 && !m._rich && (
                  <div className={`mt-2 flex flex-wrap gap-2 ${isOwn ? 'justify-end' : ''}`}>
                    {m.attachments.map((att) => {
                      const isImage = att.content_type?.startsWith('image/');
                      const inlineUrl = getAttachmentDownloadUrl(att, true);
                      const downloadUrl = getAttachmentDownloadUrl(att, false);
                      if (isImage) {
                        return (
                          <a
                            key={att.id}
                            href={inlineUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="group/img block overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] transition-colors"
                          >
                            <img
                              src={inlineUrl}
                              alt={att.filename}
                              loading="lazy"
                              className="max-w-[260px] max-h-56 w-auto h-auto object-cover block"
                            />
                            <div className="px-2.5 py-1 text-[11px] text-secondary flex items-center justify-between gap-2 border-t border-[var(--border-subtle)]">
                              <span className="truncate max-w-[180px]">{att.filename}</span>
                              <span className="font-mono text-[10px] text-muted shrink-0">
                                {Math.ceil(att.size_bytes / 1024)} KB
                              </span>
                            </div>
                          </a>
                        );
                      }
                      return (
                        <a
                          key={att.id}
                          href={downloadUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-primary hover:border-[var(--border-strong)] transition-colors"
                        >
                          <Paperclip className="w-3.5 h-3.5 text-muted" />
                          <span>{att.filename}</span>
                          <span className="text-muted font-mono text-[10px]">
                            ({Math.ceil(att.size_bytes / 1024)} KB)
                          </span>
                        </a>
                      );
                    })}
                  </div>
                )}

                {/* Emoji Reactions */}
                {m.reactions.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {m.reactions.map((r) => {
                      const reacted = user ? r.user_ids.includes(user.id) : false;
                      return (
                        <button
                          key={r.emoji}
                          type="button"
                          onClick={() => void handleToggleReaction(m.id, r.emoji)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs border transition-colors cursor-pointer ${
                            reacted
                              ? 'bg-[var(--bg-active)] border-[var(--border-strong)] text-primary font-medium'
                              : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-secondary hover:text-primary'
                          }`}
                        >
                          <span>{r.emoji}</span>
                          <span className="font-mono text-[10px]">{r.count}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
          <div ref={bottomRef} />
        </div>

        {/* Typing indicator + Personal DM Banner + Voice Recording + Composer + Downward Horizontal Tray */}
        <footer className="px-4 sm:px-5 py-3 space-y-2 shrink-0 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)]">
          {typingNames.length > 0 && (
            <div className="text-[11px] text-muted px-2">
              {typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing…
            </div>
          )}

          {selectedDmRecipientIds.length > 0 && (
            <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-strong)] text-xs text-primary font-medium">
              <span>
                Sending privately to{' '}
                {selectedDmRecipientIds
                  .map((id) => directoryMembers.find((m) => m.id === id)?.name)
                  .filter(Boolean)
                  .join(', ')}{' '}
                (won&apos;t post in group)
              </span>
              <button
                type="button"
                onClick={() => setSelectedDmRecipientIds([])}
                className="underline text-[11px] text-secondary hover:text-primary cursor-pointer"
              >
                Cancel DM
              </button>
            </div>
          )}

          {isRecording && (
            <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-[var(--danger)] font-medium">
              <span className="inline-flex items-center gap-2 font-mono tabular-nums">
                <span className="w-2 h-2 rounded-full bg-[var(--danger)] animate-pulse" />
                Recording voice note… {Math.floor(recSeconds / 60)}:
                {String(recSeconds % 60).padStart(2, '0')}
              </span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={cancelRecording}>
                  Cancel
                </Button>
                <Button size="sm" onClick={stopAndSendRecording}>
                  <Square className="w-3 h-3" />
                  Send Voice
                </Button>
              </div>
            </div>
          )}

          {replyTo && (
            <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs">
              <span className="text-secondary truncate">
                Replying to{' '}
                <strong className="text-primary">{replyTo.sender.full_name}</strong>:{' '}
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

          {pendingUploads.length > 0 && (
            <div className="p-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2">
              <div className="flex flex-wrap gap-2">
                {pendingUploads.map((item) =>
                  item.kind === 'image' && item.previewUrl ? (
                    <div
                      key={item.id}
                      className="relative group rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface)] w-24 h-24 shrink-0"
                    >
                      <img
                        src={item.previewUrl}
                        alt={item.name}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => {
                          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
                          setPendingUploads((prev) => prev.filter((x) => x.id !== item.id));
                        }}
                        aria-label={`Remove ${item.name}`}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white flex items-center justify-center hover:bg-[var(--danger)] transition-colors cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                      <div className="absolute bottom-0 inset-x-0 bg-black/65 px-1.5 py-0.5 text-[10px] text-white truncate">
                        {item.name}
                      </div>
                    </div>
                  ) : (
                    <Badge key={item.id} tone="accent">
                      <Paperclip className="w-3 h-3" />
                      <span className="truncate max-w-[160px]">{item.name}</span>
                      <span className="text-[10px] font-mono opacity-75">
                        ({Math.ceil(item.sizeBytes / 1024)} KB)
                      </span>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() =>
                          setPendingUploads((prev) => prev.filter((x) => x.id !== item.id))
                        }
                        aria-label={`Remove ${item.name}`}
                        className="ml-1 hover:text-[var(--danger)] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </Badge>
                  )
                )}
              </div>
              {uploadProgress !== null && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono text-secondary">
                    <span>Uploading attachment…</span>
                    <span>{uploadProgress}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                    <div
                      className="h-full bg-[var(--accent)] transition-all duration-150"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {pendingAttachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {pendingAttachments.map((att) => (
                <Badge key={att.id} tone="accent">
                  <Paperclip className="w-3 h-3" />
                  {att.name}
                  <button
                    type="button"
                    onClick={() =>
                      setPendingAttachments((prev) =>
                        prev.filter((a) => a.id !== att.id)
                      )
                    }
                    aria-label={`Remove ${att.name}`}
                    className="ml-1 hover:text-[var(--danger)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </Badge>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => void handlePostMessage(e)}
            className="flex items-center gap-2"
          >
            <button
              type="button"
              onClick={() => setTrayOpen((v) => !v)}
              aria-label="Toggle tools and contacts tray"
              title="Tools & Contacts"
              className={`w-10 h-10 rounded-full border flex items-center justify-center transition-all shrink-0 cursor-pointer ${
                trayOpen
                  ? 'bg-[var(--accent)] text-[var(--accent-text)] border-transparent rotate-45'
                  : 'bg-[var(--bg-elevated)] text-secondary border-[var(--border-subtle)] hover:text-primary hover:border-[var(--border-strong)]'
              }`}
            >
              <Plus className="w-4 h-4" />
            </button>

            <input
              type="text"
              disabled={!canSendMessages}
              value={draft}
              onChange={(e) => handleTyping(e.target.value)}
              placeholder={
                !canSendMessages
                  ? 'Read-only access in this channel'
                  : selectedDmRecipientIds.length > 0
                  ? 'Type a private DM message…'
                  : activeLocalTeam
                  ? `Message ${activeLocalTeam.name}…`
                  : activeChannel
                  ? `Message #${activeChannel.name} (use @username to mention)`
                  : activeDm
                  ? `Message @${activeDm.other_user.username}`
                  : 'Type a message…'
              }
              aria-label="Message input"
              className="flex-1 h-10 px-4 rounded-full bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-sm text-primary placeholder:text-muted focus:outline-none disabled:opacity-50 transition-colors"
            />

            <button
              type="button"
              disabled={!canSendMessages}
              onClick={() => void toggleMicrophone()}
              aria-label="Record voice note"
              title="Record Voice Note"
              className={`w-10 h-10 rounded-full border flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                isRecording
                  ? 'bg-[var(--danger)] text-white border-[var(--danger)]'
                  : 'bg-[var(--bg-elevated)] text-secondary border-[var(--border-subtle)] hover:text-primary hover:border-[var(--border-strong)]'
              }`}
            >
              <Mic className="w-4 h-4" />
            </button>

            <Button
              type="submit"
              size="md"
              className="rounded-full px-5"
              loading={isSubmitting}
              disabled={!activeId || !canSendMessages || isSubmitting}
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {isSubmitting
                  ? uploadProgress !== null
                    ? `${uploadProgress}%`
                    : 'Sending…'
                  : selectedDmRecipientIds.length > 0
                  ? `Send DM (${selectedDmRecipientIds.length})`
                  : 'Post'}
              </span>
            </Button>
          </form>

          {/* Horizontal Tray: File, Camera, Gallery, Code, Poll + Pinned Contacts for Personal DM */}
          {trayOpen && (
            <div className="flex items-center gap-2 overflow-x-auto p-2 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] scroll-region">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex flex-col items-center gap-1 min-w-[56px] px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[11px] font-medium text-secondary hover:text-primary shrink-0 transition-colors cursor-pointer"
              >
                <FileText className="w-4 h-4 text-primary" />
                <span>File</span>
              </button>

              <button
                type="button"
                onClick={() => void openCameraModal()}
                className="flex flex-col items-center gap-1 min-w-[56px] px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[11px] font-medium text-secondary hover:text-primary shrink-0 transition-colors cursor-pointer"
              >
                <Camera className="w-4 h-4 text-primary" />
                <span>Camera</span>
              </button>

              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="flex flex-col items-center gap-1 min-w-[56px] px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[11px] font-medium text-secondary hover:text-primary shrink-0 transition-colors cursor-pointer"
              >
                <ImageIcon className="w-4 h-4 text-primary" />
                <span>Gallery</span>
              </button>

              <button
                type="button"
                onClick={() => setCodeModalOpen(true)}
                className="flex flex-col items-center gap-1 min-w-[56px] px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[11px] font-medium text-secondary hover:text-primary shrink-0 transition-colors cursor-pointer"
              >
                <Code2 className="w-4 h-4 text-primary" />
                <span>Code</span>
              </button>

              <button
                type="button"
                onClick={() => setPollModalOpen(true)}
                className="flex flex-col items-center gap-1 min-w-[56px] px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[11px] font-medium text-secondary hover:text-primary shrink-0 transition-colors cursor-pointer"
              >
                <BarChart2 className="w-4 h-4 text-primary" />
                <span>Poll</span>
              </button>

              <div className="h-8 w-px bg-[var(--border-subtle)] shrink-0" />

              {pinnedContacts.map((c) => {
                const picked = selectedDmRecipientIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() =>
                      toggleSelection(
                        c.id,
                        selectedDmRecipientIds,
                        setSelectedDmRecipientIds
                      )
                    }
                    className={`relative flex flex-col items-center gap-1 min-w-[58px] px-2.5 py-1.5 rounded-lg border text-[11px] shrink-0 transition-colors cursor-pointer ${
                      picked
                        ? 'bg-[var(--bg-active)] border-[var(--border-strong)] text-primary font-semibold'
                        : 'border-transparent text-secondary hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <Avatar name={c.name} avatarUrl={c.avatar_url} size="xs" />
                    {picked && (
                      <span className="absolute top-1 right-2 w-3.5 h-3.5 rounded-full bg-[var(--accent)] text-[var(--accent-text)] flex items-center justify-center">
                        <Check className="w-2.5 h-2.5" />
                      </span>
                    )}
                    <span className="max-w-[64px] truncate">{c.name.split(' ')[0]}</span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setContactsModalOpen(true)}
                className="px-3 py-2 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[11px] font-mono text-primary shrink-0 transition-colors cursor-pointer"
              >
                +
                {Math.max(
                  0,
                  directoryMembers.filter((m) => m.id !== user?.id).length -
                    pinnedContacts.length
                )}{' '}
                All
              </button>
            </div>
          )}
        </footer>
      </section>

      {/* RIGHT PRESENCE PANEL */}
      {showPresencePanel && (
        <aside className="hidden lg:flex w-60 shrink-0 border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] flex-col">
          <div className="h-14 px-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between shrink-0">
            <span className="kicker">Team Presence</span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted tabular-nums">
              {directoryMembers.length}
            </span>
          </div>
          <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5 scroll-region">
            {directoryMembers.map((m) => {
              const st = getUserPresence(m.id, m.presence_status);
              const statusLabel =
                st === 'dnd'
                  ? 'Do Not Disturb'
                  : st.charAt(0).toUpperCase() + st.slice(1);
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg hover:bg-[var(--bg-hover)] transition-colors"
                >
                  <Link
                    to={`/profile/${encodeURIComponent(m.username)}`}
                    className="flex items-center gap-2.5 min-w-0 flex-1 group"
                  >
                    <Avatar name={m.name} avatarUrl={m.avatar_url} size="xs" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-primary group-hover:underline truncate">
                        {m.name}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] text-muted truncate">
                        <PresenceDot presence={st} size="sm" glow />
                        <span>{statusLabel}</span>
                      </div>
                    </div>
                  </Link>
                  {m.id !== user?.id && (
                    <button
                      type="button"
                      onClick={() => void startDirectMessage(m.id)}
                      title={`Message ${m.name}`}
                      aria-label={`Direct message ${m.name}`}
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-muted hover:text-primary transition-colors cursor-pointer"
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

      {/* ==================== MODALS ==================== */}
      <Modal
        open={newChannelOpen}
        onClose={() => setNewChannelOpen(false)}
        title="Create Channel"
      >
        <form onSubmit={(e) => void handleCreateChannel(e)} className="space-y-4">
          <Input
            label="Channel Name"
            placeholder="e.g., release-ops"
            value={chName}
            onChange={(e) =>
              setChName(e.target.value.toLowerCase().replace(/\s+/g, '-'))
            }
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

      <Modal
        open={createGroupOpen}
        onClose={() => setCreateGroupOpen(false)}
        title="Create Group / Outpost Team"
      >
        <form onSubmit={(e) => void handleConfirmCreateGroup(e)} className="space-y-4">
          <div className="space-y-1.5 max-h-48 overflow-y-auto scroll-region">
            {directoryMembers.map((c) => (
              <label
                key={c.id}
                className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Avatar name={c.name} avatarUrl={c.avatar_url} size="xs" />
                  <span className="text-primary">{c.name}</span>
                </span>
                <input
                  type="checkbox"
                  checked={newGroupSelectedIds.includes(c.id)}
                  onChange={() =>
                    toggleSelection(
                      c.id,
                      newGroupSelectedIds,
                      setNewGroupSelectedIds
                    )
                  }
                  className="accent-[var(--accent)]"
                />
              </label>
            ))}
          </div>
          <Input
            label="Group / Team Name"
            placeholder="e.g., Core Engineering"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateGroupOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={newGroupSelectedIds.length === 0}>
              Create Group
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={renameGroupOpen}
        onClose={() => setRenameGroupOpen(false)}
        title="Change Group Name"
      >
        <form onSubmit={handleRenameGroup} className="space-y-4">
          <Input
            label="New Name"
            value={renameGroupValue}
            onChange={(e) => setRenameGroupValue(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRenameGroupOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Name</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={addMembersOpen}
        onClose={() => setAddMembersOpen(false)}
        title="Add Members"
      >
        <form onSubmit={handleAddMembersToTeam} className="space-y-4">
          <div className="space-y-1.5 max-h-48 overflow-y-auto scroll-region">
            {directoryMembers
              .filter((m) => !activeLocalTeam?.memberIds.includes(m.id))
              .map((m) => (
                <label
                  key={m.id}
                  className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs cursor-pointer"
                >
                  <span className="text-primary">{m.name}</span>
                  <input
                    type="checkbox"
                    checked={addMemberIds.includes(m.id)}
                    onChange={() =>
                      toggleSelection(m.id, addMemberIds, setAddMemberIds)
                    }
                    className="accent-[var(--accent)]"
                  />
                </label>
              ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAddMembersOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Add Selected</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={removeMembersOpen}
        onClose={() => setRemoveMembersOpen(false)}
        title="Remove Members"
      >
        <div className="space-y-2 max-h-56 overflow-y-auto scroll-region">
          {(activeLocalTeam?.memberIds || []).map((id) => {
            const person = directoryMembers.find((m) => m.id === id);
            return (
              <div
                key={id}
                className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs"
              >
                <span className="text-primary">{person?.name || id}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => handleRemoveMemberFromTeam(id)}
                >
                  Remove
                </Button>
              </div>
            );
          })}
        </div>
      </Modal>

      <Modal
        open={pinMsgModalOpen}
        onClose={() => setPinMsgModalOpen(false)}
        title="Pin a Message"
      >
        <div className="space-y-2 max-h-56 overflow-y-auto scroll-region">
          {messages.length === 0 ? (
            <p className="text-xs text-muted">No messages in this room yet.</p>
          ) : (
            messages.map((m) => {
              const isCurr = pinnedMsgId === m.id;
              return (
                <div
                  key={m.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs"
                >
                  <span className="text-primary truncate">{m.content}</span>
                  <Button
                    size="sm"
                    variant={isCurr ? 'primary' : 'secondary'}
                    onClick={() => {
                      handlePinMessage(m.id);
                      setPinMsgModalOpen(false);
                    }}
                  >
                    {isCurr ? 'Pinned' : 'Pin'}
                  </Button>
                </div>
              );
            })
          )}
        </div>
      </Modal>

      <Modal
        open={contactsModalOpen}
        onClose={() => setContactsModalOpen(false)}
        title="Find People & Contacts"
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Input
              label="Message Anyone on OUTPOST"
              type="text"
              placeholder="Search @username, full name, or exact email..."
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={globalUserQuery}
              onChange={(e) => setGlobalUserQuery(e.target.value)}
            />
            {searchingGlobalUsers && (
              <p className="text-[11px] text-muted px-1">Searching users...</p>
            )}
            {!searchingGlobalUsers && globalUserQuery.trim() && globalUserResults.length === 0 && (
              <p className="text-[11px] text-muted px-1">
                No registered user matched &ldquo;{globalUserQuery.trim()}&rdquo;.
              </p>
            )}
            {globalUserResults.length > 0 && (
              <div className="space-y-1.5 max-h-44 overflow-y-auto scroll-region border border-[var(--border-subtle)] rounded-xl p-1.5">
                {globalUserResults.map((u) => {
                  const st = getUserPresence(u.id, u.presence_status);
                  return (
                    <div
                      key={u.id}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-xs"
                    >
                      <Link
                        to={`/profile/${encodeURIComponent(u.username)}`}
                        onClick={() => setContactsModalOpen(false)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 group"
                      >
                        <Avatar
                          name={u.full_name}
                          avatarUrl={u.avatar_url}
                          size="xs"
                          presence={st}
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-primary group-hover:underline truncate">
                            {u.full_name}
                          </div>
                          <div className="text-[11px] text-muted truncate">
                            @{u.username}
                            {u.role_title ? ` · ${u.role_title}` : ''}
                            {` · ${st}`}
                          </div>
                        </div>
                      </Link>
                      <Button size="sm" onClick={() => void startDirectMessage(u.id)}>
                        Message
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border-t border-[var(--border-subtle)] pt-3 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Contacts &amp; Pin Settings
            </div>
            <div className="space-y-2 max-h-48 overflow-y-auto scroll-region">
              {directoryMembers
                .filter((c) => c.id !== user?.id)
                .map((c) => {
                  const isPinned = Boolean(pinnedContactIds[c.id]);
                  const isPickedDm = selectedDmRecipientIds.includes(c.id);
                  return (
                    <div
                      key={c.id}
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs"
                    >
                      <label className="flex items-center gap-2.5 cursor-pointer flex-1 min-w-0">
                        <input
                          type="checkbox"
                          checked={isPickedDm}
                          onChange={() =>
                            toggleSelection(
                              c.id,
                              selectedDmRecipientIds,
                              setSelectedDmRecipientIds
                            )
                          }
                          className="accent-[var(--accent)]"
                        />
                        <span className="text-primary truncate">{c.name}</span>
                        <span className="text-[11px] text-muted truncate">@{c.username}</span>
                      </label>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void startDirectMessage(c.id)}
                        >
                          DM
                        </Button>
                        <Button
                          size="sm"
                          variant={isPinned ? 'primary' : 'secondary'}
                          onClick={() => toggleContactPin(c.id)}
                        >
                          {isPinned ? 'Pinned' : 'Pin'}
                        </Button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={cameraModalOpen}
        onClose={closeCameraModal}
        title="Take Photo"
      >
        <div className="space-y-3">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            className="w-full max-h-56 rounded-xl bg-[var(--bg-canvas)] object-cover border border-[var(--border-subtle)]"
          />
          <canvas ref={canvasRef} className="hidden" />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={closeCameraModal}>
              Cancel
            </Button>
            <Button onClick={() => void snapCameraPhoto()}>Capture &amp; Post</Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={codeModalOpen}
        onClose={() => setCodeModalOpen(false)}
        title="Share Code Snippet"
      >
        <form onSubmit={(e) => void handleSubmitCode(e)} className="space-y-3">
          <Input
            label="File Path"
            placeholder="src/app.tsx"
            value={codeFile}
            onChange={(e) => setCodeFile(e.target.value)}
          />
          <Textarea
            label="Code"
            rows={4}
            placeholder="Paste code lines..."
            value={codeBody}
            onChange={(e) => setCodeBody(e.target.value)}
            required
          />
          <Input
            label="Highlight Error Line # (optional)"
            type="number"
            min="1"
            value={codeErrorLine}
            onChange={(e) => setCodeErrorLine(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCodeModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Post Code</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={pollModalOpen}
        onClose={() => setPollModalOpen(false)}
        title="Create Quick Poll"
      >
        <form onSubmit={(e) => void handleSubmitPoll(e)} className="space-y-3">
          <Input
            label="Question"
            placeholder="Which stack for the demo?"
            value={pollQuestion}
            onChange={(e) => setPollQuestion(e.target.value)}
            required
          />
          <Input
            label="Option 1"
            value={pollOpt1}
            onChange={(e) => setPollOpt1(e.target.value)}
            required
          />
          <Input
            label="Option 2"
            value={pollOpt2}
            onChange={(e) => setPollOpt2(e.target.value)}
            required
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPollModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Post Poll</Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={scheduleModalOpen}
        onClose={() => setScheduleModalOpen(false)}
        title="Schedule Meeting"
      >
        <form onSubmit={(e) => void handleScheduleMeeting(e)} className="space-y-3">
          <Input
            label="Meeting Title"
            placeholder="Sprint Sync"
            value={schedTitle}
            onChange={(e) => setSchedTitle(e.target.value)}
            required
          />
          <Input
            label="Date & Time"
            type="datetime-local"
            value={schedTime}
            onChange={(e) => setSchedTime(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setScheduleModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save Meeting</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
