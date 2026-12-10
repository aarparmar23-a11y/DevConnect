import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import gsap from 'gsap';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Folder,
  GitBranch,
  Hash,
  Plus,
  Terminal,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch, getCachedApiData } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useWS } from '../contexts/WebSocketContext';
import { useToast } from '../contexts/ToastContext';
import { ActivityLog } from '../types';
import {
  Avatar,
  Button,
  EmptyState,
  Input,
  Modal,
  SkeletonList,
  Textarea,
} from '../components/ui/Primitives';

function formatRelativeTime(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(isoDate).toLocaleDateString();
}

export function WorkspaceDashboard() {
  const { user } = useAuth();
  const { activeWorkspace, projects, members, refreshProjects, loading } = useWorkspace();
  const { onlineUserIds } = useWS();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const dashRef = useRef<HTMLDivElement>(null);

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
  const [projColor, setProjColor] = useState('#a1a1aa');
  const [creatingProj, setCreatingProj] = useState(false);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'member' | 'admin'>('member');
  const [inviting, setInviting] = useState(false);
  const [createdToken, setCreatedToken] = useState<string | null>(null);

  const [showAllProjects, setShowAllProjects] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);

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

  useEffect(() => {
    if (!activeWorkspace) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: 'power3.out', clearProps: 'transform' } });
      tl.from('.ws-hero', { y: 12, opacity: 0, duration: 0.45 })
        .from('.ws-stat-card', { y: 14, opacity: 0, duration: 0.45, stagger: 0.07 }, '-=0.25')
        .from('.ws-panel', { y: 14, opacity: 0, duration: 0.45, stagger: 0.07 }, '-=0.25');

      // Subtle living pulse on online indicator
      gsap.to('.ws-online-dot', {
        scale: 1.25,
        opacity: 0.55,
        duration: 1.6,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      });

      // Subtle count-up on stat card numbers (reading live target on complete so async data isn't overwritten)
      (dashRef.current?.querySelectorAll<HTMLElement>('.ws-stat-num') ?? []).forEach((el) => {
        const target = Number(el.dataset.target || '0');
        if (target <= 0) return;
        const counter = { val: 0 };
        gsap.to(counter, {
          val: target,
          duration: 0.65,
          ease: 'power2.out',
          onUpdate: () => {
            el.textContent = String(Math.round(counter.val)).padStart(2, '0');
          },
          onComplete: () => {
            el.textContent = String(Number(el.dataset.target || '0')).padStart(2, '0');
          },
        });
      });
    }, dashRef);

    return () => ctx.revert();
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
          body: JSON.stringify({ identifier: inviteEmail.trim(), role: inviteRole }),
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
      <div className="p-6 sm:p-8 max-w-6xl mx-auto">
        <SkeletonList rows={5} />
      </div>
    );
  }

  if (!activeWorkspace) {
    return (
      <div className="p-6 sm:p-8 max-w-4xl mx-auto">
        <EmptyState
          icon={<Folder className="w-5 h-5" />}
          title="No workspace selected"
          description="Create or join a workspace from the sidebar to get started."
        />
      </div>
    );
  }

  const canAdmin =
    activeWorkspace.current_user_role === 'owner' || activeWorkspace.current_user_role === 'admin';
  const visibleProjects = showAllProjects ? projects : projects.slice(0, 4);
  const visibleActivity = showAllActivity ? activity : activity.slice(0, 5);
  const firstName = user?.full_name?.split(' ')[0] || user?.username || 'Developer';

  return (
    <div ref={dashRef} className="px-6 sm:px-10 py-6 sm:py-8 max-w-7xl mx-auto space-y-8">
      {/* Hero Greeting & Actions */}
      <div className="ws-hero flex flex-col sm:flex-row sm:items-end justify-between gap-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs text-secondary">
            <span
              className="w-2 h-2 rounded-full bg-[var(--success)]"
              style={{ boxShadow: '0 0 8px rgba(34, 197, 94, 0.7)' }}
            />
            <span>Welcome back, {firstName}</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-primary">
            {activeWorkspace.name}
          </h1>
          <p className="text-sm text-secondary">
            {activeWorkspace.description || 'Build. Collaborate. Ship.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {canAdmin && (
            <Button variant="secondary" size="md" onClick={() => setInviteOpen(true)}>
              <UserPlus className="w-4 h-4 text-secondary" />
              Invite Member
            </Button>
          )}
          <Button size="md" onClick={() => setNewProjOpen(true)}>
            <Plus className="w-4 h-4" />
            New Project
          </Button>
        </div>
      </div>

      {/* Stat Cards Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="ws-stat-card p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center gap-4">
          <div className="w-11 h-11 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary shrink-0">
            <Folder className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs text-muted">Active Projects</div>
            <div
              className="ws-stat-num text-2xl font-semibold text-primary tabular-nums mt-0.5"
              data-target={projects.length}
            >
              {String(projects.length).padStart(2, '0')}
            </div>
          </div>
        </div>

        <div className="ws-stat-card p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center gap-4">
          <div className="w-11 h-11 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary shrink-0">
            <Users className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs text-muted">Members</div>
            <div
              className="ws-stat-num text-2xl font-semibold text-primary tabular-nums mt-0.5"
              data-target={members.length}
            >
              {String(members.length).padStart(2, '0')}
            </div>
          </div>
        </div>

        <div className="ws-stat-card p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center gap-4">
          <div className="w-11 h-11 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
            <span
              className="ws-online-dot w-2.5 h-2.5 rounded-full bg-[var(--success)]"
              style={{ boxShadow: '0 0 10px rgba(34, 197, 94, 0.8)' }}
            />
          </div>
          <div>
            <div className="text-xs text-muted">Online Now</div>
            <div
              className="ws-stat-num text-2xl font-semibold text-primary tabular-nums mt-0.5"
              data-target={onlineUserIds.size}
            >
              {String(onlineUserIds.size).padStart(2, '0')}
            </div>
          </div>
        </div>
      </div>

      {/* Main 2-Column Content */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* Left Column: Projects + Recent Activity */}
        <div className="md:col-span-7 lg:col-span-8 space-y-7">
          {/* Projects */}
          <section className="ws-panel space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-primary">Projects</h2>
              {projects.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllProjects((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary transition-colors cursor-pointer"
                >
                  {showAllProjects ? 'Show less' : 'View all'}
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>

            {projects.length === 0 ? (
              <EmptyState
                icon={<Folder className="w-4 h-4" />}
                title="No projects in this workspace"
                description="Projects group your channels, Notice Boards, shared files, and GitHub repositories."
                action={
                  <Button size="sm" onClick={() => setNewProjOpen(true)}>
                    <Plus className="w-3.5 h-3.5" /> Create First Project
                  </Button>
                }
              />
            ) : (
              <div className="space-y-3">
                {visibleProjects.map((p) => (
                  <div
                    key={p.id}
                    className="p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors flex items-stretch justify-between gap-4"
                  >
                    <div className="flex items-start gap-4 min-w-0">
                      <Link
                        to={`/app/projects/${p.id}`}
                        className="w-12 h-12 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary hover:text-primary shrink-0 transition-colors"
                      >
                        <Folder className="w-5 h-5" />
                      </Link>
                      <div className="min-w-0 space-y-1">
                        <Link
                          to={`/app/projects/${p.id}`}
                          className="text-sm font-semibold text-primary hover:underline block truncate"
                        >
                          {p.name}
                        </Link>
                        <p className="text-xs text-secondary line-clamp-2">
                          {p.description || 'No project description yet.'}
                        </p>
                        <div className="flex items-center gap-4 pt-1.5 text-xs text-muted tabular-nums">
                          <Link
                            to={`/app/projects/${p.id}/chat`}
                            className="inline-flex items-center gap-1.5 hover:text-primary transition-colors"
                            title="Channels"
                          >
                            <Hash className="w-3 h-3" />
                            {p.channel_count}
                          </Link>
                          <Link
                            to={`/app/projects/${p.id}/tasks`}
                            className="inline-flex items-center gap-1.5 hover:text-primary transition-colors"
                            title="Tasks & Notice Board"
                          >
                            <GitBranch className="w-3 h-3" />
                            {p.task_count}
                          </Link>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col items-end justify-between shrink-0">
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted uppercase">
                        {p.key}
                      </span>
                      <Link
                        to={`/app/projects/${p.id}`}
                        className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary transition-colors"
                      >
                        Open <ArrowRight className="w-3 h-3" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recent Activity */}
          <section className="ws-panel space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-primary">Recent Activity</h2>
              {activity.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllActivity((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary transition-colors cursor-pointer"
                >
                  {showAllActivity ? 'Show less' : 'View all'}
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>

            {actLoading ? (
              <SkeletonList rows={3} />
            ) : activity.length === 0 ? (
              <div className="p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-muted">
                No workspace activity yet.
              </div>
            ) : (
              <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)] overflow-hidden">
                {visibleActivity.map((a) => {
                  const isMember = a.action_type?.includes('member');
                  const isProject = a.action_type?.includes('project');
                  return (
                    <div
                      key={a.id}
                      className="px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-[var(--bg-elevated)]/40 transition-colors"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] shrink-0" />
                        <div className="w-8 h-8 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary shrink-0">
                          {isMember ? (
                            <Users className="w-3.5 h-3.5" />
                          ) : isProject ? (
                            <Folder className="w-3.5 h-3.5" />
                          ) : (
                            <Activity className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-primary truncate">
                            {a.entity_type
                              ? `${a.entity_type.charAt(0).toUpperCase() + a.entity_type.slice(1)} update`
                              : 'Workspace activity'}
                          </div>
                          <div className="text-xs text-secondary truncate">{a.summary}</div>
                        </div>
                      </div>
                      <span className="text-[11px] text-muted tabular-nums shrink-0">
                        {formatRelativeTime(a.created_at)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Team + Quick Actions */}
        <aside className="md:col-span-5 lg:col-span-4 space-y-6">
          {/* Team Card */}
          <section className="ws-panel space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-primary">Team ({members.length})</h2>
              <Link
                to="/app/settings"
                className="text-xs text-secondary hover:text-primary transition-colors"
              >
                Manage
              </Link>
            </div>

            <div className="p-2 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-0.5">
              {members.map((m) => (
                <Link
                  key={m.id}
                  to={`/profile/${encodeURIComponent(m.user.username)}`}
                  className="flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg hover:bg-[var(--bg-elevated)]/60 transition-colors group"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      name={m.user.full_name}
                      avatarUrl={m.user.avatar_url}
                      size="xs"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-primary group-hover:underline truncate">
                        {m.user.full_name}
                      </div>
                      <div className="text-[10px] font-mono text-muted truncate">
                        @{m.user.username}
                      </div>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted shrink-0">
                    {m.role}
                  </span>
                </Link>
              ))}
            </div>
          </section>

          {/* Quick Actions */}
          <section className="ws-panel space-y-3">
            <h2 className="text-sm font-medium text-primary">Quick Actions</h2>
            <div className="space-y-2">
              {projects.length > 0 ? (
                <Link
                  to={`/app/projects/${projects[0].id}`}
                  className="flex items-center justify-between px-4 py-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]/60 transition-colors text-xs text-primary"
                >
                  <span className="flex items-center gap-3">
                    <Terminal className="w-4 h-4 text-secondary" />
                    <span>Open Workspace</span>
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-muted" />
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => setNewProjOpen(true)}
                  className="w-full flex items-center justify-between px-4 py-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]/60 transition-colors text-xs text-primary cursor-pointer"
                >
                  <span className="flex items-center gap-3">
                    <Terminal className="w-4 h-4 text-secondary" />
                    <span>Open Workspace</span>
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-muted" />
                </button>
              )}

              <Link
                to="/#docs"
                className="flex items-center justify-between px-4 py-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]/60 transition-colors text-xs text-primary"
              >
                <span className="flex items-center gap-3">
                  <BookOpen className="w-4 h-4 text-secondary" />
                  <span>Read Docs</span>
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-muted" />
              </Link>
            </div>
          </section>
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
            label="Teammate Username or Email"
            type="text"
            placeholder="@username or dev@company.com"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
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
