import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  Calendar,
  FolderKanban,
  Hash,
  Plus,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch, getCachedApiData } from '../api/client';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useWS } from '../contexts/WebSocketContext';
import { useToast } from '../contexts/ToastContext';
import { ActivityLog } from '../types';
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  Input,
  Modal,
  SkeletonList,
  Textarea,
} from '../components/ui/Primitives';

export function WorkspaceDashboard() {
  const { activeWorkspace, projects, members, refreshProjects, loading } = useWorkspace();
  const { onlineUserIds, getUserPresence } = useWS();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [activity, setActivity] = useState<ActivityLog[]>(() =>
    activeWorkspace
      ? getCachedApiData<ActivityLog[]>(`/workspaces/${activeWorkspace.id}/activity`) ?? []
      : []
  );
  const [actLoading, setActLoading] = useState(false);

  const [newProjOpen, setNewProjOpen] = useState(false);
  const [projName, setProjName] = useState('');
  const [projKey, setProjKey] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projColor, setProjColor] = useState('#1a56a8');
  const [creatingProj, setCreatingProj] = useState(false);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'member' | 'admin'>('member');
  const [inviting, setInviting] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);

  useEffect(() => {
    if (!activeWorkspace) return;
    const path = `/workspaces/${activeWorkspace.id}/activity`;
    const cached = getCachedApiData<ActivityLog[]>(path);
    if (cached) {
      setActivity(cached);
      setActLoading(false);
    } else {
      setActLoading(true);
    }
    apiFetch<ActivityLog[]>(path)
      .then(setActivity)
      .catch(() => {})
      .finally(() => setActLoading(false));
  }, [activeWorkspace?.id]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace) return;
    setCreatingProj(true);
    try {
      const created = await apiFetch<{ id: string; name: string }>(
        `/workspaces/${activeWorkspace.id}/projects`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: projName,
            key: projKey.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12),
            description: projDesc,
            color: projColor,
          }),
        }
      );
      await refreshProjects();
      setNewProjOpen(false);
      setProjName('');
      setProjKey('');
      setProjDesc('');
      pushToast(`Created project ${created.name}`, 'success');
      navigate(`/app/projects/${created.id}`);
    } catch (err: any) {
      pushToast(err.message || 'Could not create project', 'error');
    } finally {
      setCreatingProj(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace) return;
    setInviting(true);
    try {
      const res = await apiFetch<{ token: string; email: string }>(
        `/workspaces/${activeWorkspace.id}/invitations`,
        {
          method: 'POST',
          body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
        }
      );
      setCreatedToken(res.token);
      setInviteEmail('');
      pushToast(`Invitation created for ${res.email}`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to send invitation', 'error');
    } finally {
      setInviting(false);
    }
  };

  if (loading && !activeWorkspace) {
    return (
      <div className="p-6 max-w-6xl mx-auto">
        <SkeletonList rows={5} />
      </div>
    );
  }

  if (!activeWorkspace) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <EmptyState
          icon={<FolderKanban className="w-5 h-5" />}
          title="No workspace selected"
          description="Create or join a workspace from the sidebar to get started."
        />
      </div>
    );
  }

  const canAdmin =
    activeWorkspace.current_user_role === 'owner' || activeWorkspace.current_user_role === 'admin';

  return (
    <div className="p-5 md:p-7 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-[var(--border-subtle)]">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <span className="kicker">Workspace</span>
            <Badge tone="accent" className="uppercase">
              {activeWorkspace.current_user_role}
            </Badge>
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-primary">
            {activeWorkspace.name}
          </h1>
          <p className="text-xs text-secondary mt-0.5">
            {activeWorkspace.description || 'Engineering collaboration workspace'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canAdmin && (
            <Button variant="secondary" size="sm" onClick={() => setInviteOpen(true)}>
              <UserPlus className="w-3.5 h-3.5" />
              Invite Member
            </Button>
          )}
          <Button size="sm" onClick={() => setNewProjOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            New Project
          </Button>
        </div>
      </div>

      {/* Hairline Telemetry Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 border border-[var(--border-subtle)] bg-[var(--bg-surface)] rounded-[3px] divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-subtle)]">
        <div className="px-4 py-3 flex items-baseline justify-between">
          <span className="kicker">Active Projects</span>
          <span className="text-xl font-mono font-semibold text-primary tabular-nums">
            {String(projects.length).padStart(2, '0')}
          </span>
        </div>
        <div className="px-4 py-3 flex items-baseline justify-between">
          <span className="kicker">Members</span>
          <span className="text-xl font-mono font-semibold text-primary tabular-nums">
            {String(members.length).padStart(2, '0')}
          </span>
        </div>
        <div className="px-4 py-3 flex items-baseline justify-between">
          <span className="kicker">Online Now</span>
          <span className="text-xl font-mono font-semibold text-[var(--success)] tabular-nums">
            {String(onlineUserIds.size).padStart(2, '0')}
          </span>
        </div>
      </div>

      {/* Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Projects */}
        <section className="lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="kicker">Projects</h2>
            <span className="text-[11px] font-mono text-muted tabular-nums">
              {projects.length} total
            </span>
          </div>

          {projects.length === 0 ? (
            <EmptyState
              icon={<FolderKanban className="w-4 h-4" />}
              title="No projects in this workspace"
              description="Projects group your channels, Notice Boards, shared files, and GitHub repositories."
              action={
                <Button size="sm" onClick={() => setNewProjOpen(true)}>
                  <Plus className="w-3.5 h-3.5" /> Create First Project
                </Button>
              }
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 border-t border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="p-4 border-r border-b border-[var(--border-subtle)] hover:bg-[var(--bg-canvas)] transition-colors flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <Link
                        to={`/app/projects/${p.id}`}
                        className="flex items-center gap-2 font-semibold text-sm text-primary hover:text-[var(--accent)] truncate"
                      >
                        <span
                          className="w-2 h-2 rounded-[1px] shrink-0"
                          style={{ backgroundColor: p.color }}
                        />
                        <span className="truncate">{p.name}</span>
                      </Link>
                      <Badge>{p.key}</Badge>
                    </div>
                    <p className="text-xs text-secondary line-clamp-2 leading-relaxed">
                      {p.description || 'No project description yet.'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-2.5 border-t border-[var(--border-subtle)] text-[11px] font-mono text-muted tabular-nums">
                    <div className="flex items-center gap-3">
                      <Link
                        to={`/app/projects/${p.id}/chat`}
                        className="inline-flex items-center gap-1 hover:text-primary"
                      >
                        <Hash className="w-3 h-3" />
                        {p.channel_count}
                      </Link>
                      <Link
                        to={`/app/projects/${p.id}/tasks`}
                        className="inline-flex items-center gap-1 hover:text-primary"
                        title="Notice Board"
                      >
                        <Calendar className="w-3 h-3" />
                        {p.task_count}
                      </Link>
                    </div>
                    <Link
                      to={`/app/projects/${p.id}`}
                      className="text-[var(--accent)] hover:underline"
                    >
                      Open →
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Right Panel: Members + Activity */}
        <aside className="space-y-5">
          <div className="surface-card rounded-[3px] p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
              <h2 className="kicker flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />
                Team ({members.length})
              </h2>
              <Link to="/app/settings" className="text-[11px] font-mono text-[var(--accent)] hover:underline">
                Manage
              </Link>
            </div>
            <div className="space-y-2.5">
              {members.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      name={m.user.full_name}
                      avatarUrl={m.user.avatar_url}
                      size="sm"
                      presence={getUserPresence(m.user_id, m.user.presence_status)}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-primary truncate">
                        {m.user.full_name}
                      </div>
                      <div className="text-[10px] font-mono text-muted truncate">
                        {m.user.role_title || `@${m.user.username}`}
                      </div>
                    </div>
                  </div>
                  <Badge className="uppercase">{m.role}</Badge>
                </div>
              ))}
            </div>
          </div>

          <div className="surface-card rounded-[3px] p-4 space-y-3">
            <h2 className="kicker flex items-center gap-1.5 border-b border-[var(--border-subtle)] pb-2.5">
              <Activity className="w-3.5 h-3.5" />
              Activity Log
            </h2>
            {actLoading ? (
              <SkeletonList rows={3} />
            ) : activity.length === 0 ? (
              <p className="text-xs text-muted">No workspace activity yet.</p>
            ) : (
              <div className="space-y-2.5">
                {activity.slice(0, 8).map((a) => (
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

      {/* Create Project Modal */}
      <Modal open={newProjOpen} onClose={() => setNewProjOpen(false)} title="Create Project">
        <form onSubmit={handleCreateProject} className="space-y-4">
          <Input
            label="Project Name"
            placeholder="e.g., Auth Service"
            value={projName}
            onChange={(e) => {
              setProjName(e.target.value);
              if (!projKey) {
                setProjKey(
                  e.target.value
                    .toUpperCase()
                    .replace(/[^A-Z0-9]/g, '')
                    .slice(0, 5)
                );
              }
            }}
            required
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Key"
              value={projKey}
              onChange={(e) => setProjKey(e.target.value.toUpperCase())}
              maxLength={12}
              required
            />
            <div className="flex flex-col gap-1.5">
              <label htmlFor="proj-color" className="text-xs font-medium text-secondary">
                Color
              </label>
              <input
                id="proj-color"
                type="color"
                value={projColor}
                onChange={(e) => setProjColor(e.target.value)}
                className="h-[38px] w-full rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-1 cursor-pointer"
              />
            </div>
          </div>
          <Textarea
            label="Description"
            rows={3}
            value={projDesc}
            onChange={(e) => setProjDesc(e.target.value)}
            placeholder="Describe project objectives..."
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setNewProjOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={creatingProj}>
              Create Project
            </Button>
          </div>
        </form>
      </Modal>

      {/* Invite Member Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => {
          setInviteOpen(false);
          setCreatedToken(null);
        }}
        title={`Invite to ${activeWorkspace.name}`}
      >
        <form onSubmit={handleInvite} className="space-y-4">
          <Input
            label="Colleague Email"
            type="email"
            placeholder="dev@company.com"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            required
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="invite-role" className="text-xs font-medium text-secondary">
              Role
            </label>
            <select
              id="invite-role"
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as 'member' | 'admin')}
              className="px-3 py-2 text-sm rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
            >
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
          </div>

          {createdToken && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs space-y-1">
              <div className="font-semibold text-emerald-400">Invitation Link Ready</div>
              <p className="text-secondary">
                Share this invite path with your teammate (or they can accept it from their sidebar):
              </p>
              <code className="block p-2 rounded bg-[var(--bg-canvas)] text-[11px] break-all">
                {window.location.origin}/invite/{createdToken}
              </code>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setInviteOpen(false);
                setCreatedToken(null);
              }}
            >
              Close
            </Button>
            <Button type="submit" loading={inviting}>
              Send Invitation
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
