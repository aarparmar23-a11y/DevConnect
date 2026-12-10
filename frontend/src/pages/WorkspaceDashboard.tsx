import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import gsap from 'gsap';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  Folder,
  GitBranch,
  Hash,
  Lock,
  Mail,
  Plus,
  Share2,
  Terminal,
  X,
} from 'lucide-react';
import { apiFetch, getCachedApiData } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useToast } from '../contexts/ToastContext';
import { ActivityLog, Project, ProjectInvitation } from '../types';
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
  const {
    activeWorkspace,
    projects,
    sharedProjects,
    pendingProjectInvites,
    refreshProjects,
    refreshSharedProjects,
    refreshProjectInvites,
    loading,
  } = useWorkspace();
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
  const [actingInviteId, setActingInviteId] = useState<string | null>(null);

  const [showAllProjects, setShowAllProjects] = useState(false);
  const [showAllShared, setShowAllShared] = useState(false);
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

  const handleAcceptInvite = async (inv: ProjectInvitation) => {
    setActingInviteId(inv.id);
    try {
      await apiFetch(`/project-invitations/${inv.token}/accept`, { method: 'POST' });
      await Promise.all([refreshSharedProjects(), refreshProjectInvites(true)]);
      window.dispatchEvent(new Event('devspace:invitations-changed'));
      pushToast(`Joined ${inv.project_name || 'project'} as ${inv.role_name}`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Could not accept invitation', 'error');
    } finally {
      setActingInviteId(null);
    }
  };

  const handleRejectInvite = async (inv: ProjectInvitation) => {
    setActingInviteId(inv.id);
    try {
      await apiFetch(`/project-invitations/${inv.token}/reject`, { method: 'POST' });
      await refreshProjectInvites(true);
      window.dispatchEvent(new Event('devspace:invitations-changed'));
      pushToast('Invitation rejected', 'info');
    } catch (err: any) {
      pushToast(err.message || 'Could not reject invitation', 'error');
    } finally {
      setActingInviteId(null);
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
          description="Create your private workspace from the sidebar to get started."
        />
      </div>
    );
  }

  const visibleProjects = showAllProjects ? projects : projects.slice(0, 4);
  const visibleShared = showAllShared ? sharedProjects : sharedProjects.slice(0, 4);
  const visibleActivity = showAllActivity ? activity : activity.slice(0, 5);
  const firstName = user?.full_name?.split(' ')[0] || user?.username || 'Developer';

  const renderProjectCard = (p: Project) => (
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
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/app/projects/${p.id}`}
              className="text-sm font-semibold text-primary hover:underline truncate"
            >
              {p.name}
            </Link>
            {p.current_user_role_name && (
              <span
                className="px-1.5 py-0.5 text-[10px] font-mono font-medium rounded-[2px] border bg-[var(--bg-elevated)] text-primary"
                style={{ borderColor: p.current_user_role_color || 'var(--border-strong)' }}
              >
                {p.current_user_role_name}
              </span>
            )}
          </div>
          <p className="text-xs text-secondary line-clamp-2">
            {p.description || 'No project description yet.'}
          </p>
          <div className="flex flex-wrap items-center gap-4 pt-1.5 text-xs text-muted tabular-nums">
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
            {p.is_shared && p.owner_name && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-secondary">
                <Avatar
                  name={p.owner_name}
                  avatarUrl={p.owner_avatar_url}
                  size="xs"
                />
                <span>
                  Owner: <strong className="font-medium text-primary">{p.owner_name}</strong>
                  {p.owner_username ? ` (@${p.owner_username})` : ''}
                </span>
              </span>
            )}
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
  );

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
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] text-muted">
              <Lock className="w-2.5 h-2.5" />
              Private Workspace
            </span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-primary">
            {activeWorkspace.name}
          </h1>
          <p className="text-sm text-secondary">
            {activeWorkspace.description || 'Personal workspace isolated to your account.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5">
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
            <div className="text-xs text-muted">My Projects</div>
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
            <Share2 className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs text-muted">Shared With Me</div>
            <div
              className="ws-stat-num text-2xl font-semibold text-primary tabular-nums mt-0.5"
              data-target={sharedProjects.length}
            >
              {String(sharedProjects.length).padStart(2, '0')}
            </div>
          </div>
        </div>

        <div className="ws-stat-card p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center gap-4">
          <div className="w-11 h-11 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary shrink-0">
            <Mail className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs text-muted">Pending Invitations</div>
            <div
              className="ws-stat-num text-2xl font-semibold text-primary tabular-nums mt-0.5"
              data-target={pendingProjectInvites.length}
            >
              {String(pendingProjectInvites.length).padStart(2, '0')}
            </div>
          </div>
        </div>
      </div>

      {/* Main 2-Column Content */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* Left Column: Pending Invitations, My Projects, Shared With Me, Recent Activity */}
        <div className="md:col-span-7 lg:col-span-8 space-y-7">
          {pendingProjectInvites.length > 0 && (
            <section className="ws-panel space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-medium text-primary">
                  Pending Invitations ({pendingProjectInvites.length})
                </h2>
              </div>
              <div className="space-y-2.5">
                {pendingProjectInvites.map((inv) => {
                  const inviterName = inv.inviter?.full_name || 'Project Admin';
                  const projectName = inv.project_name || 'Shared Project';
                  const invitedDate = new Date(inv.created_at).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                    year: 'numeric',
                  });
                  return (
                    <div
                      key={inv.id}
                      className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {inv.inviter?.username ? (
                          <Link
                            to={`/profile/${encodeURIComponent(inv.inviter.username)}`}
                            title={`View ${inviterName}'s profile`}
                            className="shrink-0 mt-0.5 hover:opacity-85 transition-opacity"
                          >
                            <Avatar
                              name={inviterName}
                              avatarUrl={inv.inviter.avatar_url}
                              size="sm"
                            />
                          </Link>
                        ) : (
                          <Avatar name={inviterName} size="sm" className="shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0 space-y-1 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-primary break-words">
                              {projectName}
                            </span>
                            <Badge tone="accent">{inv.role_name}</Badge>
                          </div>
                          <p className="text-xs text-secondary leading-relaxed">
                            <span className="text-primary font-medium">{inviterName}</span> invited you
                            to join the project{' '}
                            <span className="text-primary font-medium">{projectName}</span>.
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted">
                            <span>Invited by {inviterName}</span>
                            {inv.inviter?.email && (
                              <>
                                <span>·</span>
                                <span className="font-mono break-all">{inv.inviter.email}</span>
                              </>
                            )}
                            <span>·</span>
                            <span className="font-mono">{invitedDate}</span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 self-end lg:self-center">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={actingInviteId === inv.id}
                          onClick={() => handleRejectInvite(inv)}
                        >
                          <X className="w-3.5 h-3.5" />
                          Decline
                        </Button>
                        <Button
                          size="sm"
                          loading={actingInviteId === inv.id}
                          onClick={() => handleAcceptInvite(inv)}
                        >
                          <Check className="w-3.5 h-3.5" />
                          Accept
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* My Projects */}
          <section className="ws-panel space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-primary">My Projects</h2>
              {projects.length > 4 && (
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
                title="No projects in your private workspace"
                description="Create a project for your Notice Board, channels, shared files, and GitHub repositories."
                action={
                  <Button size="sm" onClick={() => setNewProjOpen(true)}>
                    <Plus className="w-3.5 h-3.5" /> Create First Project
                  </Button>
                }
              />
            ) : (
              <div className="space-y-3">{visibleProjects.map(renderProjectCard)}</div>
            )}
          </section>

          {/* Shared With Me */}
          <section className="ws-panel space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-primary">Shared With Me</h2>
              {sharedProjects.length > 4 && (
                <button
                  type="button"
                  onClick={() => setShowAllShared((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-secondary hover:text-primary transition-colors cursor-pointer"
                >
                  {showAllShared ? 'Show less' : 'View all'}
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>

            {sharedProjects.length === 0 ? (
              <div className="p-5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-muted">
                No external projects have been shared with you yet. Accepting a project invitation adds it here without sharing workspaces.
              </div>
            ) : (
              <div className="space-y-3">{visibleShared.map(renderProjectCard)}</div>
            )}
          </section>

          {/* Recent Activity */}
          <section className="ws-panel space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-primary">Recent Activity</h2>
              {activity.length > 5 && (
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
                  const isProject = a.action_type?.includes('project');
                  return (
                    <div
                      key={a.id}
                      className="px-4 py-3.5 flex items-center justify-between gap-4 hover:bg-[var(--bg-elevated)]/40 transition-colors"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)] shrink-0" />
                        <div className="w-8 h-8 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary shrink-0">
                          {isProject ? (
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

        {/* Right Column: Private Workspace Info + Quick Actions */}
        <aside className="md:col-span-5 lg:col-span-4 space-y-6">
          <section className="ws-panel space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-primary">Private Workspace</h2>
              <Link
                to="/app/settings"
                className="text-xs text-secondary hover:text-primary transition-colors"
              >
                Settings
              </Link>
            </div>

            <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-3">
              {user && (
                <Link
                  to="/profile"
                  className="flex items-center justify-between gap-2.5 group"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar name={user.full_name} avatarUrl={user.avatar_url} size="sm" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-primary group-hover:underline truncate">
                        {user.full_name}
                      </div>
                      <div className="text-[10px] font-mono text-muted truncate">
                        @{user.username}
                      </div>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted shrink-0">
                    Owner
                  </span>
                </Link>
              )}
              <p className="text-[11px] text-secondary leading-relaxed pt-2 border-t border-[var(--border-subtle)]">
                Your workspace is strictly isolated. Invite collaborators inside any specific
                project&apos;s <strong className="text-primary">Members</strong> settings without
                exposing other projects or your workspace.
              </p>
            </div>
          </section>

          <section className="ws-panel space-y-3">
            <h2 className="text-sm font-medium text-primary">Quick Actions</h2>
            <div className="space-y-2">
              {projects.length > 0 || sharedProjects.length > 0 ? (
                <Link
                  to={`/app/projects/${(projects[0] || sharedProjects[0]).id}`}
                  className="flex items-center justify-between px-4 py-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]/60 transition-colors text-xs text-primary"
                >
                  <span className="flex items-center gap-3">
                    <Terminal className="w-4 h-4 text-secondary" />
                    <span>Open Recent Project</span>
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
                    <span>Create First Project</span>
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
    </div>
  );
}
