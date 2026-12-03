import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  FolderOpen,
  GitBranch,
  Hash,
  KanbanSquare,
  Settings,
  Sparkles,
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
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className="w-11 h-11 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0 mt-0.5"
            style={{ backgroundColor: project.color }}
          >
            {project.key}
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-bold text-primary">{project.name}</h1>
              <Badge tone="success" className="capitalize">
                {project.status}
              </Badge>
            </div>
            <p className="text-sm text-secondary mt-1">
              {project.description || 'No project description provided.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => setSettingsOpen(true)}>
            <Settings className="w-4 h-4" />
            Project Settings
          </Button>
          {isWsAdmin && (
            <Button variant="danger" onClick={handleDeleteProject}>
              <Trash2 className="w-4 h-4" />
              Delete
            </Button>
          )}
        </div>
      </div>

      {/* Quick Module Launchers */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Link
          to={`/app/projects/${project.id}/chat`}
          className="surface-card rounded-xl p-4 hover:border-[var(--accent)] transition-colors flex items-center gap-3"
        >
          <div className="w-9 h-9 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center">
            <Hash className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-primary">Channels & Chat</div>
            <div className="text-xs text-muted">{project.channel_count} channels</div>
          </div>
        </Link>

        <Link
          to={`/app/projects/${project.id}/tasks`}
          className="surface-card rounded-xl p-4 hover:border-[var(--accent)] transition-colors flex items-center gap-3"
        >
          <div className="w-9 h-9 rounded-lg bg-emerald-500/12 text-emerald-400 flex items-center justify-center">
            <KanbanSquare className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-primary">Kanban Board</div>
            <div className="text-xs text-muted">{project.task_count} tracked tasks</div>
          </div>
        </Link>

        <Link
          to={`/app/projects/${project.id}/files`}
          className="surface-card rounded-xl p-4 hover:border-[var(--accent)] transition-colors flex items-center gap-3"
        >
          <div className="w-9 h-9 rounded-lg bg-amber-500/12 text-amber-400 flex items-center justify-center">
            <FolderOpen className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-primary">Shared Drive</div>
            <div className="text-xs text-muted">Docs, specs & assets</div>
          </div>
        </Link>

        <Link
          to={`/app/projects/${project.id}/github`}
          className="surface-card rounded-xl p-4 hover:border-[var(--accent)] transition-colors flex items-center gap-3"
        >
          <div className="w-9 h-9 rounded-lg bg-purple-500/12 text-purple-400 flex items-center justify-center">
            <GitBranch className="w-4 h-4" />
          </div>
          <div>
            <div className="text-sm font-semibold text-primary">GitHub Integration</div>
            <div className="text-xs text-muted">Branches, PRs & issues</div>
          </div>
        </Link>
      </div>

      {/* Main Split */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* README */}
        <section className="lg:col-span-2 space-y-5">
          <div className="surface-card rounded-xl p-5">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--border-subtle)]">
              <h2 className="text-sm font-semibold text-primary">README.md</h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="text-xs text-[var(--accent)] hover:underline cursor-pointer"
              >
                Edit README
              </button>
            </div>
            <pre className="whitespace-pre-wrap font-sans text-sm text-secondary leading-relaxed">
              {project.readme || 'No README content yet. Click "Edit README" to document this project.'}
            </pre>
          </div>

          {/* AI Readiness Card */}
          <div className="surface-card rounded-xl p-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                <Sparkles className="w-4 h-4 text-[var(--accent)]" />
                AI Assistant Module (Ollama-Ready)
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
        <aside className="space-y-6">
          <div className="surface-card rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-semibold text-primary flex items-center gap-1.5">
              <Users className="w-4 h-4 text-secondary" />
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
                      <div className="text-[11px] text-muted truncate">@{pm.user.username}</div>
                    </div>
                  </div>
                  <Badge className="capitalize">{pm.role}</Badge>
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
                  className="flex-1 min-w-0 px-2 py-1.5 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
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
                  className="px-2 py-1.5 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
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

          <div className="surface-card rounded-xl p-4 space-y-3">
            <h2 className="text-sm font-semibold text-primary flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-secondary" />
              Project Feed
            </h2>
            {activity.length === 0 ? (
              <p className="text-xs text-muted">No recent project activity.</p>
            ) : (
              <div className="space-y-3">
                {activity.slice(0, 10).map((a) => (
                  <div key={a.id} className="text-xs border-l-2 border-[var(--border-strong)] pl-2.5">
                    <p className="text-primary leading-snug">{a.summary}</p>
                    <span className="text-[11px] text-muted">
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
