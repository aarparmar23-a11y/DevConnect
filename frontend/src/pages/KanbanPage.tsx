import React, { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  Check,
  Edit3,
  Eye,
  MessageSquare,
  MoreVertical,
  Plus,
  Search,
  Tag,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useWS } from '../contexts/WebSocketContext';
import { resolveProjectPermissions } from '../utils/permissions';
import { LabelManagerPanel } from '../components/LabelManagerPanel';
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

const COLUMNS: { id: TaskStatus; label: string; dot: string }[] = [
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

export function KanbanPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { user } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const { pushToast } = useToast();
  const { joinRoom, leaveRoom, subscribe, connected, getUserPresence } = useWS();

  const [project, setProject] = useState<Project | null>(null);
  const [projMembers, setProjMembers] = useState<ProjectMember[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [labels, setLabels] = useState<TaskLabel[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState('');

  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<TaskStatus | null>(null);
  const [openMenuTaskId, setOpenMenuTaskId] = useState<string | null>(null);
  const [menuSection, setMenuSection] = useState<
    'main' | 'priority' | 'assignee' | 'status' | 'labels'
  >('main');
  const [labelsModalOpen, setLabelsModalOpen] = useState(false);

  // New Task Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newStatus, setNewStatus] = useState<TaskStatus>('todo');
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState<TaskPriority>('medium');
  const [newAssignee, setNewAssignee] = useState('');
  const [newDueDate, setNewDueDate] = useState('');
  const [newLabels, setNewLabels] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  // View Description vs Edit Modal
  const [viewTask, setViewTask] = useState<TaskItem | null>(null);
  const [editTask, setEditTask] = useState<TaskItem | null>(null);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [commentText, setCommentText] = useState('');

  const [detailTitle, setDetailTitle] = useState('');
  const [detailDesc, setDetailDesc] = useState('');
  const [detailStatus, setDetailStatus] = useState<TaskStatus>('backlog');
  const [detailPriority, setDetailPriority] = useState<TaskPriority>('medium');
  const [detailAssignee, setDetailAssignee] = useState('');
  const [detailDue, setDetailDue] = useState('');
  const [detailLabels, setDetailLabels] = useState<string[]>([]);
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

  const canEditTask = (t: TaskItem) =>
    canEditAll || (canEditOwn && (t.reporter_id === user?.id || t.assignee_id === user?.id));

  const labelColorMap: Record<string, string> = {};
  for (const lb of labels) {
    labelColorMap[lb.name.toLowerCase()] = lb.color;
  }

  const loadBoard = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    try {
      const [proj, mList, tList, lList] = await Promise.all([
        apiFetch<Project>(`/projects/${projectId}`),
        apiFetch<ProjectMember[]>(`/projects/${projectId}/members`),
        apiFetch<TaskItem[]>(`/projects/${projectId}/tasks`),
        apiFetch<TaskLabel[]>(`/projects/${projectId}/labels`),
      ]);
      setProject(proj);
      setProjMembers(mList);
      setTasks(tList);
      setLabels(lList);
    } catch (err: any) {
      pushToast(err.message || 'Failed to load Kanban board', 'error');
    } finally {
      setLoading(false);
    }
  }, [projectId, pushToast]);

  useEffect(() => {
    loadBoard();
  }, [loadBoard]);

  // Real-time project synchronization
  useEffect(() => {
    if (!projectId) return;
    const room = `project:${projectId}`;
    joinRoom(room);

    const unsub = subscribe((ev) => {
      if (ev.room && ev.room !== room) return;
      if (ev.type === 'task:created' && ev.task) {
        setTasks((prev) =>
          prev.some((t) => t.id === ev.task.id) ? prev : [ev.task, ...prev]
        );
      } else if (ev.type === 'task:updated' && ev.task) {
        setTasks((prev) => prev.map((t) => (t.id === ev.task.id ? ev.task : t)));
        setViewTask((prev) => {
          if (!prev || prev.id !== ev.task.id) return prev;
          apiFetch<TaskComment[]>(`/tasks/${ev.task.id}/comments`)
            .then(setComments)
            .catch(() => {});
          return ev.task;
        });
        setEditTask((prev) => (prev && prev.id === ev.task.id ? ev.task : prev));
      } else if (ev.type === 'task:deleted' && ev.task_id) {
        setTasks((prev) => prev.filter((t) => t.id !== ev.task_id));
        setViewTask((prev) => (prev && prev.id === ev.task_id ? null : prev));
        setEditTask((prev) => (prev && prev.id === ev.task_id ? null : prev));
      } else if (ev.type === 'label:created' && ev.label) {
        setLabels((prev) =>
          prev.some((lb) => lb.id === ev.label.id) ? prev : [...prev, ev.label]
        );
      } else if (ev.type === 'label:updated' && ev.label) {
        setLabels((prev) => prev.map((lb) => (lb.id === ev.label.id ? ev.label : lb)));
        if (ev.old_name && ev.old_name !== ev.label.name) {
          setTasks((prev) =>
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
        apiFetch<Project>(`/projects/${projectId}`).then(setProject).catch(() => {});
        apiFetch<ProjectMember[]>(`/projects/${projectId}/members`).then(setProjMembers).catch(() => {});
      }
    });

    return () => {
      unsub();
      leaveRoom(room);
    };
  }, [projectId, joinRoom, leaveRoom, subscribe]);

  // Fallback refresh when reconnecting after network drop
  useEffect(() => {
    if (connected && projectId) {
      apiFetch<TaskItem[]>(`/projects/${projectId}/tasks`).then(setTasks).catch(() => {});
      apiFetch<TaskLabel[]>(`/projects/${projectId}/labels`).then(setLabels).catch(() => {});
    }
  }, [connected, projectId]);

  useEffect(() => {
    const closeMenu = () => setOpenMenuTaskId(null);
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, []);

  const openViewTask = async (t: TaskItem) => {
    setViewTask(t);
    setCommentText('');
    try {
      const list = await apiFetch<TaskComment[]>(`/tasks/${t.id}/comments`);
      setComments(list);
    } catch {
      setComments([]);
    }
  };

  const openEditTask = (t: TaskItem) => {
    setEditTask(t);
    setDetailTitle(t.title);
    setDetailDesc(t.description || '');
    setDetailStatus(t.status);
    setDetailPriority(t.priority);
    setDetailAssignee(t.assignee_id || '');
    setDetailDue(t.due_date ? t.due_date.slice(0, 10) : '');
    setDetailLabels(t.labels || []);
  };

  const patchTask = async (taskId: string, body: Record<string, unknown>, successMsg?: string) => {
    try {
      const updated = await apiFetch<TaskItem>(`/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      if (viewTask?.id === updated.id) setViewTask(updated);
      if (successMsg) pushToast(successMsg, 'success');
      return updated;
    } catch (err: any) {
      pushToast(err.message || 'Failed to update task', 'error');
      return null;
    }
  };

  const handleMoveTask = async (taskId: string, targetStatus: TaskStatus) => {
    const existing = tasks.find((t) => t.id === taskId);
    if (!existing || existing.status === targetStatus) return;
    if (!canChangeStatus) {
      pushToast('Your role does not permit changing task status', 'error');
      return;
    }
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status: targetStatus } : t)));
    const ok = await patchTask(taskId, { status: targetStatus });
    if (!ok) loadBoard();
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || !newTitle.trim()) return;
    setCreating(true);
    try {
      const created = await apiFetch<TaskItem>(`/projects/${projectId}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: newTitle,
          description: newDesc,
          status: newStatus,
          priority: newPriority,
          assignee_id: newAssignee || null,
          due_date: newDueDate ? new Date(newDueDate).toISOString() : null,
          labels: newLabels,
        }),
      });
      setTasks((prev) =>
        prev.some((t) => t.id === created.id) ? prev : [created, ...prev]
      );
      setCreateOpen(false);
      setNewTitle('');
      setNewDesc('');
      setNewPriority('medium');
      setNewAssignee('');
      setNewLabels([]);
      setNewDueDate('');
      pushToast('Task created', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to create task', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTask) return;
    setSavingEdit(true);
    const updated = await patchTask(
      editTask.id,
      {
        title: detailTitle,
        description: detailDesc,
        status: detailStatus,
        priority: detailPriority,
        assignee_id: detailAssignee || null,
        due_date: detailDue ? new Date(detailDue).toISOString() : null,
        labels: detailLabels,
      },
      'Task updated'
    );
    setSavingEdit(false);
    if (updated) setEditTask(null);
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!window.confirm('Delete this task permanently?')) return;
    try {
      await apiFetch(`/tasks/${taskId}`, { method: 'DELETE' });
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      if (viewTask?.id === taskId) setViewTask(null);
      if (editTask?.id === taskId) setEditTask(null);
      pushToast('Task deleted', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to delete task', 'error');
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!viewTask || !commentText.trim()) return;
    try {
      const c = await apiFetch<TaskComment>(`/tasks/${viewTask.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content: commentText }),
      });
      const nextComments = comments.some((item) => item.id === c.id)
        ? comments
        : [...comments, c];
      setComments(nextComments);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === viewTask.id ? { ...t, comment_count: nextComments.length } : t
        )
      );
      setCommentText('');
    } catch (err: any) {
      pushToast(err.message || 'Could not post comment', 'error');
    }
  };

  const filteredTasks = tasks.filter((t) => {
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
    if (
      search.trim() &&
      !t.title.toLowerCase().includes(search.toLowerCase()) &&
      !(t.description || '').toLowerCase().includes(search.toLowerCase())
    ) {
      return false;
    }
    return true;
  });

  const hasActiveFilters = Boolean(
    search.trim() || priorityFilter || labelFilter || assigneeFilter
  );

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

  return (
    <div className="h-full flex flex-col p-5 md:p-6 gap-4 overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 shrink-0 pb-3 border-b border-[var(--border-subtle)]">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="kicker">Execution</span>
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
          <h1 className="text-xl font-semibold tracking-tight text-primary">Kanban Board</h1>
          <p className="text-xs text-secondary mt-0.5">
            Live collaborative board — drag tasks across stages or use the card menu.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tasks..."
              aria-label="Filter tasks"
              className="pl-8 pr-3 py-1.5 text-xs rounded-[3px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] focus:border-[var(--accent)] focus:outline-none text-primary"
            />
          </div>

          <select
            aria-label="Filter by priority"
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-[3px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-primary"
          >
            <option value="">All priorities</option>
            {PRIORITIES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by label"
            value={labelFilter}
            onChange={(e) => setLabelFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-[3px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-primary"
          >
            <option value="">All labels</option>
            {labels.map((lb) => (
              <option key={lb.id} value={lb.name}>
                {lb.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by assignee"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-[3px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-primary"
          >
            <option value="">All assignees</option>
            <option value="__unassigned__">Unassigned</option>
            {projMembers.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.user.full_name}
              </option>
            ))}
          </select>

          {hasActiveFilters && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearch('');
                setPriorityFilter('');
                setLabelFilter('');
                setAssigneeFilter('');
              }}
            >
              <X className="w-3.5 h-3.5" />
              Clear
            </Button>
          )}

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setLabelsModalOpen(true)}
          >
            <Tag className="w-3.5 h-3.5" />
            Labels
          </Button>

          {canCreateTasks && (
            <Button
              size="sm"
              onClick={() => {
                setNewStatus('todo');
                setCreateOpen(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              New Task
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
      ) : (
        <div className="flex-1 min-h-0 overflow-x-auto pb-2">
          <div className="grid grid-cols-5 min-w-[1140px] h-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-x divide-[var(--border-subtle)] rounded-[3px]">
            {COLUMNS.map((col) => {
              const colTasks = filteredTasks.filter((t) => t.status === col.id);
              return (
                <section
                  key={col.id}
                  onDragOver={(e) => {
                    if (canChangeStatus) {
                      e.preventDefault();
                      if (dragOverCol !== col.id) setDragOverCol(col.id);
                    }
                  }}
                  onDragLeave={() => {
                    if (dragOverCol === col.id) setDragOverCol(null);
                  }}
                  onDrop={() => {
                    setDragOverCol(null);
                    if (dragTaskId && canChangeStatus) {
                      handleMoveTask(dragTaskId, col.id);
                      setDragTaskId(null);
                    }
                  }}
                  className={`flex flex-col min-h-[380px] max-h-full transition-colors ${
                    dragOverCol === col.id ? 'bg-[var(--accent-soft)]' : ''
                  }`}
                >
                  <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-2">
                      <span className={`w-1.5 h-1.5 rounded-full ${col.dot}`} />
                      <h2 className="kicker text-primary">{col.label}</h2>
                      <span className="text-[10px] font-mono text-muted tabular-nums">
                        {String(colTasks.length).padStart(2, '0')}
                      </span>
                    </div>
                    {canCreateTasks && (
                      <button
                        type="button"
                        onClick={() => {
                          setNewStatus(col.id);
                          setCreateOpen(true);
                        }}
                        aria-label={`Add task to ${col.label}`}
                        className="p-1 rounded-[2px] hover:bg-[var(--bg-hover)] text-muted hover:text-primary cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex-1 overflow-y-auto p-2.5 space-y-2 scroll-region bg-[var(--bg-canvas)]">
                    {colTasks.map((t) => {
                      const menuOpen = openMenuTaskId === t.id;
                      const editable = canEditTask(t);
                      const canLabelTask = canManageLabels || editable;

                      return (
                        <div
                          key={t.id}
                          draggable={canChangeStatus}
                          onDragStart={() => canChangeStatus && setDragTaskId(t.id)}
                          onDragEnd={() => setDragTaskId(null)}
                          className={`relative p-3 rounded-[3px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors space-y-2 ${
                            canChangeStatus ? 'cursor-grab active:cursor-grabbing' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => openViewTask(t)}
                              className="text-left text-xs font-semibold text-primary hover:text-[var(--accent)] leading-snug cursor-pointer flex-1 min-w-0"
                            >
                              {t.title}
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              <Badge tone={PRIORITY_TONE[t.priority]} className="uppercase">
                                {t.priority}
                              </Badge>

                              <div
                                className="relative"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  aria-label={`Actions for ${t.title}`}
                                  onClick={() => {
                                    setOpenMenuTaskId(menuOpen ? null : t.id);
                                    setMenuSection('main');
                                  }}
                                  className="p-1 rounded-[2px] text-muted hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                                >
                                  <MoreVertical className="w-3.5 h-3.5" />
                                </button>

                                {menuOpen && (
                                  <div
                                    role="menu"
                                    className="absolute right-0 top-full mt-1 w-44 surface-elevated border border-[var(--border-strong)] rounded-[4px] shadow-2xl p-1 z-30 text-xs"
                                  >
                                    {menuSection === 'main' && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setOpenMenuTaskId(null);
                                            openViewTask(t);
                                          }}
                                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                                        >
                                          <Eye className="w-3.5 h-3.5" />
                                          View Description
                                        </button>
                                        {editable && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setOpenMenuTaskId(null);
                                              openEditTask(t);
                                            }}
                                            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                                          >
                                            <Edit3 className="w-3.5 h-3.5" />
                                            Edit Task
                                          </button>
                                        )}
                                        {editable && (
                                          <button
                                            type="button"
                                            onClick={() => setMenuSection('priority')}
                                            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                                          >
                                            <span>Change Priority</span>
                                            <span className="text-[10px] text-muted">›</span>
                                          </button>
                                        )}
                                        {canAssignTasks && (
                                          <button
                                            type="button"
                                            onClick={() => setMenuSection('assignee')}
                                            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                                          >
                                            <span className="inline-flex items-center gap-2">
                                              <UserCheck className="w-3.5 h-3.5" />
                                              Change Assignee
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
                                            <span>Change Status</span>
                                            <span className="text-[10px] text-muted">›</span>
                                          </button>
                                        )}
                                        {canLabelTask && (
                                          <button
                                            type="button"
                                            onClick={() => setMenuSection('labels')}
                                            className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                                          >
                                            <span className="inline-flex items-center gap-2">
                                              <Tag className="w-3.5 h-3.5" />
                                              Manage Labels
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
                                                setOpenMenuTaskId(null);
                                                handleDeleteTask(t.id);
                                              }}
                                              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                              Delete Task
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
                                            setOpenMenuTaskId(null);
                                            patchTask(t.id, { priority: p.id });
                                          }}
                                          className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                                        >
                                          <span>{p.label}</span>
                                          {t.priority === p.id && <Check className="w-3 h-3 text-[var(--accent)]" />}
                                        </button>
                                      ))}

                                    {menuSection === 'status' &&
                                      COLUMNS.map((c) => (
                                        <button
                                          key={c.id}
                                          type="button"
                                          onClick={() => {
                                            setOpenMenuTaskId(null);
                                            handleMoveTask(t.id, c.id);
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
                                            setOpenMenuTaskId(null);
                                            patchTask(t.id, { assignee_id: null });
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
                                              setOpenMenuTaskId(null);
                                              patchTask(t.id, { assignee_id: m.user_id });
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
                                          <div className="px-2.5 py-2 text-[11px] text-muted">
                                            No labels yet.
                                          </div>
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
                                                patchTask(t.id, { labels: nextLabels });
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
                                              setOpenMenuTaskId(null);
                                              setLabelsModalOpen(true);
                                            }}
                                            className="w-full text-left px-2.5 py-1.5 text-[11px] text-[var(--accent)] hover:bg-[var(--bg-hover)] rounded-lg border-t border-[var(--border-subtle)] mt-1 cursor-pointer"
                                          >
                                            + Create / edit labels
                                          </button>
                                        )}
                                      </>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>

                          {/* Compact description preview */}
                          {t.description && (
                            <p className="text-[11px] text-secondary line-clamp-2 leading-relaxed">
                              {t.description}
                            </p>
                          )}

                          {/* Colored project labels */}
                          {t.labels.length > 0 && (
                            <div className="flex flex-wrap gap-1">
                              {t.labels.map((lb) => {
                                const color = labelColorMap[lb.toLowerCase()] || '#7c3aed';
                                return (
                                  <span
                                    key={lb}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium rounded border"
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

                          <div className="flex items-center justify-between pt-1 text-[11px] text-muted">
                            <div className="flex items-center gap-2">
                              {t.due_date && (
                                <span className="inline-flex items-center gap-1">
                                  <Calendar className="w-3 h-3" />
                                  {new Date(t.due_date).toLocaleDateString()}
                                </span>
                              )}
                              {t.comment_count > 0 && (
                                <span className="inline-flex items-center gap-1">
                                  <MessageSquare className="w-3 h-3" />
                                  {t.comment_count}
                                </span>
                              )}
                            </div>
                            {t.assignee ? (
                              <Avatar
                                name={t.assignee.full_name}
                                avatarUrl={t.assignee.avatar_url}
                                size="xs"
                                presence={getUserPresence(
                                  t.assignee.id,
                                  t.assignee.presence_status
                                )}
                              />
                            ) : (
                              <span className="text-[10px]">Unassigned</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      )}

      {/* Create Task Modal */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Task">
        <form onSubmit={handleCreateTask} className="space-y-4">
          <Input
            label="Task Title"
            placeholder="e.g., Add rate limiter to login endpoint"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            required
          />
          <Textarea
            label="Description"
            rows={3}
            placeholder="Acceptance criteria and technical notes..."
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
          />
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="new-status" className="text-xs font-medium text-secondary">
                Column
              </label>
              <select
                id="new-status"
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value as TaskStatus)}
                className="px-3 py-2 text-sm rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
              >
                {COLUMNS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="new-priority" className="text-xs font-medium text-secondary">
                Priority
              </label>
              <select
                id="new-priority"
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
          </div>

          <div className="grid grid-cols-2 gap-3">
            {canAssignTasks && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="new-assignee" className="text-xs font-medium text-secondary">
                  Assignee
                </label>
                <select
                  id="new-assignee"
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
            <Input
              label="Due Date"
              type="date"
              value={newDueDate}
              onChange={(e) => setNewDueDate(e.target.value)}
            />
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
            {labels.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {labels.map((lb) => {
                  const selected = newLabels.some(
                    (x) => x.toLowerCase() === lb.name.toLowerCase()
                  );
                  return (
                    <button
                      key={lb.id}
                      type="button"
                      onClick={() => toggleLabelSelection(lb.name, newLabels, setNewLabels)}
                      className="px-2.5 py-1 rounded-md text-xs border cursor-pointer flex items-center gap-1.5"
                      style={{
                        borderColor: selected ? lb.color : 'var(--border-subtle)',
                        backgroundColor: selected ? `${lb.color}22` : 'var(--bg-elevated)',
                        color: selected ? lb.color : 'var(--text-secondary)',
                      }}
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: lb.color }}
                      />
                      {lb.name}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-xs text-muted">No project labels defined yet.</p>
            )}
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={creating}>
              Create Task
            </Button>
          </div>
        </form>
      </Modal>

      {/* View Description & Comments Modal */}
      <Modal
        open={Boolean(viewTask)}
        onClose={() => setViewTask(null)}
        title={viewTask?.title || 'Task Details'}
        wide
      >
        {viewTask && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={PRIORITY_TONE[viewTask.priority]} className="capitalize">
                  {viewTask.priority}
                </Badge>
                <Badge>
                  {COLUMNS.find((c) => c.id === viewTask.status)?.label || viewTask.status}
                </Badge>
                {viewTask.labels.map((lb) => {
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
              {canEditTask(viewTask) && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const target = viewTask;
                    setViewTask(null);
                    openEditTask(target);
                  }}
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit Task
                </Button>
              )}
            </div>

            <div className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-muted mb-1.5">
                Description
              </div>
              <p className="text-sm text-secondary whitespace-pre-wrap leading-relaxed">
                {viewTask.description || 'No description provided for this task.'}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-muted uppercase">Assignee</div>
                <div className="font-medium text-primary mt-0.5">
                  {viewTask.assignee?.full_name || 'Unassigned'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-muted uppercase">Reporter</div>
                <div className="font-medium text-primary mt-0.5">
                  {viewTask.reporter?.full_name || 'Member'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-muted uppercase">Due Date</div>
                <div className="font-medium text-primary mt-0.5">
                  {viewTask.due_date ? new Date(viewTask.due_date).toLocaleDateString() : 'None'}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                <div className="text-[10px] text-muted uppercase">Updated</div>
                <div className="font-medium text-primary mt-0.5">
                  {new Date(viewTask.updated_at).toLocaleDateString()}
                </div>
              </div>
            </div>

            {/* Comments */}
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
                      <span className="font-semibold text-primary">
                        {c.author?.full_name || 'Member'}
                      </span>
                      <span className="text-[10px] text-muted">
                        {new Date(c.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-secondary whitespace-pre-wrap">{c.content}</p>
                  </div>
                ))}
              </div>
              {canComment && (
                <form onSubmit={handleAddComment} className="flex gap-2">
                  <input
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Write a comment... (tip: @username to mention)"
                    aria-label="Task comment"
                    className="flex-1 px-3 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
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

      {/* Edit Task Modal */}
      <Modal
        open={Boolean(editTask)}
        onClose={() => setEditTask(null)}
        title={editTask ? `Edit: ${editTask.title}` : 'Edit Task'}
        wide
      >
        {editTask && (
          <form onSubmit={handleSaveEdit} className="space-y-4">
            <Input
              label="Title"
              value={detailTitle}
              onChange={(e) => setDetailTitle(e.target.value)}
              required
            />
            <Textarea
              label="Description"
              rows={4}
              value={detailDesc}
              onChange={(e) => setDetailDesc(e.target.value)}
            />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="edit-status" className="text-xs font-medium text-secondary">
                  Status
                </label>
                <select
                  id="edit-status"
                  disabled={!canChangeStatus}
                  value={detailStatus}
                  onChange={(e) => setDetailStatus(e.target.value as TaskStatus)}
                  className="px-2.5 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary disabled:opacity-50"
                >
                  {COLUMNS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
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
              <Input
                label="Due Date"
                type="date"
                value={detailDue}
                onChange={(e) => setDetailDue(e.target.value)}
              />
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
              {labels.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {labels.map((lb) => {
                    const selected = detailLabels.some(
                      (x) => x.toLowerCase() === lb.name.toLowerCase()
                    );
                    return (
                      <button
                        key={lb.id}
                        type="button"
                        onClick={() => toggleLabelSelection(lb.name, detailLabels, setDetailLabels)}
                        className="px-2.5 py-1 rounded-md text-xs border cursor-pointer flex items-center gap-1.5"
                        style={{
                          borderColor: selected ? lb.color : 'var(--border-subtle)',
                          backgroundColor: selected ? `${lb.color}22` : 'var(--bg-elevated)',
                          color: selected ? lb.color : 'var(--text-secondary)',
                        }}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: lb.color }}
                        />
                        {lb.name}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted">No project labels defined yet.</p>
              )}
            </div>

            <div className="flex items-center justify-between pt-2">
              {canDeleteTasks ? (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => handleDeleteTask(editTask.id)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Task
                </Button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="sm" onClick={() => setEditTask(null)}>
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

      {/* Manage Project Labels Modal */}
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
                setTasks((prev) =>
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
              setTasks((prev) =>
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
