import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  FolderOpen,
  GitBranch,
  Hash,
  KanbanSquare,
  Settings,
  Terminal,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useToast } from '../contexts/ToastContext';
import { AIStatus, ActivityLog, Project, ProjectMember } from '../types';
import {
  Avatar,
  Badge,
  Button,
  Input,
  Modal,
  SkeletonList,
  Textarea,
} from '../components/ui/Primitives';

export function ProjectOverview() {
  const { projectId } = useParams<{ projectId: string }>();
  const { members: wsMembers, activeWorkspace, refreshProjects } = useWorkspace();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [project, setProject] = useState<Project | null>(null);
  const [projMembers, setProjMembers] = useState<ProjectMember[]>([]);
  const [activity, setActivity] = useState<ActivityLog[]>([]);
  const [aiStatus, setAiStatus] = useState<AIStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editReadme, setEditReadme] = useState('');
  const [saving, setSaving] = useState(false);

  const [addMemberUserId, setAddMemberUserId] = useState('');
  const [addMemberRole, setAddMemberRole] = useState<'member' | 'lead' | 'viewer'>('member');

  const loadData = async () => {
    if (!projectId) return;
    setLoading(true);
    try {
      const [p, pm, act, ai] = await Promise.all([
        apiFetch<Project>(`/projects/${projectId}`),
        apiFetch<ProjectMember[]>(`/projects/${projectId}/members`),
        apiFetch<ActivityLog[]>(`/projects/${projectId}/activity`),
        apiFetch<AIStatus>('/ai/status').catch(() => null),
      ]);
      setProject(p);
      setProjMembers(pm);
      setActivity(act);
      setAiStatus(ai);
      setEditName(p.name);
      setEditDesc(p.description || '');
      setEditReadme(p.readme || '');
    } catch (err: any) {
      pushToast(err.message || 'Failed to load project', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [projectId]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project) return;
    setSaving(true);
    try {
      const updated = await apiFetch<Project>(`/projects/${project.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName,
          description: editDesc,
          readme: editReadme,
        }),
      });
      setProject(updated);
      await refreshProjects();
      setSettingsOpen(false);
      pushToast('Project settings updated', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Could not update project', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!project || !addMemberUserId) return;
    try {
      await apiFetch(`/projects/${project.id}/members`, {
        method: 'POST',
        body: JSON.stringify({ user_id: addMemberUserId, role: addMemberRole }),
      });
      setAddMemberUserId('');
      await loadData();
      pushToast('Project member updated', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to add member', 'error');
    }
  };

  const handleDeleteProject = async () => {
    if (!project || !window.confirm(`Delete project "${project.name}"? This cannot be undone.`)) return;
    try {
      await apiFetch(`/projects/${project.id}`, { method: 'DELETE' });
      await refreshProjects();
      pushToast('Project deleted', 'success');
      navigate('/app');
    } catch (err: any) {
      pushToast(err.message || 'Failed to delete project', 'error');
    }
  };

  if (loading || !project) {
    return (
      <div className="p-6 max-w-6xl mx-auto">
        <SkeletonList rows={5} />
      </div>
    );
  }

  const nonMembers = wsMembers.filter(
    (wm) => !projMembers.some((pm) => pm.user_id === wm.user_id)
  );
  const isWsAdmin =
    activeWorkspace?.current_user_role === 'owner' || activeWorkspace?.current_user_role === 'admin';

  return (
    <div className="p-5 md:p-7 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-[var(--border-subtle)]">
        <div className="flex items-start gap-3">
          <div
            className="w-9 h-9 rounded-[3px] flex items-center justify-center text-white font-mono font-semibold text-xs shrink-0 mt-0.5"
            style={{ backgroundColor: project.color }}
          >
            {project.key}
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight text-primary">{project.name}</h1>
              <Badge tone="success" className="uppercase">
                {project.status}
              </Badge>
            </div>
            <p className="text-xs text-secondary mt-1">
              {project.description || 'No project description provided.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setSettingsOpen(true)}>
            <Settings className="w-3.5 h-3.5" />
            Project Settings
          </Button>
          {isWsAdmin && (
            <Button variant="danger" size="sm" onClick={handleDeleteProject}>
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </Button>
          )}
        </div>
      </div>

      {/* Exposed Hairline Module Matrix */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-t border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <Link
          to={`/app/projects/${project.id}/chat`}
          className="p-4 border-r border-b border-[var(--border-subtle)] hover:bg-[var(--bg-canvas)] transition-colors flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-muted">
            <Hash className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span className="text-[10px] font-mono tabular-nums">{project.channel_count} CH</span>
          </div>
          <div>
            <div className="text-[13px] font-semibold text-primary">Channels & Chat</div>
            <div className="text-[11px] text-secondary">Real-time messaging</div>
          </div>
        </Link>

        <Link
          to={`/app/projects/${project.id}/tasks`}
          className="p-4 border-r border-b border-[var(--border-subtle)] hover:bg-[var(--bg-canvas)] transition-colors flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-muted">
            <KanbanSquare className="w-3.5 h-3.5 text-primary" />
            <span className="text-[10px] font-mono tabular-nums">{project.task_count} TASKS</span>
          </div>
          <div>
            <div className="text-[13px] font-semibold text-primary">Kanban Board</div>
            <div className="text-[11px] text-secondary">5-stage execution</div>
          </div>
        </Link>

        <Link
          to={`/app/projects/${project.id}/files`}
          className="p-4 border-r border-b border-[var(--border-subtle)] hover:bg-[var(--bg-canvas)] transition-colors flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-muted">
            <FolderOpen className="w-3.5 h-3.5 text-primary" />
            <span className="text-[10px] font-mono">DRIVE</span>
          </div>
          <div>
            <div className="text-[13px] font-semibold text-primary">Shared Drive</div>
            <div className="text-[11px] text-secondary">Docs, specs & assets</div>
          </div>
        </Link>

        <Link
          to={`/app/projects/${project.id}/github`}
          className="p-4 border-r border-b border-[var(--border-subtle)] hover:bg-[var(--bg-canvas)] transition-colors flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-muted">
            <GitBranch className="w-3.5 h-3.5 text-primary" />
            <span className="text-[10px] font-mono">SYNC</span>
          </div>
          <div>
            <div className="text-[13px] font-semibold text-primary">GitHub</div>
            <div className="text-[11px] text-secondary">Branches, PRs & issues</div>
          </div>
        </Link>
      </div>

      {/* Main Split */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* README */}
        <section className="lg:col-span-2 space-y-5">
          <div className="surface-card rounded-[3px] p-5">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--border-subtle)]">
              <h2 className="kicker">README.md</h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="text-[11px] font-mono text-[var(--accent)] hover:underline cursor-pointer"
              >
                Edit README
              </button>
            </div>
            <pre className="whitespace-pre-wrap font-sans text-sm text-secondary leading-relaxed">
              {project.readme || 'No README content yet. Click "Edit README" to document this project.'}
            </pre>
          </div>

          {/* Local LLM Module Spec */}
          <div className="surface-card rounded-[3px] p-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                Local Ollama Runtime
              </div>
              <Badge tone={aiStatus?.connected ? 'success' : 'neutral'}>
                {aiStatus?.connected ? 'Connected' : 'Standby'}
              </Badge>
            </div>
            <p className="text-xs text-secondary leading-relaxed">
              {aiStatus?.message ||
                'Prepared for local Ollama integration (document summarisation, semantic search, and project briefs).'}
            </p>
            <div className="text-[11px] text-muted font-mono">
              Endpoint: {aiStatus?.base_url || 'Not configured'} · Model:{' '}
              {aiStatus?.model || 'llama3.1'}
            </div>
          </div>
        </section>

        {/* Right Panel: Members & Activity */}
        <aside className="space-y-5">
          <div className="surface-card rounded-[3px] p-4 space-y-3">
            <h2 className="kicker flex items-center gap-1.5 border-b border-[var(--border-subtle)] pb-2.5">
              <Users className="w-3.5 h-3.5" />
              Project Members ({projMembers.length})
            </h2>
            <div className="space-y-2.5">
              {projMembers.map((pm) => (
                <div key={pm.id} className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Avatar name={pm.user.full_name} avatarUrl={pm.user.avatar_url} size="sm" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-primary truncate">
                        {pm.user.full_name}
                      </div>
                      <div className="text-[10px] font-mono text-muted truncate">@{pm.user.username}</div>
                    </div>
                  </div>
                  <Badge className="uppercase">{pm.role}</Badge>
                </div>
              ))}
            </div>

            {nonMembers.length > 0 && (
              <form
                onSubmit={handleAddMember}
                className="pt-3 border-t border-[var(--border-subtle)] flex items-center gap-2"
              >
                <select
                  aria-label="Select workspace member to add"
                  value={addMemberUserId}
                  onChange={(e) => setAddMemberUserId(e.target.value)}
                  className="flex-1 min-w-0 px-2 py-1.5 text-xs rounded-[3px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                >
                  <option value="">Add member…</option>
                  {nonMembers.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.user.full_name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Member role"
                  value={addMemberRole}
                  onChange={(e) => setAddMemberRole(e.target.value as any)}
                  className="px-2 py-1.5 text-xs rounded-[3px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                >
                  <option value="member">Member</option>
                  <option value="lead">Lead</option>
                  <option value="viewer">Viewer</option>
                </select>
                <Button type="submit" size="sm" disabled={!addMemberUserId}>
                  <UserPlus className="w-3.5 h-3.5" />
                </Button>
              </form>
            )}
          </div>

          <div className="surface-card rounded-[3px] p-4 space-y-3">
            <h2 className="kicker flex items-center gap-1.5 border-b border-[var(--border-subtle)] pb-2.5">
              <Activity className="w-3.5 h-3.5" />
              Project Feed
            </h2>
            {activity.length === 0 ? (
              <p className="text-xs text-muted">No recent project activity.</p>
            ) : (
              <div className="space-y-2.5">
                {activity.slice(0, 10).map((a) => (
                  <div key={a.id} className="text-xs border-l border-[var(--border-strong)] pl-2.5">
                    <p className="text-primary leading-snug">{a.summary}</p>
                    <span className="text-[10px] font-mono text-muted tabular-nums">
                      {new Date(a.created_at).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* Settings Modal */}
      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Project Settings"
        wide
      >
        <form onSubmit={handleSaveSettings} className="space-y-4">
          <Input
            label="Project Name"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            required
          />
          <Textarea
            label="Description"
            rows={2}
            value={editDesc}
            onChange={(e) => setEditDesc(e.target.value)}
          />
          <Textarea
            label="README (Markdown)"
            rows={8}
            value={editReadme}
            onChange={(e) => setEditReadme(e.target.value)}
            className="font-mono text-xs"
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSettingsOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save Changes
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
