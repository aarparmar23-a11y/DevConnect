import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Edit3,
  Eye,
  Filter,
  GripVertical,
  Inbox,
  LayoutGrid,
  MessageSquare,
  Pin,
  Plus,
  Search,
  Settings,
  Table as TableIcon,
  Tag,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch, getCachedApiData } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useWS } from '../contexts/WebSocketContext';
import { resolveProjectPermissions } from '../utils/permissions';
import { LabelManagerPanel } from '../components/LabelManagerPanel';
import { MentionField, resolveMentionedMemberIds } from '../components/MentionField';
import { MentionText } from '../components/ui/MentionText';
import {
  Project,
  ProjectMember,
  TaskComment,
  TaskItem,
  TaskLabel,
  TaskPriority,
  TaskStatus,
} from '../types';
import {
  Avatar,
  Badge,
  Button,
  Input,
  Modal,
  SkeletonList,
  Textarea,
} from '../components/ui/Primitives';

type AppMode = 'calendar' | 'noticeboard';
type CalendarView = 'month' | 'week';
type NoticeboardView = 'cards' | 'kanban' | 'table';
type DragMode =
  | { type: 'move'; taskId: string }
  | { type: 'resize-start'; taskId: string }
  | { type: 'resize-end'; taskId: string }
  | null;

interface CalendarQuickSettings {
  showLabels: boolean;
  showAssignees: boolean;
  showPriorities: boolean;
  showStatus: boolean;
  showDateRange: boolean;
  highlightWeekends: boolean;
  compactCards: boolean;
}

interface NoticeboardQuickSettings {
  showLabels: boolean;
  showAuthor: boolean;
  showMentions: boolean;
  showDates: boolean;
  pinnedFirst: boolean;
  compactCards: boolean;
}

interface ExtendedTaskMeta {
  start_date?: string | null;
  is_pinned?: boolean;
  mentions?: string[];
  reminder_at?: string | null;
}

type SyncedItem = TaskItem & ExtendedTaskMeta;

const DEFAULT_CAL_SETTINGS: CalendarQuickSettings = {
  showLabels: true,
  showAssignees: true,
  showPriorities: true,
  showStatus: false,
  showDateRange: true,
  highlightWeekends: true,
  compactCards: false,
};

const DEFAULT_NOTICE_SETTINGS: NoticeboardQuickSettings = {
  showLabels: true,
  showAuthor: true,
  showMentions: true,
  showDates: true,
  pinnedFirst: true,
  compactCards: false,
};

const DEFAULT_NOTICE_LABELS = ['To Do', 'Done', 'Deadline', 'General', 'Announcement'];

const STATUS_OPTIONS: { id: TaskStatus; label: string; dot: string }[] = [
  { id: 'backlog', label: 'Backlog', dot: 'bg-slate-400' },
  { id: 'todo', label: 'To Do', dot: 'bg-sky-400' },
  { id: 'in_progress', label: 'In Progress', dot: 'bg-amber-400' },
  { id: 'review', label: 'Review', dot: 'bg-violet-400' },
  { id: 'done', label: 'Done', dot: 'bg-emerald-400' },
];

const PRIORITY_TONE: Record<TaskPriority, 'neutral' | 'accent' | 'warning' | 'danger'> = {
  low: 'neutral',
  medium: 'accent',
  high: 'warning',
  urgent: 'danger',
};

const PRIORITIES: { id: TaskPriority; label: string }[] = [
  { id: 'urgent', label: 'Urgent' },
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low' },
];

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function toDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function addDaysToKey(key: string, deltaDays: number): string {
  const dt = parseDateKey(key);
  dt.setDate(dt.getDate() + deltaDays);
  return toDateKey(dt);
}

function diffDays(startKey: string, endKey: string): number {
  const a = parseDateKey(startKey).getTime();
  const b = parseDateKey(endKey).getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

function extractIsoDate(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 10);
}

function extractMentions(text?: string): string[] {
  if (!text) return [];
  const matches = text.match(/@[a-zA-Z0-9_.-]+/g) || [];
  return Array.from(new Set(matches));
}

function getMondayStart(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0 = Sun, 1 = Mon ...
  const diff = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diff);
  return d;
}

function buildMonthGrid(anchor: Date): { key: string; date: Date; inMonth: boolean }[] {
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const gridStart = getMondayStart(firstOfMonth);
  const cells: { key: string; date: Date; inMonth: boolean }[] = [];
  for (let i = 0; i < 42; i++) {
    const dt = new Date(gridStart);
    dt.setDate(gridStart.getDate() + i);
    cells.push({
      key: toDateKey(dt),
      date: dt,
      inMonth: dt.getMonth() === anchor.getMonth(),
    });
  }
  return cells;
}

function buildWeekDays(anchor: Date): { key: string; date: Date }[] {
  const monday = getMondayStart(anchor);
  return Array.from({ length: 7 }, (_, idx) => {
    const dt = new Date(monday);
    dt.setDate(monday.getDate() + idx);
    return { key: toDateKey(dt), date: dt };
  });
}

function getItemStartKey(item: SyncedItem): string | null {
  const explicitStart = extractIsoDate(item.start_date);
  const due = extractIsoDate(item.due_date);
  if (explicitStart && due) {
    return diffDays(explicitStart, due) >= 0 ? explicitStart : due;
  }
  return explicitStart || due || null;
}

function getItemEndKey(item: SyncedItem): string | null {
  const start = getItemStartKey(item);
  const due = extractIsoDate(item.due_date);
  if (!start) return null;
  if (due && diffDays(start, due) >= 0) return due;
  return start;
}

function loadStoredMeta(projectId?: string): Record<string, ExtendedTaskMeta> {
  if (!projectId) return {};
  try {
    const raw = localStorage.getItem(`devspace_noticeboard_meta_${projectId}`);
    return raw ? (JSON.parse(raw) as Record<string, ExtendedTaskMeta>) : {};
  } catch {
    return {};
  }
}

export function ScheduleNoticeboardPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const { pushToast } = useToast();
  const { joinRoom, leaveRoom, subscribe, connected, getUserPresence } = useWS();

  const [project, setProject] = useState<Project | null>(() =>
    projectId ? getCachedApiData<Project>(`/projects/${projectId}`) ?? null : null
  );
  const [projMembers, setProjMembers] = useState<ProjectMember[]>(() =>
    projectId ? getCachedApiData<ProjectMember[]>(`/projects/${projectId}/members`) ?? [] : []
  );
  const [items, setItems] = useState<SyncedItem[]>(() =>
    projectId ? getCachedApiData<TaskItem[]>(`/projects/${projectId}/tasks`) ?? [] : []
  );
  const [labels, setLabels] = useState<TaskLabel[]>(() =>
    projectId ? getCachedApiData<TaskLabel[]>(`/projects/${projectId}/labels`) ?? [] : []
  );
  const [loading, setLoading] = useState(
    () => !(projectId && getCachedApiData<TaskItem[]>(`/projects/${projectId}/tasks`))
  );
  const wasConnectedRef = useRef(connected);

  // Persisted metadata map so start/end range, pin state, and mentions survive reloads across calendar & noticeboard
  const [metaMap, setMetaMap] = useState<Record<string, ExtendedTaskMeta>>(() =>
    loadStoredMeta(projectId)
  );

  useEffect(() => {
    setMetaMap(loadStoredMeta(projectId));
  }, [projectId]);

  useEffect(() => {
    if (!projectId) return;
    try {
      localStorage.setItem(`devspace_noticeboard_meta_${projectId}`, JSON.stringify(metaMap));
    } catch {
      // ignore storage quota errors
    }
  }, [projectId, metaMap]);

  // Top switcher & sub-views
  const [mode, setMode] = useState<AppMode>('calendar');
  const [calendarView, setCalendarView] = useState<CalendarView>('month');
  const [noticeboardView, setNoticeboardView] = useState<NoticeboardView>('cards');
  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());

  // Expandable icon search & unified Filters popover
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [filterOpen, setFilterOpen] = useState(false);
  const [priorityFilter, setPriorityFilter] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const filterPopRef = useRef<HTMLDivElement | null>(null);

  // Calendar right layout-pushing Unscheduled sidebar
  const [unscheduledOpen, setUnscheduledOpen] = useState(true);

  // Bottom-right high-contrast Quick Settings button & popover
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [calSettings, setCalSettings] = useState<CalendarQuickSettings>(DEFAULT_CAL_SETTINGS);
  const [noticeSettings, setNoticeSettings] =
    useState<NoticeboardQuickSettings>(DEFAULT_NOTICE_SETTINGS);
  const settingsRef = useRef<HTMLDivElement | null>(null);

  // Independent start-date / end-date / move drag state
  const [dragState, setDragState] = useState<DragMode>(null);
  const [dragOverDateKey, setDragOverDateKey] = useState<string | null>(null);
  const [dragOverUnscheduled, setDragOverUnscheduled] = useState(false);
  const [dragOverNoticeCol, setDragOverNoticeCol] = useState<string | null>(null);
  const [draggedNoticeId, setDraggedNoticeId] = useState<string | null>(null);

  // Card / Notice action menus & modals
  const [openMenuItemId, setOpenMenuItemId] = useState<string | null>(null);
  const [openMenuAnchor, setOpenMenuAnchor] = useState<{
    left: number;
    top?: number;
    bottom?: number;
  } | null>(null);
  const itemMenuPortalRef = useRef<HTMLDivElement | null>(null);
  const [menuSection, setMenuSection] = useState<
    'main' | 'priority' | 'assignee' | 'status' | 'labels'
  >('main');
  const [labelsModalOpen, setLabelsModalOpen] = useState(false);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newStatus, setNewStatus] = useState<TaskStatus>('todo');
  const [newPriority, setNewPriority] = useState<TaskPriority>('medium');
  const [newAssignee, setNewAssignee] = useState('');
  const [newStartDate, setNewStartDate] = useState('');
  const [newEndDate, setNewEndDate] = useState('');
  const [newLabels, setNewLabels] = useState<string[]>([]);
  const [newPinned, setNewPinned] = useState(false);
  const [newMentions, setNewMentions] = useState('');
  const [newMentionedUserIds, setNewMentionedUserIds] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  // View detail & comments modal
  const [viewItem, setViewItem] = useState<SyncedItem | null>(null);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [commentMentionedUserIds, setCommentMentionedUserIds] = useState<string[]>([]);

  // Edit modal
  const [editItem, setEditItem] = useState<SyncedItem | null>(null);
  const [detailTitle, setDetailTitle] = useState('');
  const [detailDesc, setDetailDesc] = useState('');
  const [detailStatus, setDetailStatus] = useState<TaskStatus>('backlog');
  const [detailPriority, setDetailPriority] = useState<TaskPriority>('medium');
  const [detailAssignee, setDetailAssignee] = useState('');
  const [detailStartDate, setDetailStartDate] = useState('');
  const [detailEndDate, setDetailEndDate] = useState('');
  const [detailLabels, setDetailLabels] = useState<string[]>([]);
  const [detailPinned, setDetailPinned] = useState(false);
  const [detailMentions, setDetailMentions] = useState('');
  const [detailMentionedUserIds, setDetailMentionedUserIds] = useState<string[]>([]);
  const [savingEdit, setSavingEdit] = useState(false);

  const { perms, isLegacyBackend } = resolveProjectPermissions(project, activeWorkspace);
  const canCreateTasks = perms.has('create_tasks');
  const canChangeStatus = perms.has('change_task_status');
  const canAssignTasks = perms.has('assign_tasks');
  const canEditAll = perms.has('edit_all_tasks');
  const canEditOwn = perms.has('edit_own_tasks');
  const canDeleteTasks = perms.has('delete_tasks');
  const canManageLabels = perms.has('manage_labels');
  const canComment = perms.has('comment_on_tasks');

  const canEditItem = (t: SyncedItem) =>
    canEditAll || (canEditOwn && (t.reporter_id === user?.id || t.assignee_id === user?.id));

  // Merge backend TaskItem with local range/pin/mention metadata
  const enrichedItems: SyncedItem[] = useMemo(() => {
    return items.map((t) => {
      const m = metaMap[t.id] || {};
      const dueKey = extractIsoDate(t.due_date);
      const startKey = extractIsoDate(m.start_date) || dueKey;
      const inferredMentions =
        m.mentions && m.mentions.length > 0 ? m.mentions : extractMentions(t.description ?? undefined);
      return {
        ...t,
        start_date: startKey,
        due_date: dueKey ? new Date(`${dueKey}T12:00:00Z`).toISOString() : null,
        is_pinned: Boolean(m.is_pinned),
        mentions: inferredMentions,
      };
    });
  }, [items, metaMap]);

  const labelColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const lb of labels) {
      map[lb.name.toLowerCase()] = lb.color;
    }
    return map;
  }, [labels]);

  const loadWorkspace = useCallback(async (quiet = false) => {
    if (!projectId) return;
    if (!quiet && !getCachedApiData<TaskItem[]>(`/projects/${projectId}/tasks`)) {
      setLoading(true);
    }
    try {
      const [proj, mList, tList, lList] = await Promise.all([
        apiFetch<Project>(`/projects/${projectId}`),
        apiFetch<ProjectMember[]>(`/projects/${projectId}/members`),
        apiFetch<TaskItem[]>(`/projects/${projectId}/tasks`),
        apiFetch<TaskLabel[]>(`/projects/${projectId}/labels`),
      ]);
      setProject(proj);
      setProjMembers(mList);
      setItems(tList);
      setLabels(lList);
    } catch (err: any) {
      if (!quiet) pushToast(err.message || 'Failed to load Notice Board', 'error');
    } finally {
      setLoading(false);
    }
  }, [projectId, pushToast]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  // Real-time project synchronization
  useEffect(() => {
    if (!projectId) return;
    const room = `project:${projectId}`;
    joinRoom(room);

    const unsub = subscribe((ev) => {
      if (ev.room && ev.room !== room) return;
      if (ev.type === 'task:created' && ev.task) {
        setItems((prev) =>
          prev.some((t) => t.id === ev.task.id) ? prev : [ev.task, ...prev]
        );
      } else if (ev.type === 'task:updated' && ev.task) {
        setItems((prev) => prev.map((t) => (t.id === ev.task.id ? ev.task : t)));
        setViewItem((prev) => {
          if (!prev || prev.id !== ev.task.id) return prev;
          apiFetch<TaskComment[]>(`/tasks/${ev.task.id}/comments`)
            .then(setComments)
            .catch(() => {});
          return { ...prev, ...ev.task };
        });
        setEditItem((prev) => (prev && prev.id === ev.task.id ? { ...prev, ...ev.task } : prev));
      } else if (ev.type === 'task:deleted' && ev.task_id) {
        setItems((prev) => prev.filter((t) => t.id !== ev.task_id));
        setMetaMap((prev) => {
          const next = { ...prev };
          delete next[ev.task_id!];
          return next;
        });
        setViewItem((prev) => (prev && prev.id === ev.task_id ? null : prev));
        setEditItem((prev) => (prev && prev.id === ev.task_id ? null : prev));
      } else if (ev.type === 'label:created' && ev.label) {
        setLabels((prev) =>
          prev.some((lb) => lb.id === ev.label.id) ? prev : [...prev, ev.label]
        );
      } else if (ev.type === 'label:updated' && ev.label) {
        setLabels((prev) => prev.map((lb) => (lb.id === ev.label.id ? ev.label : lb)));
        if (ev.old_name && ev.old_name !== ev.label.name) {
          setItems((prev) =>
            prev.map((t) => ({
              ...t,
              labels: t.labels.map((n) =>
                n.toLowerCase() === ev.old_name!.toLowerCase() ? ev.label.name : n
              ),
            }))
          );
        }
      } else if (ev.type === 'label:deleted' && ev.label_id) {
        setLabels((prev) => prev.filter((lb) => lb.id !== ev.label_id));
      } else if (
        ev.type === 'role:updated' ||
        ev.type === 'member:added' ||
        ev.type === 'member:updated' ||
        ev.type === 'member:removed'
      ) {
        apiFetch<Project>(`/projects/${projectId}`, { fresh: true }).then(setProject).catch(() => {});
        apiFetch<ProjectMember[]>(`/projects/${projectId}/members`, { fresh: true }).then(setProjMembers).catch(() => {});
      }
    });

    return () => {
      unsub();
      leaveRoom(room);
    };
  }, [projectId, joinRoom, leaveRoom, subscribe]);

  // Fallback refresh only on actual false -> true reconnect
  useEffect(() => {
    if (connected && !wasConnectedRef.current && projectId) {
      apiFetch<TaskItem[]>(`/projects/${projectId}/tasks`, { fresh: true }).then(setItems).catch(() => {});
      apiFetch<TaskLabel[]>(`/projects/${projectId}/labels`, { fresh: true }).then(setLabels).catch(() => {});
    }
    wasConnectedRef.current = connected;
  }, [connected, projectId]);

  // Close menus & popovers on outside click / Escape
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!itemMenuPortalRef.current || !itemMenuPortalRef.current.contains(target)) {
        setOpenMenuItemId(null);
      }
      if (filterPopRef.current && !filterPopRef.current.contains(target)) {
        setFilterOpen(false);
      }
      if (settingsRef.current && !settingsRef.current.contains(target)) {
        setSettingsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuItemId(null);
        setFilterOpen(false);
        setSettingsOpen(false);
      }
    };
    window.addEventListener('click', handleOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  const patchItem = async (
    itemId: string,
    body: Record<string, unknown>,
    successMsg?: string
  ) => {
    try {
      const updated = await apiFetch<TaskItem>(`/tasks/${itemId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      setItems((prev) => prev.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
      if (viewItem?.id === updated.id) {
        setViewItem((prev) => (prev ? { ...prev, ...updated } : null));
      }
      if (successMsg) pushToast(successMsg, 'success');
      return updated;
    } catch (err: any) {
      pushToast(err.message || 'Failed to update item', 'error');
      return null;
    }
  };

  // Update start and/or end dates independently, syncing noticeboard <-> calendar
  const applyDateRangeChange = async (
    item: SyncedItem,
    nextStartKey: string | null,
    nextEndKey: string | null,
    toastLabel?: string
  ) => {
    let resolvedStart = nextStartKey;
    let resolvedEnd = nextEndKey;

    if (resolvedStart && resolvedEnd && diffDays(resolvedStart, resolvedEnd) < 0) {
      resolvedStart = resolvedEnd;
    } else if (!resolvedStart && resolvedEnd) {
      resolvedStart = resolvedEnd;
    } else if (resolvedStart && !resolvedEnd) {
      resolvedEnd = resolvedStart;
    }

    setMetaMap((prev) => ({
      ...prev,
      [item.id]: {
        ...(prev[item.id] || {}),
        start_date: resolvedStart,
      },
    }));

    const dueIso = resolvedEnd ? `${resolvedEnd}T12:00:00.000Z` : null;
    setItems((prev) =>
      prev.map((t) => (t.id === item.id ? { ...t, due_date: dueIso } : t))
    );

    const ok = await patchItem(item.id, { due_date: dueIso }, toastLabel);
    if (!ok) loadWorkspace();
  };

  // Drag-and-drop handlers for Calendar dates & Unscheduled sidebar
  const handleDropOnDate = async (targetDateKey: string) => {
    const active = dragState;
    setDragState(null);
    setDragOverDateKey(null);
    setDragOverUnscheduled(false);
    if (!active) return;

    const targetItem = enrichedItems.find((t) => t.id === active.taskId);
    if (!targetItem) return;
    if (!canEditItem(targetItem) && !canChangeStatus) {
      pushToast('Your role does not permit rescheduling this item', 'error');
      return;
    }

    const curStart = getItemStartKey(targetItem);
    const curEnd = getItemEndKey(targetItem);

    if (active.type === 'move') {
      if (!curStart || !curEnd) {
        await applyDateRangeChange(
          targetItem,
          targetDateKey,
          targetDateKey,
          `Scheduled "${targetItem.title}" on ${targetDateKey}`
        );
      } else {
        const duration = Math.max(0, diffDays(curStart, curEnd));
        const newEndKey = addDaysToKey(targetDateKey, duration);
        await applyDateRangeChange(
          targetItem,
          targetDateKey,
          newEndKey,
          `Moved start to ${targetDateKey}`
        );
      }
    } else if (active.type === 'resize-start') {
      const endKey = curEnd || targetDateKey;
      const newStart = diffDays(targetDateKey, endKey) >= 0 ? targetDateKey : endKey;
      await applyDateRangeChange(
        targetItem,
        newStart,
        endKey,
        `Start date set to ${newStart}`
      );
    } else if (active.type === 'resize-end') {
      const startKey = curStart || targetDateKey;
      const newEnd = diffDays(startKey, targetDateKey) >= 0 ? targetDateKey : startKey;
      await applyDateRangeChange(
        targetItem,
        startKey,
        newEnd,
        `End date set to ${newEnd}`
      );
    }
  };

  const handleDropOnUnscheduled = async () => {
    const active = dragState;
    setDragState(null);
    setDragOverDateKey(null);
    setDragOverUnscheduled(false);
    if (!active) return;

    const targetItem = enrichedItems.find((t) => t.id === active.taskId);
    if (!targetItem) return;
    if (!canEditItem(targetItem) && !canChangeStatus) {
      pushToast('Your role does not permit unscheduling this item', 'error');
      return;
    }

    await applyDateRangeChange(
      targetItem,
      null,
      null,
      `Moved "${targetItem.title}" to Unscheduled`
    );
  };

  // Noticeboard Kanban column drop -> updates label on the notice/task
  const handleDropOnNoticeColumn = async (targetLabelName: string) => {
    const id = draggedNoticeId;
    setDraggedNoticeId(null);
    setDragOverNoticeCol(null);
    if (!id) return;

    const target = enrichedItems.find((t) => t.id === id);
    if (!target) return;

    const nonCategoryLabels = target.labels.filter(
      (lb) =>
        !DEFAULT_NOTICE_LABELS.some((def) => def.toLowerCase() === lb.toLowerCase()) &&
        lb.toLowerCase() !== targetLabelName.toLowerCase()
    );
    const nextLabels =
      targetLabelName === 'Uncategorized'
        ? nonCategoryLabels
        : [...nonCategoryLabels, targetLabelName];

    setItems((prev) =>
      prev.map((t) => (t.id === id ? { ...t, labels: nextLabels } : t))
    );
    await patchItem(id, { labels: nextLabels }, `Moved to ${targetLabelName}`);
  };

  const togglePin = async (item: SyncedItem) => {
    const nextPinned = !Boolean(item.is_pinned);
    setMetaMap((prev) => ({
      ...prev,
      [item.id]: {
        ...(prev[item.id] || {}),
        is_pinned: nextPinned,
      },
    }));
    pushToast(nextPinned ? 'Notice pinned to board' : 'Notice unpinned', 'success');
  };

  const openViewItem = async (t: SyncedItem) => {
    setViewItem(t);
    setCommentText('');
    try {
      const list = await apiFetch<TaskComment[]>(`/tasks/${t.id}/comments`);
      setComments(list);
    } catch {
      setComments([]);
    }
  };

  const openEditItem = (t: SyncedItem) => {
    setEditItem(t);
    setDetailTitle(t.title);
    setDetailDesc(t.description || '');
    setDetailStatus(t.status);
    setDetailPriority(t.priority);
    setDetailAssignee(t.assignee_id || '');
    setDetailStartDate(getItemStartKey(t) || '');
    setDetailEndDate(getItemEndKey(t) || '');
    setDetailLabels(t.labels || []);
    setDetailPinned(Boolean(t.is_pinned));
    setDetailMentions((t.mentions || []).join(', '));
    setDetailMentionedUserIds(t.mentioned_user_ids || []);
  };

  const openCreateWithDate = (dateKey?: string, defaultLabel?: string) => {
    setNewTitle('');
    setNewDesc('');
    setNewStatus('todo');
    setNewPriority('medium');
    setNewAssignee('');
    setNewStartDate(dateKey || '');
    setNewEndDate(dateKey || '');
    setNewLabels(defaultLabel && defaultLabel !== 'Uncategorized' ? [defaultLabel] : []);
    setNewPinned(mode === 'noticeboard');
    setNewMentions('');
    setNewMentionedUserIds([]);
    setCreateOpen(true);
  };

  useEffect(() => {
    const linkedTaskId = searchParams.get('task');
    if (!linkedTaskId || enrichedItems.length === 0) return;
    const match = enrichedItems.find((t) => t.id === linkedTaskId);
    if (match) {
      void openViewItem(match);
      const next = new URLSearchParams(searchParams);
      next.delete('task');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, enrichedItems]);

  const handleCreateItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !newTitle.trim()) return;
    setCreating(true);

    const startKey = newStartDate || null;
    const endKey = newEndDate || newStartDate || null;
    const effectiveEnd =
      startKey && endKey && diffDays(startKey, endKey) >= 0 ? endKey : startKey;

    const parsedMentions = Array.from(
      new Set([
        ...extractMentions(newDesc),
        ...newMentions
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => (s.startsWith('@') ? s : `@${s}`)),
      ])
    );
    const structuredMentionIds = Array.from(
      new Set([
        ...newMentionedUserIds,
        ...resolveMentionedMemberIds(`${newDesc} ${parsedMentions.join(' ')}`, projMembers),
      ])
    );

    try {
      const created = await apiFetch<TaskItem>(`/projects/${projectId}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle.trim(),
          description: newDesc,
          status: newStatus,
          priority: newPriority,
          assignee_id: newAssignee || null,
          due_date: effectiveEnd ? `${effectiveEnd}T12:00:00.000Z` : null,
          labels: newLabels,
          mentioned_user_ids: structuredMentionIds,
        }),
      });

      setMetaMap((prev) => ({
        ...prev,
        [created.id]: {
          start_date: startKey,
          is_pinned: newPinned,
          mentions: parsedMentions,
        },
      }));

      setItems((prev) =>
        prev.some((t) => t.id === created.id) ? prev : [created, ...prev]
      );
      setCreateOpen(false);
      pushToast(
        startKey
          ? 'Created & synced to Calendar schedule'
          : 'Created & added to Unscheduled backlog',
        'success'
      );
    } catch (err: any) {
      pushToast(err.message || 'Failed to create item', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItem) return;
    setSavingEdit(true);

    const startKey = detailStartDate || null;
    const endKey = detailEndDate || detailStartDate || null;
    const effectiveEnd =
      startKey && endKey && diffDays(startKey, endKey) >= 0 ? endKey : startKey;

    const parsedMentions = Array.from(
      new Set([
        ...extractMentions(detailDesc),
        ...detailMentions
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => (s.startsWith('@') ? s : `@${s}`)),
      ])
    );
    const structuredMentionIds = Array.from(
      new Set([
        ...detailMentionedUserIds,
        ...resolveMentionedMemberIds(`${detailDesc} ${parsedMentions.join(' ')}`, projMembers),
      ])
    );

    setMetaMap((prev) => ({
      ...prev,
      [editItem.id]: {
        ...(prev[editItem.id] || {}),
        start_date: startKey,
        is_pinned: detailPinned,
        mentions: parsedMentions,
      },
    }));

    const updated = await patchItem(
      editItem.id,
      {
        title: detailTitle.trim(),
        description: detailDesc,
        status: detailStatus,
        priority: detailPriority,
        assignee_id: detailAssignee || null,
        due_date: effectiveEnd ? `${effectiveEnd}T12:00:00.000Z` : null,
        labels: detailLabels,
        mentioned_user_ids: structuredMentionIds,
      },
      'Saved & synced across views'
    );

    setSavingEdit(false);
    if (updated) setEditItem(null);
  };

  const handleDeleteItem = async (itemId: string) => {
    if (!window.confirm('Delete this item permanently?')) return;
    try {
      await apiFetch(`/tasks/${itemId}`, { method: 'DELETE' });
      setItems((prev) => prev.filter((t) => t.id !== itemId));
      setMetaMap((prev) => {
        const next = { ...prev };
        delete next[itemId];
        return next;
      });
      if (viewItem?.id === itemId) setViewItem(null);
      if (editItem?.id === itemId) setEditItem(null);
      pushToast('Item deleted', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to delete item', 'error');
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewItem || !commentText.trim()) return;
    const structuredMentionIds = Array.from(
      new Set([
        ...commentMentionedUserIds,
        ...resolveMentionedMemberIds(commentText, projMembers),
      ])
    );
    try {
      const c = await apiFetch<TaskComment>(`/tasks/${viewItem.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({
          content: commentText,
          mentioned_user_ids: structuredMentionIds,
        }),
      });
      const nextComments = comments.some((item) => item.id === c.id)
        ? comments
        : [...comments, c];
      setComments(nextComments);
      setItems((prev) =>
        prev.map((t) =>
          t.id === viewItem.id ? { ...t, comment_count: nextComments.length } : t
        )
      );
      setCommentText('');
      setCommentMentionedUserIds([]);
    } catch (err: any) {
      pushToast(err.message || 'Could not post comment', 'error');
    }
  };

  const filteredItems = useMemo(() => {
    return enrichedItems.filter((t) => {
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (assigneeFilter === '__unassigned__' && t.assignee_id) return false;
      if (
        assigneeFilter &&
        assigneeFilter !== '__unassigned__' &&
        t.assignee_id !== assigneeFilter
      ) {
        return false;
      }
      if (
        labelFilter &&
        !t.labels.some((lb) => lb.toLowerCase() === labelFilter.toLowerCase())
      ) {
        return false;
      }
      if (pinnedOnly && !t.is_pinned) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const inTitle = t.title.toLowerCase().includes(q);
        const inDesc = (t.description || '').toLowerCase().includes(q);
        const inMentions = (t.mentions || []).some((m) => m.toLowerCase().includes(q));
        if (!inTitle && !inDesc && !inMentions) return false;
      }
      return true;
    });
  }, [enrichedItems, priorityFilter, assigneeFilter, labelFilter, pinnedOnly, search]);

  const unscheduledItems = useMemo(
    () => filteredItems.filter((t) => !getItemStartKey(t)),
    [filteredItems]
  );

  const scheduledItems = useMemo(
    () => filteredItems.filter((t) => Boolean(getItemStartKey(t))),
    [filteredItems]
  );

  const activeFilterCount = [
    priorityFilter,
    labelFilter,
    assigneeFilter,
    pinnedOnly ? 'pinned' : '',
  ].filter(Boolean).length;

  const hasAnyFilter = Boolean(search.trim() || activeFilterCount > 0);

  const toggleLabelSelection = (
    name: string,
    current: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    const exists = current.some((x) => x.toLowerCase() === name.toLowerCase());
    setter(
      exists
        ? current.filter((x) => x.toLowerCase() !== name.toLowerCase())
        : [...current, name]
    );
  };

  // Noticeboard columns: default categories + any custom labels defined in project labels
  const noticeColumns = useMemo(() => {
    const seen = new Set<string>();
    const cols: { name: string; color: string }[] = [];

    for (const def of DEFAULT_NOTICE_LABELS) {
      const key = def.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        cols.push({ name: def, color: labelColorMap[key] || '#7c3aed' });
      }
    }

    for (const lb of labels) {
      const key = lb.name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        cols.push({ name: lb.name, color: lb.color || '#7c3aed' });
      }
    }

    cols.push({ name: 'Uncategorized', color: '#64748b' });
    return cols;
  }, [labels, labelColorMap]);

  const sortedNotices = useMemo(() => {
    const list = [...filteredItems];
    if (noticeSettings.pinnedFirst) {
      list.sort((a, b) => Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned)));
    }
    return list;
  }, [filteredItems, noticeSettings.pinnedFirst]);

  const todayKey = toDateKey(new Date());
  const monthCells = useMemo(() => buildMonthGrid(anchorDate), [anchorDate]);
  const weekDays = useMemo(() => buildWeekDays(anchorDate), [anchorDate]);

  const periodTitle = useMemo(() => {
    if (calendarView === 'month') {
      return anchorDate.toLocaleDateString(undefined, {
        month: 'long',
        year: 'numeric',
      });
    }
    const start = weekDays[0].date;
    const end = weekDays[6].date;
    return `${start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  }, [anchorDate, calendarView, weekDays]);

  const shiftPeriod = (dir: -1 | 1) => {
    setAnchorDate((prev) => {
      const next = new Date(prev);
      if (calendarView === 'month') {
        next.setMonth(prev.getMonth() + dir);
      } else {
        next.setDate(prev.getDate() + dir * 7);
      }
      return next;
    });
  };

  // Render an item's action menu (shared across Calendar & Noticeboard, portaled outside clipping cells)
  const renderItemMenu = (t: SyncedItem, instanceKey?: string) => {
    const menuIdKey = instanceKey || t.id;
    const menuOpen = openMenuItemId === menuIdKey;
    const editable = canEditItem(t);
    const canLabelTask = canManageLabels || editable;

    const handleTriggerClick = (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (menuOpen) {
        setOpenMenuItemId(null);
        setOpenMenuAnchor(null);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const menuWidth = 176;
      const clampedLeft = Math.min(
        Math.max(8, rect.right - menuWidth),
        window.innerWidth - menuWidth - 8
      );
      const spaceBelow = window.innerHeight - rect.bottom;
      const openUp = spaceBelow < 260 && rect.top > spaceBelow;
      setOpenMenuAnchor(
        openUp
          ? { left: clampedLeft, bottom: Math.max(8, window.innerHeight - rect.top + 4) }
          : { left: clampedLeft, top: Math.min(window.innerHeight - 8, rect.bottom + 4) }
      );
      setOpenMenuItemId(menuIdKey);
      setMenuSection('main');
    };

    return (
      <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          aria-label={`Actions for ${t.title}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={handleTriggerClick}
          className="p-0.5 rounded-[2px] text-muted hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <span className="text-[11px] font-mono leading-none px-0.5">•••</span>
        </button>

        {menuOpen &&
          openMenuAnchor &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              ref={itemMenuPortalRef}
              role="menu"
              onClick={(e) => e.stopPropagation()}
              style={{
                left: `${openMenuAnchor.left}px`,
                top: openMenuAnchor.top !== undefined ? `${openMenuAnchor.top}px` : undefined,
                bottom:
                  openMenuAnchor.bottom !== undefined ? `${openMenuAnchor.bottom}px` : undefined,
              }}
              className="fixed w-44 max-h-72 overflow-y-auto scroll-region surface-elevated border border-[var(--border-strong)] rounded-lg shadow-2xl p-1 z-[80] text-xs"
            >
            {menuSection === 'main' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuItemId(null);
                    openViewItem(t);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  View Details
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuItemId(null);
                    togglePin(t);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Pin className="w-3.5 h-3.5" />
                  {t.is_pinned ? 'Unpin Notice' : 'Pin Notice'}
                </button>
                {editable && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuItemId(null);
                      openEditItem(t);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    Edit Item
                  </button>
                )}
                {editable && (
                  <button
                    type="button"
                    onClick={() => setMenuSection('priority')}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <span>Priority</span>
                    <span className="text-[10px] text-muted">›</span>
                  </button>
                )}
                {canAssignTasks && (
                  <button
                    type="button"
                    onClick={() => setMenuSection('assignee')}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5" />
                      Assignee
                    </span>
                    <span className="text-[10px] text-muted">›</span>
                  </button>
                )}
                {canChangeStatus && (
                  <button
                    type="button"
                    onClick={() => setMenuSection('status')}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <span>Status</span>
                    <span className="text-[10px] text-muted">›</span>
                  </button>
                )}
                {canLabelTask && (
                  <button
                    type="button"
                    onClick={() => setMenuSection('labels')}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5" />
                      Labels
                    </span>
                    <span className="text-[10px] text-muted">›</span>
                  </button>
                )}
                {canDeleteTasks && (
                  <>
                    <div className="border-t border-[var(--border-subtle)] my-1" />
                    <button
                      type="button"
                      onClick={() => {
                        setOpenMenuItemId(null);
                        handleDeleteItem(t.id);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </>
                )}
              </>
            )}

            {menuSection !== 'main' && (
              <button
                type="button"
                onClick={() => setMenuSection('main')}
                className="w-full text-left px-2.5 py-1 text-[11px] font-medium text-muted hover:text-primary border-b border-[var(--border-subtle)] mb-1 cursor-pointer"
              >
                ← Back
              </button>
            )}

            {menuSection === 'priority' &&
              PRIORITIES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setOpenMenuItemId(null);
                    patchItem(t.id, { priority: p.id });
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <span>{p.label}</span>
                  {t.priority === p.id && <Check className="w-3 h-3 text-[var(--accent)]" />}
                </button>
              ))}

            {menuSection === 'status' &&
              STATUS_OPTIONS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setOpenMenuItemId(null);
                    patchItem(t.id, { status: c.id });
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <span>{c.label}</span>
                  {t.status === c.id && <Check className="w-3 h-3 text-[var(--accent)]" />}
                </button>
              ))}

            {menuSection === 'assignee' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenuItemId(null);
                    patchItem(t.id, { assignee_id: null });
                  }}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <span>Unassigned</span>
                  {!t.assignee_id && <Check className="w-3 h-3 text-[var(--accent)]" />}
                </button>
                {projMembers.map((m) => (
                  <button
                    key={m.user_id}
                    type="button"
                    onClick={() => {
                      setOpenMenuItemId(null);
                      patchItem(t.id, { assignee_id: m.user_id });
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                  >
                    <span className="truncate">{m.user.full_name}</span>
                    {t.assignee_id === m.user_id && (
                      <Check className="w-3 h-3 text-[var(--accent)]" />
                    )}
                  </button>
                ))}
              </>
            )}

            {menuSection === 'labels' && (
              <>
                {labels.length === 0 && (
                  <div className="px-2.5 py-2 text-[11px] text-muted">No labels yet.</div>
                )}
                {labels.map((lb) => {
                  const active = t.labels.some(
                    (x) => x.toLowerCase() === lb.name.toLowerCase()
                  );
                  return (
                    <button
                      key={lb.id}
                      type="button"
                      onClick={() => {
                        const nextLabels = active
                          ? t.labels.filter(
                              (x) => x.toLowerCase() !== lb.name.toLowerCase()
                            )
                          : [...t.labels, lb.name];
                        patchItem(t.id, { labels: nextLabels });
                      }}
                      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: lb.color }}
                        />
                        <span className="truncate">{lb.name}</span>
                      </span>
                      {active && <Check className="w-3 h-3 text-[var(--accent)]" />}
                    </button>
                  );
                })}
                {canManageLabels && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuItemId(null);
                      setLabelsModalOpen(true);
                    }}
                    className="w-full text-left px-2.5 py-1.5 text-[11px] text-[var(--accent)] hover:bg-[var(--bg-hover)] rounded-lg border-t border-[var(--border-subtle)] mt-1 cursor-pointer"
                  >
                    + Manage labels
                  </button>
                )}
              </>
            )}
            </div>,
            document.body
          )}
      </div>
    );
  };

  // Render a scheduled item chip inside Month or Week day cells, with separate start-date & end-date drag handles
  const renderScheduledChip = (t: SyncedItem, dayKey: string) => {
    const startKey = getItemStartKey(t);
    const endKey = getItemEndKey(t);
    const isStartDay = startKey === dayKey;
    const isEndDay = endKey === dayKey;
    const isSpanning = Boolean(startKey && endKey && startKey !== endKey);
    const primaryLabelColor =
      t.labels.length > 0
        ? labelColorMap[t.labels[0].toLowerCase()] || '#7c3aed'
        : undefined;

    return (
      <div
        key={`${t.id}-${dayKey}`}
        draggable={canEditItem(t) || canChangeStatus}
        onDragStart={(e) => {
          e.stopPropagation();
          setDragState({ type: 'move', taskId: t.id });
        }}
        onDragEnd={() => {
          setDragState(null);
          setDragOverDateKey(null);
        }}
        className={`group/chip relative rounded-[2px] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] bg-[var(--bg-surface)] ${
          calSettings.compactCards ? 'px-1.5 py-1 text-[10px]' : 'px-2 py-1.5 text-[11px]'
        } transition-colors select-none`}
        style={
          primaryLabelColor && calSettings.showLabels
            ? { borderLeftWidth: '2px', borderLeftColor: primaryLabelColor }
            : undefined
        }
      >
        <div className="flex items-start justify-between gap-1">
          {/* Independent Start-Date Drag Handle */}
          <span
            title="Drag to change start date independently"
            draggable
            onDragStart={(e) => {
              e.stopPropagation();
              setDragState({ type: 'resize-start', taskId: t.id });
            }}
            onClick={(e) => e.stopPropagation()}
            className="mt-0.5 text-[9px] font-mono px-0.5 rounded-[2px] bg-[var(--bg-elevated)] text-muted hover:text-primary border border-[var(--border-subtle)] cursor-ew-resize shrink-0"
          >
            [
          </span>

          <button
            type="button"
            onClick={() => openViewItem(t)}
            className="flex-1 min-w-0 text-left font-medium text-primary hover:text-[var(--accent)] truncate cursor-pointer"
          >
            {t.is_pinned && (
              <Pin className="w-2.5 h-2.5 inline mr-1 text-[var(--accent)]" />
            )}
            {t.title}
          </button>

          {/* Independent End-Date Drag Handle */}
          <span
            title="Drag to change end / deadline date independently"
            draggable
            onDragStart={(e) => {
              e.stopPropagation();
              setDragState({ type: 'resize-end', taskId: t.id });
            }}
            onClick={(e) => e.stopPropagation()}
            className="mt-0.5 text-[9px] font-mono px-0.5 rounded-[2px] bg-[var(--bg-elevated)] text-muted hover:text-primary border border-[var(--border-subtle)] cursor-ew-resize shrink-0"
          >
            ]
          </span>

          {renderItemMenu(t, `${t.id}-${dayKey}`)}
        </div>

        {/* Optional quick properties controlled by Calendar Quick Settings */}
        {(calSettings.showPriorities ||
          calSettings.showStatus ||
          calSettings.showDateRange ||
          calSettings.showAssignees) && (
          <div className="mt-1 flex items-center justify-between gap-1 text-[10px] text-muted">
            <div className="flex items-center gap-1 min-w-0 flex-wrap">
              {calSettings.showPriorities && (
                <Badge tone={PRIORITY_TONE[t.priority]} className="text-[9px] uppercase">
                  {t.priority}
                </Badge>
              )}
              {calSettings.showStatus && (
                <span className="font-mono text-[9px] px-1 py-0.2 rounded-[2px] bg-[var(--bg-elevated)] text-secondary">
                  {t.status.replace('_', ' ')}
                </span>
              )}
              {calSettings.showDateRange && startKey && endKey && (
                <span className="font-mono text-[9px] text-muted tabular-nums">
                  {startKey === endKey
                    ? startKey.slice(5)
                    : `${startKey.slice(5)}→${endKey.slice(5)}`}
                  {isSpanning && (isStartDay ? ' · start' : isEndDay ? ' · end' : '')}
                </span>
              )}
            </div>

            {calSettings.showAssignees && t.assignee && (
              <Link
                to={`/profile/${encodeURIComponent(t.assignee.username)}`}
                onClick={(e) => e.stopPropagation()}
                title={`${t.assignee.full_name} (@${t.assignee.username})`}
                className="shrink-0 hover:opacity-85 transition-opacity"
              >
                <Avatar
                  name={t.assignee.full_name}
                  avatarUrl={t.assignee.avatar_url}
                  size="xs"
                  presence={getUserPresence(t.assignee.id, t.assignee.presence_status)}
                />
              </Link>
            )}
          </div>
        )}

        {calSettings.showLabels && t.labels.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {t.labels.map((lb) => {
              const color = labelColorMap[lb.toLowerCase()] || '#7c3aed';
              return (
                <span
                  key={lb}
                  className="inline-flex items-center gap-1 px-1 py-0.2 text-[9px] font-medium rounded-[2px] border"
                  style={{
                    borderColor: `${color}55`,
                    backgroundColor: `${color}18`,
                    color,
                  }}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  {lb}
                </span>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="relative h-full flex flex-col p-5 md:p-6 gap-4 overflow-hidden">
      {/* Header & Top App-Switcher Bar (Calendar | Noticeboard) */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 shrink-0 pb-3 border-b border-[var(--border-subtle)]">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="kicker">
              {mode === 'calendar' ? 'Schedule & Timeline' : 'Team Notice Board'}
            </span>
            {project?.current_user_role_name && (
              <span
                className="px-1.5 py-0.5 text-[10px] font-mono font-medium rounded-[2px] border bg-[var(--bg-elevated)] text-secondary"
                style={{
                  borderColor: project.current_user_role_color || undefined,
                }}
              >
                {project.current_user_role_name}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-xl font-semibold tracking-tight text-primary">
              Notice Board
            </h1>

            {/* Top Switcher: Calendar | Noticeboard */}
            <div
              role="tablist"
              aria-label="Workspace mode"
              className="inline-flex items-center rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'calendar'}
                onClick={() => setMode('calendar')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-[2px] transition-colors cursor-pointer ${
                  mode === 'calendar'
                    ? 'bg-[var(--bg-surface)] text-primary border border-[var(--border-subtle)]'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <CalendarIcon className="w-3.5 h-3.5" />
                Calendar
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'noticeboard'}
                onClick={() => setMode('noticeboard')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-[2px] transition-colors cursor-pointer ${
                  mode === 'noticeboard'
                    ? 'bg-[var(--bg-surface)] text-primary border border-[var(--border-subtle)]'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <Pin className="w-3.5 h-3.5" />
                Noticeboard
              </button>
            </div>
          </div>

          <p className="text-xs text-secondary mt-0.5">
            {mode === 'calendar'
              ? 'Synced with notices — drag cards to schedule or drag [start] and [end] handles independently.'
              : 'Important team announcements & updates — dated notices sync automatically to Calendar.'}
          </p>
        </div>

        {/* Action Controls: Expandable Search + Mode Views + Unscheduled + Filters + New */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Left-expanding icon search */}
          <div className="flex items-center">
            {searchOpen ? (
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search title, @mention, notes..."
                  aria-label="Search items"
                  className="pl-8 pr-7 py-1.5 w-48 sm:w-56 text-xs rounded-[3px] bg-[var(--bg-surface)] border border-[var(--border-strong)] focus:border-[var(--accent)] focus:outline-none text-primary"
                />
                <button
                  type="button"
                  aria-label="Close search"
                  onClick={() => {
                    setSearch('');
                    setSearchOpen(false);
                  }}
                  className="absolute right-1.5 p-0.5 text-muted hover:text-primary cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="Open search"
                onClick={() => setSearchOpen(true)}
                className="p-1.5 rounded-[3px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-secondary hover:text-primary cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Calendar-only controls: Month | Week + Unscheduled toggle */}
          {mode === 'calendar' && (
            <>
              <div className="inline-flex items-center rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
                <button
                  type="button"
                  onClick={() => setCalendarView('month')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-[2px] cursor-pointer ${
                    calendarView === 'month'
                      ? 'bg-[var(--bg-surface)] text-primary border border-[var(--border-subtle)]'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  Month
                </button>
                <button
                  type="button"
                  onClick={() => setCalendarView('week')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-[2px] cursor-pointer ${
                    calendarView === 'week'
                      ? 'bg-[var(--bg-surface)] text-primary border border-[var(--border-subtle)]'
                      : 'text-secondary hover:text-primary'
                  }`}
                >
                  Week
                </button>
              </div>

              <Button
                variant={unscheduledOpen ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setUnscheduledOpen((prev) => !prev)}
              >
                <Inbox className="w-3.5 h-3.5" />
                Unscheduled
                <span className="font-mono text-[10px] px-1.5 py-0.2 rounded-[2px] bg-[var(--bg-canvas)] text-primary border border-[var(--border-subtle)] tabular-nums">
                  {unscheduledItems.length}
                </span>
              </Button>
            </>
          )}

          {/* Noticeboard-only controls: Cards | Kanban | Table */}
          {mode === 'noticeboard' && (
            <div className="inline-flex items-center rounded-[3px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
              <button
                type="button"
                onClick={() => setNoticeboardView('cards')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-[2px] cursor-pointer ${
                  noticeboardView === 'cards'
                    ? 'bg-[var(--bg-surface)] text-primary border border-[var(--border-subtle)]'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <LayoutGrid className="w-3 h-3" />
                Cards
              </button>
              <button
                type="button"
                onClick={() => setNoticeboardView('kanban')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-[2px] cursor-pointer ${
                  noticeboardView === 'kanban'
                    ? 'bg-[var(--bg-surface)] text-primary border border-[var(--border-subtle)]'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <Columns3 className="w-3 h-3" />
                Kanban
              </button>
              <button
                type="button"
                onClick={() => setNoticeboardView('table')}
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-[2px] cursor-pointer ${
                  noticeboardView === 'table'
                    ? 'bg-[var(--bg-surface)] text-primary border border-[var(--border-subtle)]'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                <TableIcon className="w-3 h-3" />
                Table
              </button>
            </div>
          )}

          {/* Unified Filters Popover */}
          <div className="relative" ref={filterPopRef} onClick={(e) => e.stopPropagation()}>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setFilterOpen((prev) => !prev)}
            >
              <Filter className="w-3.5 h-3.5" />
              Filters
              {activeFilterCount > 0 && (
                <span className="font-mono text-[10px] px-1.5 py-0.2 rounded-[2px] bg-[var(--accent-soft)] text-[var(--accent)] tabular-nums">
                  {activeFilterCount}
                </span>
              )}
            </Button>

            {filterOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-64 surface-elevated border border-[var(--border-strong)] rounded-[4px] shadow-2xl p-3 z-30 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
                  <span className="kicker text-primary">Filters</span>
                  {hasAnyFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearch('');
                        setPriorityFilter('');
                        setLabelFilter('');
                        setAssigneeFilter('');
                        setPinnedOnly(false);
                      }}
                      className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                    >
                      Reset all
                    </button>
                  )}
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-secondary">Priority</label>
                  <select
                    value={priorityFilter}
                    onChange={(e) => setPriorityFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded-[3px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                  >
                    <option value="">All priorities</option>
                    {PRIORITIES.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-secondary">Label</label>
                  <select
                    value={labelFilter}
                    onChange={(e) => setLabelFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded-[3px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                  >
                    <option value="">All labels</option>
                    {noticeColumns.map((col) => (
                      <option key={col.name} value={col.name}>
                        {col.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[11px] font-medium text-secondary">Assignee</label>
                  <select
                    value={assigneeFilter}
                    onChange={(e) => setAssigneeFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs rounded-[3px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                  >
                    <option value="">All assignees</option>
                    <option value="__unassigned__">Unassigned</option>
                    {projMembers.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.user.full_name}
                      </option>
                    ))}
                  </select>
                </div>

                <label className="flex items-center justify-between pt-1 border-t border-[var(--border-subtle)] cursor-pointer">
                  <span className="text-secondary">Pinned notices only</span>
                  <input
                    type="checkbox"
                    checked={pinnedOnly}
                    onChange={(e) => setPinnedOnly(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                </label>
              </div>
            )}
          </div>

          {canCreateTasks && (
            <Button size="sm" onClick={() => openCreateWithDate()}>
              <Plus className="w-3.5 h-3.5" />
              {mode === 'calendar' ? 'New Task' : 'New Notice'}
            </Button>
          )}
        </div>
      </div>

      {isLegacyBackend && (
        <div className="px-3.5 py-2 rounded-[3px] border border-amber-500/35 bg-amber-500/10 text-xs text-amber-200 flex items-center gap-2 shrink-0">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
          <span>
            Live backend API is running an older build — role-level permissions and label edits require redeploying the Render backend service.
          </span>
        </div>
      )}

      {loading ? (
        <SkeletonList rows={5} />
      ) : mode === 'calendar' ? (
        /* ==================== CALENDAR MODE + RIGHT UNSCHEDULED SIDEBAR ==================== */
        <div className="flex-1 min-h-0 flex gap-3 overflow-hidden">
          {/* Main Calendar Pane (pushes left cleanly when Unscheduled sidebar opens) */}
          <div className="flex-1 min-w-0 flex flex-col border border-[var(--border-subtle)] bg-[var(--bg-surface)] rounded-[3px] overflow-hidden">
            {/* Calendar Sub-header */}
            <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => shiftPeriod(-1)}
                  aria-label="Previous period"
                  className="p-1 rounded-[2px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-secondary hover:text-primary cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setAnchorDate(new Date())}
                  className="px-2 py-0.5 text-[11px] font-medium rounded-[2px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-primary cursor-pointer"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => shiftPeriod(1)}
                  aria-label="Next period"
                  className="p-1 rounded-[2px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-secondary hover:text-primary cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <span className="text-xs font-semibold text-primary ml-1">{periodTitle}</span>
              </div>

              <div className="hidden sm:flex items-center gap-3 text-[10px] font-mono text-muted">
                <span>{scheduledItems.length} scheduled</span>
                <span>·</span>
                <span>Drag [start] or [end] to span days</span>
              </div>
            </div>

            {/* Monday - Sunday Header */}
            <div className="grid grid-cols-7 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] divide-x divide-[var(--border-subtle)] shrink-0">
              {WEEKDAY_LABELS.map((day, i) => {
                const isWeekend = i >= 5;
                return (
                  <div
                    key={day}
                    className={`px-2.5 py-1.5 flex items-center justify-between ${
                      calSettings.highlightWeekends && isWeekend
                        ? 'bg-[var(--bg-canvas)]/70'
                        : ''
                    }`}
                  >
                    <span className="kicker text-secondary">{day}</span>
                    {calendarView === 'week' && (
                      <span className="text-[10px] font-mono text-muted tabular-nums">
                        {weekDays[i]?.date.getDate()}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Month or Week Grid */}
            {calendarView === 'month' ? (
              <div className="flex-1 min-h-0 overflow-y-auto scroll-region">
                <div className="grid grid-cols-7 auto-rows-fr min-h-full divide-x divide-y divide-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  {monthCells.map((cell) => {
                    const dayIdx = (cell.date.getDay() + 6) % 7;
                    const isWeekend = dayIdx >= 5;
                    const isToday = cell.key === todayKey;
                    const isOver = dragOverDateKey === cell.key;

                    const dayItems = scheduledItems.filter((t) => {
                      const s = getItemStartKey(t);
                      const e = getItemEndKey(t);
                      if (!s || !e) return false;
                      return diffDays(s, cell.key) >= 0 && diffDays(cell.key, e) >= 0;
                    });

                    return (
                      <div
                        key={cell.key}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverDateKey !== cell.key) setDragOverDateKey(cell.key);
                        }}
                        onDragLeave={() => {
                          if (dragOverDateKey === cell.key) setDragOverDateKey(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleDropOnDate(cell.key);
                        }}
                        className={`min-h-[112px] p-1.5 flex flex-col gap-1 transition-colors ${
                          isOver
                            ? 'bg-[var(--accent-soft)] outline-1 outline-dashed outline-[var(--accent)]'
                            : calSettings.highlightWeekends && isWeekend
                              ? 'bg-[var(--bg-elevated)]/45'
                              : 'bg-[var(--bg-canvas)]'
                        } ${!cell.inMonth ? 'opacity-55' : ''}`}
                      >
                        <div className="flex items-center justify-between px-0.5">
                          <span
                            className={`text-[10px] font-mono tabular-nums px-1 py-0.2 rounded-[2px] ${
                              isToday
                                ? 'bg-[var(--accent)] text-white font-semibold'
                                : 'text-muted'
                            }`}
                          >
                            {cell.date.getDate()}
                          </span>
                          {canCreateTasks && (
                            <button
                              type="button"
                              aria-label={`Add item on ${cell.key}`}
                              onClick={() => openCreateWithDate(cell.key)}
                              className="opacity-0 hover:opacity-100 focus:opacity-100 p-0.5 rounded-[2px] text-muted hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          )}
                        </div>

                        <div className="space-y-1 flex-1 overflow-y-auto scroll-region">
                          {dayItems.map((t) => renderScheduledChip(t, cell.key))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* Week View (Monday - Sunday) */
              <div className="flex-1 min-h-0 overflow-x-auto">
                <div className="grid grid-cols-7 min-w-[780px] h-full divide-x divide-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                  {weekDays.map((wDay, idx) => {
                    const isWeekend = idx >= 5;
                    const isToday = wDay.key === todayKey;
                    const isOver = dragOverDateKey === wDay.key;

                    const dayItems = scheduledItems.filter((t) => {
                      const s = getItemStartKey(t);
                      const e = getItemEndKey(t);
                      if (!s || !e) return false;
                      return diffDays(s, wDay.key) >= 0 && diffDays(wDay.key, e) >= 0;
                    });

                    return (
                      <div
                        key={wDay.key}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (dragOverDateKey !== wDay.key) setDragOverDateKey(wDay.key);
                        }}
                        onDragLeave={() => {
                          if (dragOverDateKey === wDay.key) setDragOverDateKey(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          handleDropOnDate(wDay.key);
                        }}
                        className={`flex flex-col h-full p-2 gap-1.5 overflow-y-auto scroll-region transition-colors ${
                          isOver
                            ? 'bg-[var(--accent-soft)]'
                            : calSettings.highlightWeekends && isWeekend
                              ? 'bg-[var(--bg-elevated)]/45'
                              : 'bg-[var(--bg-canvas)]'
                        }`}
                      >
                        <div className="flex items-center justify-between pb-1 border-b border-[var(--border-subtle)]">
                          <span
                            className={`text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-[2px] ${
                              isToday
                                ? 'bg-[var(--accent)] text-white font-semibold'
                                : 'text-secondary'
                            }`}
                          >
                            {wDay.date.toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                            })}
                          </span>
                          <span className="text-[10px] font-mono text-muted tabular-nums">
                            {dayItems.length}
                          </span>
                        </div>

                        <div className="space-y-1.5 flex-1">
                          {dayItems.map((t) => renderScheduledChip(t, wDay.key))}
                        </div>

                        {canCreateTasks && (
                          <button
                            type="button"
                            onClick={() => openCreateWithDate(wDay.key)}
                            className="w-full py-1 text-[11px] text-muted hover:text-primary hover:bg-[var(--bg-hover)] border border-dashed border-[var(--border-subtle)] rounded-[2px] cursor-pointer"
                          >
                            + Add to day
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Docked Layout-Pushing Right Sidebar: Unscheduled Tasks & Undated Notices */}
          {unscheduledOpen && (
            <aside
              onDragOver={(e) => {
                e.preventDefault();
                if (!dragOverUnscheduled) setDragOverUnscheduled(true);
              }}
              onDragLeave={() => setDragOverUnscheduled(false)}
              onDrop={(e) => {
                e.preventDefault();
                handleDropOnUnscheduled();
              }}
              className={`w-72 shrink-0 flex flex-col border rounded-[3px] transition-colors overflow-hidden ${
                dragOverUnscheduled
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
              }`}
            >
              <div className="px-3 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2">
                  <Inbox className="w-3.5 h-3.5 text-[var(--accent)]" />
                  <h2 className="kicker text-primary">Unscheduled</h2>
                  <span className="text-[10px] font-mono text-muted tabular-nums">
                    {String(unscheduledItems.length).padStart(2, '0')}
                  </span>
                </div>
                <button
                  type="button"
                  aria-label="Close unscheduled panel"
                  onClick={() => setUnscheduledOpen(false)}
                  className="p-0.5 rounded-[2px] text-muted hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="px-3 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[10px] text-muted">
                Drag onto any calendar date to schedule, or drop scheduled items here to unassign.
              </div>

              <div className="flex-1 overflow-y-auto p-2.5 space-y-2 scroll-region bg-[var(--bg-canvas)]">
                {unscheduledItems.length === 0 ? (
                  <div className="py-8 px-3 text-center text-xs text-muted border border-dashed border-[var(--border-subtle)] rounded-[3px]">
                    No unscheduled items. Items without a date appear here automatically.
                  </div>
                ) : (
                  unscheduledItems.map((t) => (
                    <div
                      key={t.id}
                      draggable={canEditItem(t) || canChangeStatus}
                      onDragStart={() => setDragState({ type: 'move', taskId: t.id })}
                      onDragEnd={() => {
                        setDragState(null);
                        setDragOverDateKey(null);
                        setDragOverUnscheduled(false);
                      }}
                      className="p-2.5 rounded-[3px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] cursor-grab active:cursor-grabbing space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="flex items-start gap-1.5 min-w-0 flex-1">
                          <GripVertical className="w-3.5 h-3.5 text-muted shrink-0 mt-0.5" />
                          <button
                            type="button"
                            onClick={() => openViewItem(t)}
                            className="text-left text-xs font-semibold text-primary hover:text-[var(--accent)] leading-snug cursor-pointer"
                          >
                            {t.title}
                          </button>
                        </div>
                        {renderItemMenu(t, `${t.id}-unscheduled`)}
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[10px] text-muted pl-5">
                        {calSettings.showPriorities && (
                          <Badge tone={PRIORITY_TONE[t.priority]} className="text-[9px] uppercase">
                            {t.priority}
                          </Badge>
                        )}
                        {calSettings.showAssignees && t.assignee ? (
                          <span className="truncate">{t.assignee.full_name}</span>
                        ) : (
                          <span>No date</span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </aside>
          )}
        </div>
      ) : (
        /* ==================== NOTICEBOARD MODE (CARDS | KANBAN | TABLE) ==================== */
        <div className="flex-1 min-h-0 flex flex-col border border-[var(--border-subtle)] bg-[var(--bg-surface)] rounded-[3px] overflow-hidden">
          {noticeboardView === 'cards' && (
            <div className="flex-1 overflow-y-auto p-4 scroll-region bg-[var(--bg-canvas)]">
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {sortedNotices.map((notice) => {
                  const startKey = getItemStartKey(notice);
                  const endKey = getItemEndKey(notice);
                  return (
                    <article
                      key={notice.id}
                      onClick={() => openViewItem(notice)}
                      className={`relative rounded-[3px] bg-[var(--bg-surface)] border transition-colors cursor-pointer flex flex-col justify-between gap-2.5 ${
                        notice.is_pinned
                          ? 'border-[var(--accent)]/60'
                          : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                      } ${noticeSettings.compactCards ? 'p-2.5' : 'p-3.5'}`}
                    >
                      {/* Pushpin Header */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2 min-w-0 flex-1">
                          <button
                            type="button"
                            aria-label={notice.is_pinned ? 'Unpin notice' : 'Pin notice'}
                            onClick={(e) => {
                              e.stopPropagation();
                              togglePin(notice);
                            }}
                            className={`mt-0.5 p-1 rounded-[2px] border cursor-pointer shrink-0 ${
                              notice.is_pinned
                                ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                                : 'bg-[var(--bg-elevated)] text-muted border-[var(--border-subtle)] hover:text-primary'
                            }`}
                          >
                            <Pin className="w-3 h-3" />
                          </button>

                          <div className="min-w-0 flex-1">
                            <h3 className="text-xs font-semibold text-primary leading-snug">
                              {notice.title}
                            </h3>
                            {notice.description && (
                              <p className="text-[11px] text-secondary line-clamp-2 mt-1 leading-relaxed">
                                {notice.description}
                              </p>
                            )}
                          </div>
                        </div>

                        {renderItemMenu(notice)}
                      </div>

                      {/* Low-noise metadata row (details expand on click) */}
                      <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted">
                        <div className="flex items-center gap-2 flex-wrap">
                          {noticeSettings.showLabels &&
                            notice.labels.map((lb) => {
                              const color = labelColorMap[lb.toLowerCase()] || '#7c3aed';
                              return (
                                <span
                                  key={lb}
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] border font-medium"
                                  style={{
                                    borderColor: `${color}55`,
                                    backgroundColor: `${color}18`,
                                    color,
                                  }}
                                >
                                  <span
                                    className="w-1.5 h-1.5 rounded-full"
                                    style={{ backgroundColor: color }}
                                  />
                                  {lb}
                                </span>
                              );
                            })}

                          {noticeSettings.showMentions &&
                            notice.mentions &&
                            notice.mentions.length > 0 && (
                              <span className="font-mono text-[10px] text-[var(--accent)]">
                                <MentionText text={notice.mentions.join(' ')} />
                              </span>
                            )}
                        </div>

                        <div className="flex items-center gap-2">
                          {noticeSettings.showDates && startKey && (
                            <span className="font-mono tabular-nums">
                              {startKey === endKey
                                ? startKey
                                : `${startKey} → ${endKey}`}
                            </span>
                          )}
                          {noticeSettings.showAuthor && (
                            (notice.reporter || notice.assignee) ? (
                              <Link
                                to={`/profile/${encodeURIComponent((notice.reporter || notice.assignee)!.username)}`}
                                onClick={(e) => e.stopPropagation()}
                                className="text-secondary hover:text-primary hover:underline"
                              >
                                {(notice.reporter || notice.assignee)!.full_name}
                              </Link>
                            ) : (
                              <span className="text-secondary">Team</span>
                            )
                          )}
                          {notice.comment_count > 0 && (
                            <span className="inline-flex items-center gap-0.5 font-mono">
                              <MessageSquare className="w-3 h-3" />
                              {notice.comment_count}
                            </span>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          {noticeboardView === 'kanban' && (
            <div className="flex-1 min-h-0 overflow-x-auto">
              <div
                className="grid h-full divide-x divide-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                style={{
                  gridTemplateColumns: `repeat(${noticeColumns.length}, minmax(230px, 1fr))`,
                }}
              >
                {noticeColumns.map((col) => {
                  const colNotices = sortedNotices.filter((t) => {
                    if (col.name === 'Uncategorized') {
                      return t.labels.length === 0;
                    }
                    return t.labels.some(
                      (lb) => lb.toLowerCase() === col.name.toLowerCase()
                    );
                  });
                  const isOver = dragOverNoticeCol === col.name;

                  return (
                    <section
                      key={col.name}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragOverNoticeCol !== col.name) setDragOverNoticeCol(col.name);
                      }}
                      onDragLeave={() => {
                        if (dragOverNoticeCol === col.name) setDragOverNoticeCol(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropOnNoticeColumn(col.name);
                      }}
                      className={`flex flex-col h-full transition-colors ${
                        isOver ? 'bg-[var(--accent-soft)]' : ''
                      }`}
                    >
                      <div className="px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between shrink-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: col.color }}
                          />
                          <h2 className="kicker text-primary truncate">{col.name}</h2>
                          <span className="text-[10px] font-mono text-muted tabular-nums">
                            {String(colNotices.length).padStart(2, '0')}
                          </span>
                        </div>
                        {canCreateTasks && (
                          <button
                            type="button"
                            aria-label={`Add notice to ${col.name}`}
                            onClick={() => openCreateWithDate(undefined, col.name)}
                            className="p-0.5 rounded-[2px] text-muted hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="flex-1 overflow-y-auto p-2 space-y-2 scroll-region">
                        {colNotices.map((n) => (
                          <div
                            key={n.id}
                            draggable={canEditItem(n) || canChangeStatus}
                            onDragStart={() => setDraggedNoticeId(n.id)}
                            onDragEnd={() => {
                              setDraggedNoticeId(null);
                              setDragOverNoticeCol(null);
                            }}
                            onClick={() => openViewItem(n)}
                            className="p-2.5 rounded-[3px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] cursor-pointer space-y-1.5"
                          >
                            <div className="flex items-start justify-between gap-1.5">
                              <span className="text-xs font-semibold text-primary leading-snug">
                                {n.is_pinned && (
                                  <Pin className="w-3 h-3 inline mr-1 text-[var(--accent)]" />
                                )}
                                {n.title}
                              </span>
                              {renderItemMenu(n)}
                            </div>

                            <div className="flex items-center justify-between text-[10px] text-muted">
                              <span>
                                {noticeSettings.showAuthor
                                  ? n.reporter?.full_name || n.assignee?.full_name || 'Team'
                                  : ''}
                              </span>
                              {noticeSettings.showDates && getItemStartKey(n) && (
                                <span className="font-mono tabular-nums">
                                  {getItemStartKey(n)}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>
          )}

          {noticeboardView === 'table' && (
            <div className="flex-1 overflow-auto scroll-region bg-[var(--bg-canvas)]">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] z-10">
                  <tr>
                    <th className="py-2 px-3 kicker text-muted w-10">Pin</th>
                    <th className="py-2 px-3 kicker text-muted">Notice / Item</th>
                    {noticeSettings.showLabels && (
                      <th className="py-2 px-3 kicker text-muted">Labels</th>
                    )}
                    {noticeSettings.showAuthor && (
                      <th className="py-2 px-3 kicker text-muted">Author</th>
                    )}
                    {noticeSettings.showMentions && (
                      <th className="py-2 px-3 kicker text-muted">Mentions</th>
                    )}
                    {noticeSettings.showDates && (
                      <th className="py-2 px-3 kicker text-muted">Schedule</th>
                    )}
                    <th className="py-2 px-3 kicker text-muted text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  {sortedNotices.map((n) => {
                    const startKey = getItemStartKey(n);
                    const endKey = getItemEndKey(n);
                    return (
                      <tr
                        key={n.id}
                        onClick={() => openViewItem(n)}
                        className="hover:bg-[var(--bg-hover)]/60 cursor-pointer transition-colors"
                      >
                        <td className="py-1.5 px-3" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            onClick={() => togglePin(n)}
                            aria-label="Toggle pin"
                            className={`p-1 rounded-[2px] cursor-pointer ${
                              n.is_pinned ? 'text-[var(--accent)]' : 'text-muted hover:text-primary'
                            }`}
                          >
                            <Pin className="w-3.5 h-3.5" />
                          </button>
                        </td>
                        <td className="py-1.5 px-3 font-medium text-primary">{n.title}</td>
                        {noticeSettings.showLabels && (
                          <td className="py-1.5 px-3">
                            <div className="flex flex-wrap gap-1">
                              {n.labels.map((lb) => {
                                const color = labelColorMap[lb.toLowerCase()] || '#7c3aed';
                                return (
                                  <span
                                    key={lb}
                                    className="px-1.5 py-0.2 text-[10px] rounded-[2px] border font-medium"
                                    style={{
                                      borderColor: `${color}55`,
                                      backgroundColor: `${color}18`,
                                      color,
                                    }}
                                  >
                                    {lb}
                                  </span>
                                );
                              })}
                            </div>
                          </td>
                        )}
                        {noticeSettings.showAuthor && (
                          <td className="py-1.5 px-3 text-secondary text-[11px]" onClick={(e) => e.stopPropagation()}>
                            {(n.reporter || n.assignee) ? (
                              <Link
                                to={`/profile/${encodeURIComponent((n.reporter || n.assignee)!.username)}`}
                                className="hover:text-primary hover:underline"
                              >
                                {(n.reporter || n.assignee)!.full_name}
                              </Link>
                            ) : (
                              '—'
                            )}
                          </td>
                        )}
                        {noticeSettings.showMentions && (
                          <td className="py-1.5 px-3 font-mono text-[10px] text-[var(--accent)]" onClick={(e) => e.stopPropagation()}>
                            {(n.mentions || []).length > 0 ? (
                              <MentionText text={(n.mentions || []).join(', ')} />
                            ) : (
                              '—'
                            )}
                          </td>
                        )}
                        {noticeSettings.showDates && (
                          <td className="py-1.5 px-3 font-mono text-[10px] text-muted tabular-nums">
                            {startKey
                              ? startKey === endKey
                                ? startKey
                                : `${startKey} → ${endKey}`
                              : 'Unscheduled'}
                          </td>
                        )}
                        <td className="py-1.5 px-3 text-right">{renderItemMenu(n)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== BOTTOM-RIGHT FLOATING QUICK SETTINGS BUTTON ==================== */}
      <div
        ref={settingsRef}
        onClick={(e) => e.stopPropagation()}
        className="fixed bottom-5 right-5 z-40 flex flex-col items-end gap-2"
      >
        {settingsOpen && (
          <div className="w-72 surface-elevated border border-[var(--border-strong)] rounded-[4px] shadow-2xl p-3.5 text-xs space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2">
              <span className="kicker text-primary">
                {mode === 'calendar' ? 'Calendar Quick Settings' : 'Noticeboard Quick Settings'}
              </span>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-0.5 text-muted hover:text-primary cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {mode === 'calendar' ? (
              <div className="space-y-1.5">
                {(
                  [
                    ['showLabels', 'Show labels'],
                    ['showAssignees', 'Show assignees'],
                    ['showPriorities', 'Show priorities'],
                    ['showStatus', 'Show status'],
                    ['showDateRange', 'Show start / end dates'],
                    ['highlightWeekends', 'Highlight weekends'],
                    ['compactCards', 'Compact cards'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center justify-between py-0.5 text-secondary hover:text-primary cursor-pointer"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={calSettings[key]}
                      onChange={(e) =>
                        setCalSettings((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="accent-[var(--accent)]"
                    />
                  </label>
                ))}
              </div>
            ) : (
              <div className="space-y-1.5">
                {(
                  [
                    ['showLabels', 'Show category labels'],
                    ['showAuthor', 'Show author'],
                    ['showMentions', 'Show @mentions'],
                    ['showDates', 'Show schedule dates'],
                    ['pinnedFirst', 'Pin notices to top'],
                    ['compactCards', 'Compact cards'],
                  ] as const
                ).map(([key, label]) => (
                  <label
                    key={key}
                    className="flex items-center justify-between py-0.5 text-secondary hover:text-primary cursor-pointer"
                  >
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={noticeSettings[key]}
                      onChange={(e) =>
                        setNoticeSettings((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="accent-[var(--accent)]"
                    />
                  </label>
                ))}
              </div>
            )}

            <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between">
              <span className="text-[11px] text-muted">Project Labels</span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setSettingsOpen(false);
                  setLabelsModalOpen(true);
                }}
              >
                <Tag className="w-3 h-3" />
                Add / Edit Labels
              </Button>
            </div>
          </div>
        )}

        <button
          type="button"
          aria-label="Quick Settings"
          onClick={() => setSettingsOpen((prev) => !prev)}
          className="w-10 h-10 rounded-full bg-[var(--accent)] text-white border border-[var(--border-strong)] shadow-xl flex items-center justify-center hover:brightness-110 transition-all cursor-pointer"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>

      {/* ==================== CREATE MODAL ==================== */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={mode === 'calendar' ? 'New Scheduled Task' : 'New Team Notice'}
      >
        <form onSubmit={handleCreateItem} className="space-y-4">
          <Input
            label="Title"
            placeholder={
              mode === 'calendar'
                ? 'e.g., Finalize API schema & endpoints'
                : 'e.g., Out of station Dec 10–12 · @Rohan'
            }
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            required
          />

          <MentionField
            label="Details / Notes"
            inputId="create-task-desc"
            rows={3}
            placeholder="Add context, links, or type @ to mention project members..."
            value={newDesc}
            members={projMembers}
            onChange={(nextVal, ids) => {
              setNewDesc(nextVal);
              setNewMentionedUserIds(ids);
            }}
          />

          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Start Date (optional)"
              type="date"
              value={newStartDate}
              onChange={(e) => setNewStartDate(e.target.value)}
            />
            <Input
              label="End / Due Date (optional)"
              type="date"
              value={newEndDate}
              onChange={(e) => setNewEndDate(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="create-priority" className="text-xs font-medium text-secondary">
                Priority
              </label>
              <select
                id="create-priority"
                value={newPriority}
                onChange={(e) => setNewPriority(e.target.value as TaskPriority)}
                className="px-3 py-2 text-sm rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
              >
                {PRIORITIES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            {canAssignTasks && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="create-assignee" className="text-xs font-medium text-secondary">
                  Assignee
                </label>
                <select
                  id="create-assignee"
                  value={newAssignee}
                  onChange={(e) => setNewAssignee(e.target.value)}
                  className="px-3 py-2 text-sm rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                >
                  <option value="">Unassigned</option>
                  {projMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.user.full_name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <Input
              label="Mentioned Teammates (@name)"
              placeholder="@Aarav, @Priya"
              value={newMentions}
              onChange={(e) => setNewMentions(e.target.value)}
            />
            <label className="flex items-center gap-2 pb-2 text-xs text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={newPinned}
                onChange={(e) => setNewPinned(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <Pin className="w-3.5 h-3.5 text-[var(--accent)]" />
              Pin to Noticeboard
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-secondary">Labels</span>
              {canManageLabels && (
                <button
                  type="button"
                  onClick={() => setLabelsModalOpen(true)}
                  className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Manage labels
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {noticeColumns
                .filter((c) => c.name !== 'Uncategorized')
                .map((c) => {
                  const selected = newLabels.some(
                    (x) => x.toLowerCase() === c.name.toLowerCase()
                  );
                  return (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() => toggleLabelSelection(c.name, newLabels, setNewLabels)}
                      className="px-2.5 py-1 rounded-md text-xs border cursor-pointer flex items-center gap-1.5"
                      style={{
                        borderColor: selected ? c.color : 'var(--border-subtle)',
                        backgroundColor: selected ? `${c.color}22` : 'var(--bg-elevated)',
                        color: selected ? c.color : 'var(--text-secondary)',
                      }}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: c.color }}
                      />
                      {c.name}
                    </button>
                  );
                })}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={creating}>
              Create
            </Button>
          </div>
        </form>
      </Modal>

      {/* ==================== DETAIL & COMMENTS MODAL ==================== */}
      <Modal
        open={Boolean(viewItem)}
        onClose={() => setViewItem(null)}
        title={viewItem?.title || 'Details'}
        wide
      >
        {viewItem && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={PRIORITY_TONE[viewItem.priority]} className="capitalize">
                  {viewItem.priority}
                </Badge>
                {viewItem.is_pinned && (
                  <Badge tone="accent">
                    <Pin className="w-3 h-3 inline mr-1" />
                    Pinned Notice
                  </Badge>
                )}
                {viewItem.labels.map((lb) => {
                  const color = labelColorMap[lb.toLowerCase()] || '#7c3aed';
                  return (
                    <span
                      key={lb}
                      className="px-2 py-0.5 text-[11px] font-medium rounded border"
                      style={{
                        borderColor: `${color}55`,
                        backgroundColor: `${color}18`,
                        color,
                      }}
                    >
                      {lb}
                    </span>
                  );
                })}
              </div>

              {canEditItem(viewItem) && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const target = viewItem;
                    setViewItem(null);
                    openEditItem(target);
                  }}
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit
                </Button>
              )}
            </div>

            <div className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-1.5">
                Details
              </div>
              <p className="text-sm text-secondary whitespace-pre-wrap leading-relaxed">
                {viewItem.description || 'No additional details provided.'}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-muted uppercase">Posted By</div>
                {viewItem.reporter ? (
                  <Link
                    to={`/profile/${encodeURIComponent(viewItem.reporter.username)}`}
                    className="font-medium text-primary mt-0.5 block hover:underline truncate"
                  >
                    {viewItem.reporter.full_name}
                  </Link>
                ) : (
                  <div className="font-medium text-primary mt-0.5">Member</div>
                )}
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-muted uppercase">Assignee</div>
                {viewItem.assignee ? (
                  <Link
                    to={`/profile/${encodeURIComponent(viewItem.assignee.username)}`}
                    className="flex items-center gap-2 mt-1 group"
                  >
                    <Avatar
                      name={viewItem.assignee.full_name}
                      avatarUrl={viewItem.assignee.avatar_url}
                      size="xs"
                      presence={getUserPresence(
                        viewItem.assignee.id,
                        viewItem.assignee.presence_status
                      )}
                    />
                    <span className="font-medium text-primary group-hover:underline truncate">
                      {viewItem.assignee.full_name}
                    </span>
                  </Link>
                ) : (
                  <div className="font-medium text-muted mt-0.5">Unassigned</div>
                )}
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-muted uppercase">Date Range</div>
                <div className="font-medium text-primary mt-0.5 font-mono">
                  {getItemStartKey(viewItem)
                    ? getItemStartKey(viewItem) === getItemEndKey(viewItem)
                      ? getItemStartKey(viewItem)
                      : `${getItemStartKey(viewItem)} → ${getItemEndKey(viewItem)}`
                    : 'Unscheduled'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-muted uppercase">Mentions</div>
                <div className="font-medium text-[var(--accent)] mt-0.5 font-mono">
                  {(viewItem.mentions || []).length > 0
                    ? <MentionText text={viewItem.mentions!.join(', ')} />
                    : 'None'}
                </div>
              </div>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                Comments ({comments.length})
              </h3>
              <div className="space-y-2.5 max-h-48 overflow-y-auto scroll-region">
                {comments.length === 0 && (
                  <p className="text-xs text-muted">No comments yet.</p>
                )}
                {comments.map((c) => (
                  <div
                    key={c.id}
                    className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs"
                  >
                    <div className="flex items-center justify-between mb-1">
                      {c.author ? (
                        <Link
                          to={`/profile/${encodeURIComponent(c.author.username)}`}
                          className="font-semibold text-primary hover:underline"
                        >
                          {c.author.full_name}
                        </Link>
                      ) : (
                        <span className="font-semibold text-primary">Member</span>
                      )}
                      <span className="text-[10px] text-muted">
                        {new Date(c.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-secondary whitespace-pre-wrap">
                      <MentionText text={c.content} />
                    </p>
                  </div>
                ))}
              </div>
              {canComment && (
                <form onSubmit={handleAddComment} className="flex gap-2 items-center">
                  <MentionField
                    as="input"
                    value={commentText}
                    members={projMembers}
                    onChange={(nextVal, ids) => {
                      setCommentText(nextVal);
                      setCommentMentionedUserIds(ids);
                    }}
                    placeholder="Write a comment... (type @ to mention a member)"
                    ariaLabel="Item comment"
                  />
                  <Button type="submit" size="sm">
                    Post
                  </Button>
                </form>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* ==================== EDIT MODAL ==================== */}
      <Modal
        open={Boolean(editItem)}
        onClose={() => setEditItem(null)}
        title={editItem ? `Edit: ${editItem.title}` : 'Edit Item'}
        wide
      >
        {editItem && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <Input
              label="Title"
              value={detailTitle}
              onChange={(e) => setDetailTitle(e.target.value)}
              required
            />
            <MentionField
              label="Details"
              inputId="edit-task-desc"
              rows={3}
              value={detailDesc}
              members={projMembers}
              placeholder="Update details or type @ to mention project members..."
              onChange={(nextVal, ids) => {
                setDetailDesc(nextVal);
                setDetailMentionedUserIds(ids);
              }}
            />

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Input
                label="Start Date"
                type="date"
                value={detailStartDate}
                onChange={(e) => setDetailStartDate(e.target.value)}
              />
              <Input
                label="End Date"
                type="date"
                value={detailEndDate}
                onChange={(e) => setDetailEndDate(e.target.value)}
              />
              <div className="flex flex-col gap-1.5">
                <label htmlFor="edit-priority" className="text-xs font-medium text-secondary">
                  Priority
                </label>
                <select
                  id="edit-priority"
                  value={detailPriority}
                  onChange={(e) => setDetailPriority(e.target.value as TaskPriority)}
                  className="px-2.5 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                >
                  {PRIORITIES.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="edit-assignee" className="text-xs font-medium text-secondary">
                  Assignee
                </label>
                <select
                  id="edit-assignee"
                  disabled={!canAssignTasks}
                  value={detailAssignee}
                  onChange={(e) => setDetailAssignee(e.target.value)}
                  className="px-2.5 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary disabled:opacity-50"
                >
                  <option value="">Unassigned</option>
                  {projMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.user.full_name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <Input
                label="Mentions"
                value={detailMentions}
                onChange={(e) => setDetailMentions(e.target.value)}
              />
              <label className="flex items-center gap-2 pb-2 text-xs text-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={detailPinned}
                  onChange={(e) => setDetailPinned(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                <Pin className="w-3.5 h-3.5 text-[var(--accent)]" />
                Pin to Noticeboard
              </label>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-secondary flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-muted" />
                  Labels
                </span>
                {canManageLabels && (
                  <button
                    type="button"
                    onClick={() => setLabelsModalOpen(true)}
                    className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    Manage labels
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {noticeColumns
                  .filter((c) => c.name !== 'Uncategorized')
                  .map((c) => {
                    const selected = detailLabels.some(
                      (x) => x.toLowerCase() === c.name.toLowerCase()
                    );
                    return (
                      <button
                        key={c.name}
                        type="button"
                        onClick={() =>
                          toggleLabelSelection(c.name, detailLabels, setDetailLabels)
                        }
                        className="px-2.5 py-1 rounded-md text-xs border cursor-pointer flex items-center gap-1.5"
                        style={{
                          borderColor: selected ? c.color : 'var(--border-subtle)',
                          backgroundColor: selected ? `${c.color}22` : 'var(--bg-elevated)',
                          color: selected ? c.color : 'var(--text-secondary)',
                        }}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: c.color }}
                        />
                        {c.name}
                      </button>
                    );
                  })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              {canDeleteTasks ? (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => handleDeleteItem(editItem.id)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </Button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setEditItem(null)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" loading={savingEdit}>
                  Save Changes
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* ==================== MANAGE LABELS MODAL ==================== */}
      <Modal
        open={labelsModalOpen}
        onClose={() => setLabelsModalOpen(false)}
        title="Manage Project Labels"
        wide
      >
        {projectId && (
          <LabelManagerPanel
            projectId={projectId}
            labels={labels}
            canManageLabels={canManageLabels}
            onLabelsChange={setLabels}
            onLabelRenamed={(updated, oldName) => {
              if (oldName !== updated.name) {
                setItems((prev) =>
                  prev.map((t) => ({
                    ...t,
                    labels: t.labels.map((n) =>
                      n.toLowerCase() === oldName.toLowerCase() ? updated.name : n
                    ),
                  }))
                );
              }
            }}
            onLabelDeleted={(deleted) => {
              setItems((prev) =>
                prev.map((t) => ({
                  ...t,
                  labels: t.labels.filter(
                    (n) => n.toLowerCase() !== deleted.name.toLowerCase()
                  ),
                }))
              );
            }}
          />
        )}
      </Modal>
    </div>
  );
}

export const NoticeBoardPage = ScheduleNoticeboardPage;
