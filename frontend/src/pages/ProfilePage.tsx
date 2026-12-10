import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  Briefcase,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  Folder,
  FolderKanban,
  ListTodo,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Shield,
  User as UserIcon,
} from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useWS } from '../contexts/WebSocketContext';
import { useToast } from '../contexts/ToastContext';
import {
  DMThread,
  PresenceStatus,
  TaskPriority,
  TaskStatus,
  UserProfile,
  UserProfileDetail,
} from '../types';
import { Avatar, Badge, Button, EmptyState, PresenceDot, SkeletonList } from '../components/ui/Primitives';
import { EditProfileModal } from '../components/profile/EditProfileModal';

type ProfileTab = 'overview' | 'projects' | 'tasks' | 'activity';
type TaskFilter = 'all' | 'active' | 'completed';

const TAB_ITEMS: { id: ProfileTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', icon: UserIcon },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'tasks', label: 'Tasks', icon: ListTodo },
  { id: 'activity', label: 'Activity', icon: Activity },
];

const PRESENCE_LABELS: Record<PresenceStatus, string> = {
  online: 'Online',
  away: 'Away',
  busy: 'Busy',
  dnd: 'Do Not Disturb',
  offline: 'Offline',
};

const STATUS_META: Record<TaskStatus, { label: string; tone: 'neutral' | 'accent' | 'warning' | 'success' }> = {
  backlog: { label: 'Backlog', tone: 'neutral' },
  todo: { label: 'To Do', tone: 'accent' },
  in_progress: { label: 'In Progress', tone: 'warning' },
  review: { label: 'Review', tone: 'accent' },
  done: { label: 'Done', tone: 'success' },
};

const PRIORITY_TONE: Record<TaskPriority, 'neutral' | 'accent' | 'warning' | 'danger'> = {
  low: 'neutral',
  medium: 'accent',
  high: 'warning',
  urgent: 'danger',
};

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

function formatJoinedDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString(undefined, {
    month: 'short',
    year: 'numeric',
  });
}

export function ProfilePage() {
  const { username: paramUsername } = useParams<{ username?: string }>();
  const { user: currentUser } = useAuth();
  const { activeWorkspace } = useWorkspace();
  const { getUserPresence } = useWS();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const targetUsername = (paramUsername || currentUser?.username || '').trim();

  const [profile, setProfile] = useState<UserProfileDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [activeTab, setActiveTab] = useState<ProfileTab>('overview');
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('all');
  const [editOpen, setEditOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [startingDm, setStartingDm] = useState(false);

  const tabRefs = useRef<Record<ProfileTab, HTMLButtonElement | null>>({
    overview: null,
    projects: null,
    tasks: null,
    activity: null,
  });
  const baseId = useId();

  const loadProfile = useCallback(async (quiet = false) => {
    if (!targetUsername) {
      setLoading(false);
      setNotFound(true);
      return;
    }
    if (!quiet) {
      setLoading(true);
    }
    setNotFound(false);
    try {
      const qs = activeWorkspace?.id
        ? `?workspace_id=${encodeURIComponent(activeWorkspace.id)}`
        : '';
      const data = await apiFetch<UserProfileDetail>(
        `/users/profile/${encodeURIComponent(targetUsername)}${qs}`
      );
      setProfile(data);
    } catch (err: any) {
      if (err?.status === 404) {
        setNotFound(true);
        setProfile(null);
      } else if (!quiet) {
        pushToast(err?.message || 'Could not load profile', 'error');
      }
    } finally {
      if (!quiet) {
        setLoading(false);
      }
    }
  }, [targetUsername, activeWorkspace?.id, pushToast]);

  useEffect(() => {
    setActiveTab('overview');
    setTaskFilter('all');
    void loadProfile();
  }, [loadProfile]);

  const filteredTasks = useMemo(() => {
    if (!profile) return [];
    if (taskFilter === 'active') return profile.tasks.filter((t) => t.status !== 'done');
    if (taskFilter === 'completed') return profile.tasks.filter((t) => t.status === 'done');
    return profile.tasks;
  }, [profile, taskFilter]);

  const handleCopyProfileLink = async () => {
    if (!profile) return;
    const url = `${window.location.origin}/profile/${profile.user.username}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      pushToast('Profile link copied to clipboard', 'success');
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      pushToast('Could not copy profile link', 'error');
    }
  };

  const handleMessageUser = async () => {
    if (!profile || profile.is_self) return;
    setStartingDm(true);
    try {
      const thread = await apiFetch<DMThread>('/dms', {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: activeWorkspace?.id ?? null,
          recipient_id: profile.user.id,
        }),
      });
      navigate(`/app/dm/${thread.id}`);
    } catch (err: any) {
      pushToast(err?.message || 'Could not open direct message', 'error');
    } finally {
      setStartingDm(false);
    }
  };

  const handleProfileSaved = (updated: UserProfile) => {
    if (paramUsername && updated.username !== paramUsername) {
      navigate(`/profile/${updated.username}`, { replace: true });
      return;
    }
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            user: {
              ...prev.user,
              full_name: updated.full_name,
              username: updated.username,
              avatar_url: updated.avatar_url ?? null,
              cover_url: updated.cover_url ?? null,
              bio: updated.bio ?? null,
              role_title: updated.role_title ?? null,
              department: updated.department ?? null,
              location: updated.location ?? null,
              status_text: updated.status_text ?? null,
              show_email: Boolean(updated.show_email),
            },
          }
        : prev
    );
    void loadProfile(true);
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (currentIdx + 1) % TAB_ITEMS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (currentIdx - 1 + TAB_ITEMS.length) % TAB_ITEMS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TAB_ITEMS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const nextTab = TAB_ITEMS[nextIdx].id;
      setActiveTab(nextTab);
      tabRefs.current[nextTab]?.focus();
    }
  };

  if (loading) {
    return (
      <div className="px-6 sm:px-10 py-6 sm:py-8 max-w-6xl mx-auto space-y-6">
        <div className="h-56 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] animate-pulse" />
        <SkeletonList rows={4} />
      </div>
    );
  }

  if (notFound || !profile) {
    return (
      <div className="px-6 sm:px-10 py-10 max-w-3xl mx-auto">
        <EmptyState
          icon={<UserIcon className="w-5 h-5" />}
          title="Profile not found"
          description={`No active OUTPOST user matches @${targetUsername || 'unknown'}.`}
          action={
            <Link to="/app">
              <Button variant="secondary" size="sm">
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Workspace
              </Button>
            </Link>
          }
        />
      </div>
    );
  }

  const targetUser = profile.user;
  const normalizedPresence: PresenceStatus = getUserPresence(targetUser.id, targetUser.presence_status);
  const resolvedCover = resolveMediaUrl(targetUser.cover_url);
  const projectMap = new Map(profile.projects.map((p) => [p.id, p]));

  const getTabCount = (id: ProfileTab): number | null => {
    if (id === 'projects') return profile.stats.project_count;
    if (id === 'tasks') return profile.stats.task_count;
    if (id === 'activity') return profile.stats.activity_count;
    return null;
  };

  return (
    <div className="px-4 sm:px-8 lg:px-10 py-6 sm:py-8 max-w-6xl mx-auto space-y-6">
      {/* Top Back Navigation */}
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/app"
          className="inline-flex items-center gap-1.5 text-xs text-secondary hover:text-primary transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back to Workspace</span>
        </Link>

        {profile.is_self && (
          <Link
            to="/app/settings"
            className="text-xs text-secondary hover:text-primary transition-colors"
          >
            Account Settings →
          </Link>
        )}
      </div>

      {/* PROFILE HEADER */}
      <section className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden shadow-sm">
        {/* Optional Cover / Banner */}
        <div className="relative h-32 sm:h-44 bg-[var(--bg-elevated)] hero-grid-bg overflow-hidden border-b border-[var(--border-subtle)]">
          {resolvedCover ? (
            <img
              src={resolvedCover}
              alt={`${targetUser.full_name}'s cover banner`}
              className="w-full h-full object-cover"
            />
          ) : (
            <div
              aria-hidden="true"
              className="w-full h-full workspace-ambient-glow"
            />
          )}
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/30 to-transparent pointer-events-none"
          />
        </div>

        {/* Identity & Actions */}
        <div className="px-5 sm:px-7 pb-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 -mt-10 sm:-mt-12 relative z-10">
            <div className="flex flex-col sm:flex-row sm:items-end gap-4 min-w-0">
              <Avatar
                name={targetUser.full_name}
                avatarUrl={targetUser.avatar_url}
                size="xl"
                presence={normalizedPresence}
                className="ring-4 ring-[var(--bg-surface)] rounded-full shrink-0 self-start sm:self-auto"
              />

              <div className="min-w-0 pt-1 sm:pb-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-primary truncate">
                    {targetUser.full_name}
                  </h1>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-secondary">
                    <PresenceDot presence={normalizedPresence} size="sm" glow />
                    <span>{PRESENCE_LABELS[normalizedPresence]}</span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-secondary">
                  <span className="font-mono text-primary">@{targetUser.username}</span>
                  {targetUser.role_title && (
                    <>
                      <span className="text-muted">·</span>
                      <span>{targetUser.role_title}</span>
                    </>
                  )}
                  {targetUser.department && (
                    <>
                      <span className="text-muted">·</span>
                      <span className="text-muted">{targetUser.department}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Header Actions */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button variant="secondary" size="sm" onClick={handleCopyProfileLink}>
                {copiedLink ? (
                  <Check className="w-3.5 h-3.5 text-[var(--success)]" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedLink ? 'Copied Link' : 'Copy Profile Link'}
              </Button>

              {!profile.is_self && (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={startingDm}
                  onClick={handleMessageUser}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  Message
                </Button>
              )}

              {profile.is_self && (
                <Button size="sm" onClick={() => setEditOpen(true)}>
                  <Edit3 className="w-3.5 h-3.5" />
                  Edit Profile
                </Button>
              )}
            </div>
          </div>

          {/* Bio & Status Quote */}
          {(targetUser.bio || targetUser.status_text) && (
            <div className="mt-4 pt-4 border-t border-[var(--border-subtle)] space-y-2">
              {targetUser.bio && (
                <p className="text-[13px] text-secondary leading-relaxed max-w-3xl">
                  {targetUser.bio}
                </p>
              )}
              {targetUser.status_text && (
                <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs text-secondary">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-muted">
                    Status
                  </span>
                  <span className="text-primary">{targetUser.status_text}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* PROFILE TABS BAR */}
        <div className="px-4 sm:px-7 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/40">
          <div
            role="tablist"
            aria-label="Profile sections"
            className="outpost-tablist"
          >
            {TAB_ITEMS.map((tab, idx) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              const count = getTabCount(tab.id);
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[tab.id] = el;
                  }}
                  id={`${baseId}-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className="outpost-tab"
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                  {count !== null && (
                    <span className="px-1.5 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-mono text-muted tabular-nums">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* TAB PANEL 1: OVERVIEW */}
      <div
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-overview`}
        hidden={activeTab !== 'overview'}
        tabIndex={activeTab === 'overview' ? 0 : undefined}
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Personal Info & Current Workspace */}
          <div className="lg:col-span-5 space-y-5">
            <section className="surface-card rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="kicker">Personal Information</h2>
                {profile.is_self && (
                  <button
                    type="button"
                    onClick={() => setEditOpen(true)}
                    className="text-[11px] font-medium text-secondary hover:text-primary cursor-pointer"
                  >
                    Edit
                  </button>
                )}
              </div>

              <dl className="space-y-3 text-xs">
                <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--border-subtle)]">
                  <dt className="text-muted inline-flex items-center gap-2 shrink-0">
                    <UserIcon className="w-3.5 h-3.5" aria-hidden="true" />
                    Display Name
                  </dt>
                  <dd className="text-primary font-medium text-right">{targetUser.full_name}</dd>
                </div>

                <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--border-subtle)]">
                  <dt className="text-muted inline-flex items-center gap-2 shrink-0">
                    <span className="w-3.5 text-center font-mono">@</span>
                    Username
                  </dt>
                  <dd className="font-mono text-primary text-right">@{targetUser.username}</dd>
                </div>

                <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--border-subtle)]">
                  <dt className="text-muted inline-flex items-center gap-2 shrink-0">
                    <Briefcase className="w-3.5 h-3.5" aria-hidden="true" />
                    Designation
                  </dt>
                  <dd className="text-primary text-right">
                    {targetUser.role_title || <span className="text-muted">Not specified</span>}
                  </dd>
                </div>

                <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--border-subtle)]">
                  <dt className="text-muted inline-flex items-center gap-2 shrink-0">
                    <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Department
                  </dt>
                  <dd className="text-primary text-right">
                    {targetUser.department || <span className="text-muted">Not specified</span>}
                  </dd>
                </div>

                <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--border-subtle)]">
                  <dt className="text-muted inline-flex items-center gap-2 shrink-0">
                    <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                    Location
                  </dt>
                  <dd className="text-primary text-right">
                    {targetUser.location || <span className="text-muted">Not specified</span>}
                  </dd>
                </div>

                <div className="flex items-start justify-between gap-3 py-1.5 border-b border-[var(--border-subtle)]">
                  <dt className="text-muted inline-flex items-center gap-2 shrink-0">
                    <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                    Email
                  </dt>
                  <dd className="text-right min-w-0">
                    {targetUser.email ? (
                      <div className="flex flex-col items-end gap-1">
                        <span className="text-primary truncate max-w-[210px]">
                          {targetUser.email}
                        </span>
                        {profile.is_self && !targetUser.show_email && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-muted">
                            <Lock className="w-2.5 h-2.5" aria-hidden="true" />
                            Hidden from others
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-muted">
                        <Lock className="w-3 h-3" aria-hidden="true" />
                        Private
                      </span>
                    )}
                  </dd>
                </div>

                <div className="flex items-start justify-between gap-3 pt-1.5">
                  <dt className="text-muted inline-flex items-center gap-2 shrink-0">
                    <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                    Joined
                  </dt>
                  <dd className="font-mono text-primary tabular-nums text-right">
                    {formatJoinedDate(targetUser.created_at)}
                  </dd>
                </div>
              </dl>
            </section>

            {/* Current Workspace */}
            <section className="surface-card rounded-xl p-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="kicker">
                  {profile.is_self ? 'Current Workspace' : 'Private Workspace'}
                </h2>
                <span className="text-[10px] font-mono text-muted tabular-nums">
                  {profile.workspaces.length}
                </span>
              </div>

              {profile.current_workspace ? (
                <div className="space-y-2.5">
                  <div className="p-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-primary truncate">
                        {profile.current_workspace.name}
                      </span>
                      <Badge tone="accent" className="capitalize">
                        {profile.current_workspace.role}
                      </Badge>
                    </div>
                    <p className="text-xs text-secondary line-clamp-2">
                      {profile.current_workspace.description || 'Engineering collaboration workspace.'}
                    </p>
                    <div className="text-[11px] font-mono text-muted">
                      Member since {formatJoinedDate(profile.current_workspace.joined_at)}
                    </div>
                  </div>

                  {profile.workspaces.length > 1 && (
                    <div className="space-y-1.5 pt-1">
                      {profile.workspaces
                        .filter((w) => w.id !== profile.current_workspace?.id)
                        .map((ws) => (
                          <div
                            key={ws.id}
                            className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs"
                          >
                            <span className="font-medium text-primary truncate">{ws.name}</span>
                            <Badge className="capitalize">{ws.role}</Badge>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              ) : (
                <p className="text-xs text-muted">
                  {profile.is_self
                    ? 'No workspace selected.'
                    : 'Private workspaces are isolated. Shared collaboration appears under Projects.'}
                </p>
              )}
            </section>
          </div>

          {/* Right Column: Contributions & Recent Activity */}
          <div className="lg:col-span-7 space-y-5">
            {/* Contribution Snapshot */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <div className="text-[11px] text-muted">Projects</div>
                <div className="text-xl font-semibold text-primary tabular-nums mt-1">
                  {profile.stats.project_count}
                </div>
              </div>
              <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <div className="text-[11px] text-muted">Assigned Tasks</div>
                <div className="text-xl font-semibold text-primary tabular-nums mt-1">
                  {profile.stats.task_count}
                </div>
              </div>
              <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <div className="text-[11px] text-muted">Completed</div>
                <div className="text-xl font-semibold text-[var(--success)] tabular-nums mt-1">
                  {profile.stats.completed_task_count}
                </div>
              </div>
              <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                <div className="text-[11px] text-muted">Contributions</div>
                <div className="text-xl font-semibold text-primary tabular-nums mt-1">
                  {profile.stats.activity_count}
                </div>
              </div>
            </div>

            {/* Recent Contributions */}
            <section className="surface-card rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="kicker">Recent Activity &amp; Contributions</h2>
                {profile.activities.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('activity')}
                    className="text-xs text-secondary hover:text-primary cursor-pointer"
                  >
                    View all →
                  </button>
                )}
              </div>

              {profile.activities.length === 0 ? (
                <p className="text-xs text-muted py-4">
                  No recent activity recorded in visible workspaces yet.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl overflow-hidden bg-[var(--bg-canvas)]">
                  {profile.activities.slice(0, 5).map((act) => {
                    const proj = act.project_id ? projectMap.get(act.project_id) : null;
                    return (
                      <div
                        key={act.id}
                        className="px-4 py-3 flex items-start justify-between gap-3"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-7 h-7 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary shrink-0 mt-0.5">
                            <Activity className="w-3.5 h-3.5" aria-hidden="true" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs text-primary leading-relaxed">{act.summary}</p>
                            <div className="flex flex-wrap items-center gap-2 mt-1 text-[10px] font-mono text-muted">
                              {proj && (
                                <Link
                                  to={`/app/projects/${proj.id}`}
                                  className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] hover:text-primary"
                                >
                                  {proj.key}
                                </Link>
                              )}
                              <span>{act.action_type.replace(/[._]/g, ' ')}</span>
                            </div>
                          </div>
                        </div>
                        <span className="text-[11px] font-mono text-muted tabular-nums shrink-0">
                          {formatRelativeTime(act.created_at)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Assigned Tasks Preview */}
            <section className="surface-card rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="kicker">Assigned Tasks</h2>
                {profile.tasks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('tasks')}
                    className="text-xs text-secondary hover:text-primary cursor-pointer"
                  >
                    View all →
                  </button>
                )}
              </div>

              {profile.tasks.length === 0 ? (
                <p className="text-xs text-muted py-4">
                  No tasks currently assigned in accessible projects.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl overflow-hidden bg-[var(--bg-canvas)]">
                  {profile.tasks.slice(0, 4).map((t) => {
                    const statusInfo = STATUS_META[t.status] || { label: t.status, tone: 'neutral' as const };
                    return (
                      <Link
                        key={t.id}
                        to={`/app/projects/${t.project_id}/tasks`}
                        className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-[var(--bg-hover)] transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-primary truncate">{t.title}</div>
                          <div className="flex items-center gap-2 mt-1 text-[11px] font-mono text-muted">
                            <span>{t.project_key}</span>
                            {t.due_date && (
                              <>
                                <span>·</span>
                                <span>Due {new Date(t.due_date).toLocaleDateString()}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Badge tone={PRIORITY_TONE[t.priority] || 'neutral'} className="capitalize">
                            {t.priority}
                          </Badge>
                          <Badge tone={statusInfo.tone}>{statusInfo.label}</Badge>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>

      {/* TAB PANEL 2: PROJECTS */}
      <div
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-projects`}
        hidden={activeTab !== 'projects'}
        tabIndex={activeTab === 'projects' ? 0 : undefined}
      >
        {profile.projects.length === 0 ? (
          <EmptyState
            icon={<Folder className="w-5 h-5" />}
            title="No visible projects"
            description="Only projects you are authorized to access appear here."
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {profile.projects.map((p) => (
              <Link
                key={p.id}
                to={`/app/projects/${p.id}`}
                className="surface-card rounded-xl p-5 hover:border-[var(--border-strong)] transition-colors flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-9 h-9 rounded-lg flex items-center justify-center text-white font-mono text-xs font-semibold shrink-0"
                        style={{ backgroundColor: p.color || '#3b82f6' }}
                      >
                        {p.key}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-primary truncate">{p.name}</h3>
                        <div className="text-[11px] text-muted truncate">{p.workspace_name}</div>
                      </div>
                    </div>
                    <Badge tone={p.status === 'active' ? 'success' : 'neutral'} className="uppercase">
                      {p.status}
                    </Badge>
                  </div>

                  <p className="text-xs text-secondary line-clamp-2 leading-relaxed">
                    {p.description || 'No project description provided.'}
                  </p>
                </div>

                <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3 text-xs">
                  {p.role_name ? (
                    <span
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] border text-[11px] font-mono text-primary"
                      style={{ borderColor: p.role_color || 'var(--border-strong)' }}
                    >
                      <Shield className="w-3 h-3" aria-hidden="true" />
                      {p.role_name}
                    </span>
                  ) : (
                    <span className="text-muted">Member</span>
                  )}
                  <div className="flex items-center gap-3 font-mono text-[11px] text-muted tabular-nums">
                    <span>{p.member_count} members</span>
                    <span>·</span>
                    <span>{p.task_count} tasks</span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* TAB PANEL 3: TASKS */}
      <div
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-tasks`}
        hidden={activeTab !== 'tasks'}
        tabIndex={activeTab === 'tasks' ? 0 : undefined}
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1.5 p-1 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
              {(
                [
                  ['all', `All (${profile.tasks.length})`],
                  ['active', `Active (${profile.stats.active_task_count})`],
                  ['completed', `Completed (${profile.stats.completed_task_count})`],
                ] as [TaskFilter, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTaskFilter(id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    taskFilter === id
                      ? 'bg-[var(--bg-elevated)] text-primary border border-[var(--border-subtle)]'
                      : 'text-secondary hover:text-primary border border-transparent'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredTasks.length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="w-5 h-5" />}
              title="No matching tasks"
              description={
                taskFilter === 'completed'
                  ? 'No completed tasks found in authorized projects.'
                  : 'No assigned tasks found for this filter.'
              }
            />
          ) : (
            <div className="surface-card rounded-xl divide-y divide-[var(--border-subtle)] overflow-hidden">
              {filteredTasks.map((t) => {
                const statusInfo = STATUS_META[t.status] || { label: t.status, tone: 'neutral' as const };
                const isOverdue =
                  t.due_date && t.status !== 'done' && new Date(t.due_date).getTime() < Date.now();
                return (
                  <Link
                    key={t.id}
                    to={`/app/projects/${t.project_id}/tasks`}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--bg-hover)]/60 transition-colors"
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted shrink-0">
                          {t.project_key}
                        </span>
                        <span className="text-[13px] font-medium text-primary truncate">
                          {t.title}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-secondary">
                        <span>{t.project_name}</span>
                        {t.due_date && (
                          <span
                            className={`inline-flex items-center gap-1 font-mono ${
                              isOverdue ? 'text-[var(--danger)]' : 'text-muted'
                            }`}
                          >
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            Due {new Date(t.due_date).toLocaleDateString()}
                          </span>
                        )}
                        {t.labels.map((lb) => (
                          <Badge key={lb}>{lb}</Badge>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <Badge tone={PRIORITY_TONE[t.priority] || 'neutral'} className="capitalize">
                        {t.priority}
                      </Badge>
                      <Badge tone={statusInfo.tone}>{statusInfo.label}</Badge>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* TAB PANEL 4: ACTIVITY */}
      <div
        role="tabpanel"
        aria-labelledby={`${baseId}-tab-activity`}
        hidden={activeTab !== 'activity'}
        tabIndex={activeTab === 'activity' ? 0 : undefined}
      >
        {profile.activities.length === 0 ? (
          <EmptyState
            icon={<Activity className="w-5 h-5" />}
            title="No recent activity"
            description="Task assignments, completions, and project contributions will appear here."
          />
        ) : (
          <div className="surface-card rounded-xl divide-y divide-[var(--border-subtle)] overflow-hidden">
            {profile.activities.map((act) => {
              const proj = act.project_id ? projectMap.get(act.project_id) : null;
              return (
                <div
                  key={act.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary shrink-0">
                      <Activity className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-[13px] text-primary leading-relaxed">{act.summary}</p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-muted">
                        <Badge className="uppercase">{act.action_type.replace(/[._]/g, ' ')}</Badge>
                        {proj && (
                          <Link
                            to={`/app/projects/${proj.id}`}
                            className="hover:text-primary transition-colors"
                          >
                            {proj.name} ({proj.key})
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-muted tabular-nums shrink-0">
                    {new Date(act.created_at).toLocaleString()}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Edit Profile Modal (Owner Only) */}
      {profile.is_self && currentUser && (
        <EditProfileModal
          open={editOpen}
          onClose={() => setEditOpen(false)}
          user={currentUser}
          onSaved={handleProfileSaved}
        />
      )}
    </div>
  );
}
