import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Calendar,
  MessageSquare,
  Plus,
  Search,
  Tag,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useToast } from '../contexts/ToastContext';
import { TaskComment, TaskItem, TaskLabel, TaskPriority, TaskStatus } from '../types';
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
  { id: 'backlog', label: 'Backlog', dot: 'bg-[var(--text-muted)]' },
  { id: 'todo', label: 'To Do', dot: 'bg-[var(--text-secondary)]' },
  { id: 'in_progress', label: 'In Progress', dot: 'bg-[var(--warning)]' },
  { id: 'review', label: 'Review', dot: 'bg-[var(--accent)]' },
  { id: 'done', label: 'Done', dot: 'bg-[var(--success)]' },
];

const PRIORITY_TONE: Record<TaskPriority, 'neutral' | 'accent' | 'warning' | 'danger'> = {
  low: 'neutral',
  medium: 'accent',
  high: 'warning',
  urgent: 'danger',
};

export function KanbanPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const { members } = useWorkspace();
  const { pushToast } = useToast();

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [labels, setLabels] = useState<TaskLabel[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');

  const [dragTaskId, setDragTaskId] = useState<string | null>(null);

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

  // Detail Modal
  const [activeTask, setActiveTask] = useState<TaskItem | null>(null);
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [commentText, setCommentText] = useState('');
  const [detailTitle, setDetailTitle] = useState('');
  const [detailDesc, setDetailDesc] = useState('');
  const [detailStatus, setDetailStatus] = useState<TaskStatus>('backlog');
  const [detailPriority, setDetailPriority] = useState<TaskPriority>('medium');
  const [detailAssignee, setDetailAssignee] = useState('');
  const [detailDue, setDetailDue] = useState('');
  const [detailLabels, setDetailLabels] = useState<string[]>([]);

  const loadBoard = async () => {
    if (!projectId) return;
    setLoading(true);
    try {
      const [tList, lList] = await Promise.all([
        apiFetch<TaskItem[]>(`/projects/${projectId}/tasks`),
        apiFetch<TaskLabel[]>(`/projects/${projectId}/labels`),
      ]);
      setTasks(tList);
      setLabels(lList);
    } catch (err: any) {
      pushToast(err.message || 'Failed to load Kanban board', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBoard();
  }, [projectId]);

  const openTaskDetail = async (t: TaskItem) => {
    setActiveTask(t);
    setDetailTitle(t.title);
    setDetailDesc(t.description || '');
    setDetailStatus(t.status);
    setDetailPriority(t.priority);
    setDetailAssignee(t.assignee_id || '');
    setDetailDue(t.due_date ? t.due_date.slice(0, 10) : '');
    setDetailLabels(t.labels || []);
    try {
      const list = await apiFetch<TaskComment[]>(`/tasks/${t.id}/comments`);
      setComments(list);
    } catch {
      setComments([]);
    }
  };

  const handleMoveTask = async (taskId: string, targetStatus: TaskStatus) => {
    const existing = tasks.find((t) => t.id === taskId);
    if (!existing || existing.status === targetStatus) return;

    setTasks((prev) =>
      prev.map((t) => (t.id === taskId ? { ...t, status: targetStatus } : t))
    );
    try {
      const updated = await apiFetch<TaskItem>(`/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: targetStatus }),
      });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err: any) {
      pushToast(err.message || 'Failed to move task', 'error');
      loadBoard();
    }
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
      setTasks((prev) => [created, ...prev]);
      setCreateOpen(false);
      setNewTitle('');
      setNewDesc('');
      setNewLabels([]);
      setNewDueDate('');
      pushToast('Task created', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to create task', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveDetail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTask) return;
    try {
      const updated = await apiFetch<TaskItem>(`/tasks/${activeTask.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: detailTitle,
          description: detailDesc,
          status: detailStatus,
          priority: detailPriority,
          assignee_id: detailAssignee || null,
          due_date: detailDue ? new Date(detailDue).toISOString() : null,
          labels: detailLabels,
        }),
      });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setActiveTask(updated);
      pushToast('Task updated', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to update task', 'error');
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    if (!window.confirm('Delete this task?')) return;
    try {
      await apiFetch(`/tasks/${taskId}`, { method: 'DELETE' });
      setTasks((prev) => prev.filter((t) => t.id !== taskId));
      setActiveTask(null);
      pushToast('Task deleted', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to delete task', 'error');
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTask || !commentText.trim()) return;
    try {
      const c = await apiFetch<TaskComment>(`/tasks/${activeTask.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content: commentText }),
      });
      setComments((prev) => [...prev, c]);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === activeTask.id ? { ...t, comment_count: t.comment_count + 1 } : t
        )
      );
      setCommentText('');
    } catch (err: any) {
      pushToast(err.message || 'Could not post comment', 'error');
    }
  };

  const filteredTasks = tasks.filter((t) => {
    if (priorityFilter && t.priority !== priorityFilter) return false;
    if (search.trim() && !t.title.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const toggleLabelSelection = (
    name: string,
    current: string[],
    setter: React.Dispatch<React.SetStateAction<string[]>>
  ) => {
    setter(current.includes(name) ? current.filter((x) => x !== name) : [...current, name]);
  };

  return (
    <div className="h-full flex flex-col p-5 md:p-6 gap-4 overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 shrink-0 pb-3 border-b border-[var(--border-subtle)]">
        <div>
          <div className="kicker mb-1">Execution</div>
          <h1 className="text-xl font-semibold tracking-tight text-primary">Kanban Board</h1>
          <p className="text-xs text-secondary mt-0.5">
            Drag tasks across stages or open any item to reassign, label, and comment.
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
            <option value="urgent">Urgent</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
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
        </div>
      </div>

      {loading ? (
        <SkeletonList rows={5} />
      ) : (
        <div className="flex-1 min-h-0 overflow-x-auto pb-2">
          <div className="grid grid-cols-5 min-w-[1040px] h-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-x divide-[var(--border-subtle)] rounded-[3px]">
            {COLUMNS.map((col) => {
              const colTasks = filteredTasks.filter((t) => t.status === col.id);
              return (
                <section
                  key={col.id}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragTaskId) {
                      handleMoveTask(dragTaskId, col.id);
                      setDragTaskId(null);
                    }
                  }}
                  className="flex flex-col min-h-[380px] max-h-full"
                >
                  <div className="px-3.5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-2">
                      <span className={`w-1.5 h-1.5 rounded-full ${col.dot}`} />
                      <h2 className="kicker text-primary">{col.label}</h2>
                      <span className="text-[10px] font-mono text-muted tabular-nums">
                        {String(colTasks.length).padStart(2, '0')}
                      </span>
                    </div>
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
                  </div>

                  <div className="flex-1 overflow-y-auto p-2.5 space-y-2 scroll-region bg-[var(--bg-canvas)]">
                    {colTasks.map((t) => (
                      <div
                        key={t.id}
                        draggable
                        onDragStart={() => setDragTaskId(t.id)}
                        onDragEnd={() => setDragTaskId(null)}
                        className="p-3 rounded-[3px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors space-y-2 cursor-grab active:cursor-grabbing"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => openTaskDetail(t)}
                            className="text-left text-xs font-semibold text-primary hover:text-[var(--accent)] leading-snug cursor-pointer"
                          >
                            {t.title}
                          </button>
                          <Badge tone={PRIORITY_TONE[t.priority]} className="uppercase shrink-0">
                            {t.priority}
                          </Badge>
                        </div>

                        {t.labels.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {t.labels.map((lb) => (
                              <span
                                key={lb}
                                className="px-1.5 py-0.5 text-[10px] font-mono rounded-[2px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-secondary"
                              >
                                {lb}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-1 text-[10px] font-mono text-muted tabular-nums">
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
                            />
                          ) : (
                            <span className="text-[10px]">—</span>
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
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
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
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.user.full_name}
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Due Date"
              type="date"
              value={newDueDate}
              onChange={(e) => setNewDueDate(e.target.value)}
            />
          </div>

          {labels.length > 0 && (
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-secondary">Labels</span>
              <div className="flex flex-wrap gap-1.5">
                {labels.map((lb) => {
                  const selected = newLabels.includes(lb.name);
                  return (
                    <button
                      key={lb.id}
                      type="button"
                      onClick={() => toggleLabelSelection(lb.name, newLabels, setNewLabels)}
                      className={`px-2.5 py-1 rounded-md text-xs border cursor-pointer ${
                        selected
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-primary font-medium'
                          : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-secondary'
                      }`}
                    >
                      {lb.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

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

      {/* Task Detail Modal */}
      <Modal
        open={Boolean(activeTask)}
        onClose={() => setActiveTask(null)}
        title="Task Details"
        wide
      >
        {activeTask && (
          <div className="space-y-6">
            <form onSubmit={handleSaveDetail} className="space-y-4">
              <Input
                label="Title"
                value={detailTitle}
                onChange={(e) => setDetailTitle(e.target.value)}
                required
              />
              <Textarea
                label="Description"
                rows={3}
                value={detailDesc}
                onChange={(e) => setDetailDesc(e.target.value)}
              />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="det-status" className="text-xs font-medium text-secondary">
                    Column
                  </label>
                  <select
                    id="det-status"
                    value={detailStatus}
                    onChange={(e) => setDetailStatus(e.target.value as TaskStatus)}
                    className="px-2.5 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                  >
                    {COLUMNS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="det-prio" className="text-xs font-medium text-secondary">
                    Priority
                  </label>
                  <select
                    id="det-prio"
                    value={detailPriority}
                    onChange={(e) => setDetailPriority(e.target.value as TaskPriority)}
                    className="px-2.5 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="det-assignee" className="text-xs font-medium text-secondary">
                    Assignee
                  </label>
                  <select
                    id="det-assignee"
                    value={detailAssignee}
                    onChange={(e) => setDetailAssignee(e.target.value)}
                    className="px-2.5 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                  >
                    <option value="">Unassigned</option>
                    {members.map((m) => (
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

              {labels.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-muted mr-1" />
                  {labels.map((lb) => {
                    const selected = detailLabels.includes(lb.name);
                    return (
                      <button
                        key={lb.id}
                        type="button"
                        onClick={() => toggleLabelSelection(lb.name, detailLabels, setDetailLabels)}
                        className={`px-2 py-0.5 rounded text-xs border cursor-pointer ${
                          selected
                            ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-primary font-medium'
                            : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-secondary'
                        }`}
                      >
                        {lb.name}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => handleDeleteTask(activeTask.id)}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Task
                </Button>
                <Button type="submit" size="sm">
                  Save Changes
                </Button>
              </div>
            </form>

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
                    <p className="text-secondary">{c.content}</p>
                  </div>
                ))}
              </div>
              <form onSubmit={handleAddComment} className="flex gap-2">
                <input
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Write a comment..."
                  aria-label="Task comment"
                  className="flex-1 px-3 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                />
                <Button type="submit" size="sm">
                  Post
                </Button>
              </form>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
