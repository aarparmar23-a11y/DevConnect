import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  Calendar,
  Check,
  Copy,
  Edit3,
  FolderOpen,
  GitBranch,
  Hash,
  Plus,
  Settings,
  Shield,
  Tag,
  Terminal,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, getCachedApiData } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useWS } from '../contexts/WebSocketContext';
import { useToast } from '../contexts/ToastContext';
import {
  AIStatus,
  ActivityLog,
  Project,
  ProjectInvitation,
  ProjectMember,
  ProjectRole,
  TaskLabel,
  UserSearchResult,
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
import { LabelManagerPanel } from '../components/LabelManagerPanel';
import { resolveProjectPermissions } from '../utils/permissions';

const PRESET_COLORS = [
  '#7c3aed',
  '#6366f1',
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#ec4899',
  '#64748b',
];

const PERMISSION_GROUPS: {
  title: string;
  items: { key: string; label: string }[];
}[] = [
  {
    title: 'Project & Tasks',
    items: [
      { key: 'view_project', label: 'View Project' },
      { key: 'view_tasks', label: 'View Tasks' },
      { key: 'create_tasks', label: 'Create Tasks' },
      { key: 'edit_own_tasks', label: 'Edit Own Tasks' },
      { key: 'edit_all_tasks', label: 'Edit All Tasks' },
      { key: 'delete_tasks', label: 'Delete Tasks' },
      { key: 'change_task_status', label: 'Change Task Status' },
      { key: 'assign_tasks', label: 'Assign Tasks' },
      { key: 'comment_on_tasks', label: 'Comment on Tasks' },
      { key: 'manage_labels', label: 'Manage Labels' },
    ],
  },
  {
    title: 'Files & Storage',
    items: [
      { key: 'view_files', label: 'View Files' },
      { key: 'upload_files', label: 'Upload & Rename Files' },
      { key: 'download_files', label: 'Download Files' },
      { key: 'delete_files', label: 'Delete Files & Folders' },
    ],
  },
  {
    title: 'Communication',
    items: [
      { key: 'send_messages', label: 'Send Chat Messages' },
      { key: 'edit_own_messages', label: 'Edit Own Messages' },
      { key: 'delete_messages', label: 'Moderate / Delete Messages' },
    ],
  },
  {
    title: 'Team & Governance',
    items: [
      { key: 'invite_members', label: 'Invite Members' },
      { key: 'remove_members', label: 'Remove Members' },
      { key: 'manage_roles', label: 'Manage Roles & Permissions' },
      { key: 'manage_project_settings', label: 'Manage Project Settings' },
    ],
  },
];

export function ProjectOverview() {
  const { projectId } = useParams<{ projectId: string }>();
  const { user } = useAuth();
  const { activeWorkspace, refreshProjects, refreshSharedProjects } = useWorkspace();
  const { joinRoom, leaveRoom, subscribe, getUserPresence, refreshProjectPresence } = useWS();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const [project, setProject] = useState<Project | null>(() =>
    projectId ? getCachedApiData<Project>(`/projects/${projectId}`) ?? null : null
  );
  const [projMembers, setProjMembers] = useState<ProjectMember[]>(() =>
    projectId ? getCachedApiData<ProjectMember[]>(`/projects/${projectId}/members`) ?? [] : []
  );
  const [roles, setRoles] = useState<ProjectRole[]>(() =>
    projectId ? getCachedApiData<ProjectRole[]>(`/projects/${projectId}/roles`) ?? [] : []
  );
  const [labels, setLabels] = useState<TaskLabel[]>(() =>
    projectId ? getCachedApiData<TaskLabel[]>(`/projects/${projectId}/labels`) ?? [] : []
  );
  const [invitations, setInvitations] = useState<ProjectInvitation[]>([]);
  const [activity, setActivity] = useState<ActivityLog[]>(() =>
    projectId ? getCachedApiData<ActivityLog[]>(`/projects/${projectId}/activity`) ?? [] : []
  );
  const [aiStatus, setAiStatus] = useState<AIStatus | null>(() =>
    getCachedApiData<AIStatus>('/ai/status') ?? null
  );
  const [loading, setLoading] = useState(() =>
    !(projectId && getCachedApiData<Project>(`/projects/${projectId}`))
  );

  // Settings & Governance Modal
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'general' | 'members' | 'labels' | 'roles'>('general');
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editReadme, setEditReadme] = useState('');
  const [saving, setSaving] = useState(false);

  // Roles state
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const selectedRoleIdRef = useRef<string>('');
  selectedRoleIdRef.current = selectedRoleId;
  const [roleNameDraft, setRoleNameDraft] = useState('');
  const [roleColorDraft, setRoleColorDraft] = useState('#7c3aed');
  const [rolePermsDraft, setRolePermsDraft] = useState<Record<string, boolean>>({});
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleColor, setNewRoleColor] = useState('#10b981');
  const [creatingRole, setCreatingRole] = useState(false);
  const [savingRole, setSavingRole] = useState(false);

  // Invite Modal state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteInput, setInviteInput] = useState('');
  const [searchResults, setSearchResults] = useState<UserSearchResult[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserSearchResult | null>(null);
  const [inviteRoleId, setInviteRoleId] = useState<string>('');
  const inviteRoleIdRef = useRef<string>('');
  inviteRoleIdRef.current = inviteRoleId;
  const [inviting, setInviting] = useState(false);

  const { perms } = resolveProjectPermissions(project, activeWorkspace);
  const canEditSettings = perms.has('manage_project_settings');
  const canManageLabels = perms.has('manage_labels');
  const canManageRoles = perms.has('manage_roles');
  const canInviteMembers = perms.has('invite_members');
  const canRemoveMembers = perms.has('remove_members');
  const isOwnerRole = project?.current_user_role_name?.toLowerCase() === 'owner';

  const loadData = useCallback(
    async (quiet = false) => {
      if (!projectId) return;
      if (!quiet && !getCachedApiData<Project>(`/projects/${projectId}`)) {
        setLoading(true);
      }
      try {
        const [p, pm, rList, lList, act, ai] = await Promise.all([
          apiFetch<Project>(`/projects/${projectId}`, { fresh: quiet }),
          apiFetch<ProjectMember[]>(`/projects/${projectId}/members`, { fresh: quiet }),
          apiFetch<ProjectRole[]>(`/projects/${projectId}/roles`, { fresh: quiet }).catch(() => [] as ProjectRole[]),
          apiFetch<TaskLabel[]>(`/projects/${projectId}/labels`, { fresh: quiet }),
          apiFetch<ActivityLog[]>(`/projects/${projectId}/activity`, { fresh: quiet }),
          apiFetch<AIStatus>('/ai/status', { cacheTtlMs: 120000 }).catch(() => null),
        ]);
        const canInvite = resolveProjectPermissions(p, null).perms.has('invite_members');
        const invList = canInvite
          ? await apiFetch<ProjectInvitation[]>(`/projects/${projectId}/invitations`, { fresh: quiet }).catch(
              () => [] as ProjectInvitation[]
            )
          : [];
        setProject(p);
        setProjMembers(pm);
        setRoles(rList);
        setLabels(lList);
        setActivity(act);
        setAiStatus(ai);
        setInvitations(invList);
        setEditName(p.name);
        setEditDesc(p.description || '');
        setEditReadme(p.readme || '');

        if (!inviteRoleIdRef.current && rList.length > 0) {
          const defRole =
            rList.find((r) => r.slug === 'editor') ||
            rList.find((r) => r.slug === 'developer') ||
            rList.find((r) => r.slug === 'member') ||
            rList[0];
          setInviteRoleId(defRole.id);
        }
        if (rList.length > 0 && !selectedRoleIdRef.current) {
          const initial = rList[0];
          setSelectedRoleId(initial.id);
          setRoleNameDraft(initial.name);
          setRoleColorDraft(initial.color);
          setRolePermsDraft(initial.permissions);
        }
      } catch (err: any) {
        if (!quiet) pushToast(err.message || 'Failed to load project', 'error');
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [projectId, pushToast]
  );

  useEffect(() => {
    loadData();
    if (projectId) {
      refreshProjectPresence(projectId);
    }
  }, [loadData, projectId, refreshProjectPresence]);

  // Real-time project sync (update state incrementally where possible)
  useEffect(() => {
    if (!projectId) return;
    const room = `project:${projectId}`;
    joinRoom(room);
    const unsub = subscribe((ev) => {
      if (ev.room && ev.room !== room) return;
      if (ev.type === 'label:created' && ev.label) {
        setLabels((prev) =>
          prev.some((lb) => lb.id === ev.label.id) ? prev : [...prev, ev.label]
        );
      } else if (ev.type === 'label:updated' && ev.label) {
        setLabels((prev) => prev.map((lb) => (lb.id === ev.label.id ? ev.label : lb)));
      } else if (ev.type === 'label:deleted' && ev.label_id) {
        setLabels((prev) => prev.filter((lb) => lb.id !== ev.label_id));
      } else if (ev.type === 'task:created') {
        setProject((prev) => (prev ? { ...prev, task_count: prev.task_count + 1 } : prev));
        apiFetch<ActivityLog[]>(`/projects/${projectId}/activity`).then(setActivity).catch(() => {});
      } else if (ev.type === 'task:deleted') {
        setProject((prev) =>
          prev ? { ...prev, task_count: Math.max(0, prev.task_count - 1) } : prev
        );
        apiFetch<ActivityLog[]>(`/projects/${projectId}/activity`).then(setActivity).catch(() => {});
      } else if (
        ev.type === 'project:updated' ||
        ev.type === 'member:added' ||
        ev.type === 'member:updated' ||
        ev.type === 'member:removed' ||
        ev.type === 'role:updated'
      ) {
        loadData(true);
      }
    });
    return () => {
      unsub();
      leaveRoom(room);
    };
  }, [projectId, joinRoom, leaveRoom, subscribe, loadData]);

  // Debounced user search for project invitation autocomplete
  useEffect(() => {
    if (!inviteOpen || !projectId || !canInviteMembers) return;
    const term = inviteInput.trim();
    if (!term || (selectedUser && `@${selectedUser.username}` === term)) {
      setSearchResults([]);
      setSearchingUsers(false);
      return;
    }
    setSearchingUsers(true);
    let cancelled = false;
    const timer = window.setTimeout(() => {
      apiFetch<UserSearchResult[]>(
        `/projects/${projectId}/invitations/search-users?q=${encodeURIComponent(term)}`
      )
        .then((res) => {
          if (!cancelled) setSearchResults(res);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingUsers(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [inviteInput, inviteOpen, projectId, canInviteMembers, selectedUser]);

  const selectRole = (role: ProjectRole) => {
    setSelectedRoleId(role.id);
    setRoleNameDraft(role.name);
    setRoleColorDraft(role.color);
    setRolePermsDraft({ ...role.permissions });
  };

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
      await Promise.all([refreshProjects(), refreshSharedProjects()]);
      setSettingsOpen(false);
      pushToast('Project settings updated', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Could not update project', 'error');
    } finally {
      setSaving(false);
    }
  };

  // --- Roles handlers ---
  const handleCreateCustomRole = async (copyFromId?: string) => {
    if (!projectId) return;
    const targetName = copyFromId
      ? `${roles.find((r) => r.id === copyFromId)?.name || 'Role'} Copy`
      : newRoleName.trim();
    if (!targetName) return;
    setCreatingRole(true);
    try {
      const created = await apiFetch<ProjectRole>(`/projects/${projectId}/roles`, {
        method: 'POST',
        body: JSON.stringify({
          name: targetName,
          color: newRoleColor,
          copy_from_role_id: copyFromId || null,
        }),
      });
      setRoles((prev) => [...prev, created]);
      setNewRoleName('');
      selectRole(created);
      pushToast(`Created role '${created.name}'`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to create role', 'error');
    } finally {
      setCreatingRole(false);
    }
  };

  const handleSaveRole = async () => {
    if (!projectId || !selectedRoleId) return;
    setSavingRole(true);
    try {
      const updated = await apiFetch<ProjectRole>(
        `/projects/${projectId}/roles/${selectedRoleId}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: roleNameDraft.trim(),
            color: roleColorDraft,
            permissions: rolePermsDraft,
          }),
        }
      );
      setRoles((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      selectRole(updated);
      pushToast(`Saved role '${updated.name}'`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to update role', 'error');
    } finally {
      setSavingRole(false);
    }
  };

  const handleDeleteRole = async (role: ProjectRole) => {
    if (!projectId || !window.confirm(`Delete custom role "${role.name}"? Members will be reassigned to Member.`)) return;
    try {
      await apiFetch(`/projects/${projectId}/roles/${role.id}`, { method: 'DELETE' });
      const remaining = roles.filter((r) => r.id !== role.id);
      setRoles(remaining);
      if (remaining[0]) selectRole(remaining[0]);
      loadData(true);
      pushToast(`Deleted role '${role.name}'`, 'info');
    } catch (err: any) {
      pushToast(err.message || 'Failed to delete role', 'error');
    }
  };

  const handleChangeMemberRole = async (targetUserId: string, roleId: string) => {
    if (!projectId) return;
    try {
      const updated = await apiFetch<ProjectMember>(
        `/projects/${projectId}/members/${targetUserId}/role`,
        {
          method: 'PATCH',
          body: JSON.stringify({ role_id: roleId }),
        }
      );
      setProjMembers((prev) => prev.map((pm) => (pm.user_id === targetUserId ? updated : pm)));
      pushToast('Member role updated', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to change member role', 'error');
    }
  };

  const handleRemoveMember = async (pm: ProjectMember) => {
    if (!projectId || !window.confirm(`Remove ${pm.user.full_name} from this project?`)) return;
    try {
      await apiFetch(`/projects/${projectId}/members/${pm.user_id}`, { method: 'DELETE' });
      setProjMembers((prev) => prev.filter((x) => x.user_id !== pm.user_id));
      pushToast(`Removed ${pm.user.full_name}`, 'info');
    } catch (err: any) {
      pushToast(err.message || 'Failed to remove member', 'error');
    }
  };

  // --- Invitations handlers ---
  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || (!selectedUser && !inviteInput.trim())) return;
    setInviting(true);
    try {
      const body = selectedUser
        ? { user_id: selectedUser.id, role_id: inviteRoleId || null }
        : { identifier: inviteInput.trim(), role_id: inviteRoleId || null };
      const created = await apiFetch<ProjectInvitation>(`/projects/${projectId}/invitations`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setInvitations((prev) => [created, ...prev]);
      setInviteInput('');
      setSelectedUser(null);
      setSearchResults([]);
      pushToast('Project invitation sent!', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Could not send invitation', 'error');
    } finally {
      setInviting(false);
    }
  };

  const handleRevokeInvite = async (invId: string) => {
    if (!projectId) return;
    try {
      await apiFetch(`/projects/${projectId}/invitations/${invId}`, { method: 'DELETE' });
      setInvitations((prev) => prev.map((i) => (i.id === invId ? { ...i, status: 'revoked' } : i)));
      pushToast('Invitation revoked', 'info');
    } catch (err: any) {
      pushToast(err.message || 'Failed to revoke invitation', 'error');
    }
  };

  const handleDeleteProject = async () => {
    if (!project || !window.confirm(`Delete project "${project.name}"? This cannot be undone.`)) return;
    try {
      await apiFetch(`/projects/${project.id}`, { method: 'DELETE' });
      await Promise.all([refreshProjects(), refreshSharedProjects()]);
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

  const selectedRole = roles.find((r) => r.id === selectedRoleId);

  return (
    <div className="px-6 sm:px-10 py-6 sm:py-8 max-w-6xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-[var(--border-subtle)]">
        <div className="flex items-start gap-3">
          <div
            className="w-10 h-10 rounded-lg flex items-center justify-center text-white font-mono font-semibold text-xs shrink-0 mt-0.5"
            style={{ backgroundColor: project.color }}
          >
            {project.key}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-tight text-primary">{project.name}</h1>
              <Badge tone="success" className="uppercase">
                {project.status}
              </Badge>
              {project.current_user_role_name && (
                <span
                  className="px-1.5 py-0.5 text-[10px] font-mono font-medium rounded-[2px] border bg-[var(--bg-elevated)] text-primary"
                  style={{ borderColor: project.current_user_role_color || 'var(--accent)' }}
                >
                  {project.current_user_role_name}
                </span>
              )}
              {project.is_shared && project.owner_name && (
                <span className="text-[11px] text-muted">
                  Shared by{' '}
                  {project.owner_username ? (
                    <Link
                      to={`/profile/${encodeURIComponent(project.owner_username)}`}
                      className="text-secondary hover:text-primary hover:underline font-medium"
                    >
                      {project.owner_name} (@{project.owner_username})
                    </Link>
                  ) : (
                    <span className="text-secondary font-medium">{project.owner_name}</span>
                  )}
                </span>
              )}
            </div>
            <p className="text-xs text-secondary mt-1">
              {project.description || 'No project description provided.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canInviteMembers && (
            <Button variant="secondary" size="sm" onClick={() => setInviteOpen(true)}>
              <UserPlus className="w-3.5 h-3.5" />
              Invite Member
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setSettingsTab(
                canEditSettings ? 'general' : canInviteMembers ? 'members' : canManageLabels ? 'labels' : 'roles'
              );
              setSettingsOpen(true);
            }}
          >
            <Settings className="w-3.5 h-3.5" />
            {canManageRoles || canManageLabels || canEditSettings
              ? 'Settings, Members & Roles'
              : 'Members, Roles & Labels'}
          </Button>
          {isOwnerRole && (
            <Button variant="danger" size="sm" onClick={handleDeleteProject}>
              <Trash2 className="w-3.5 h-3.5" />
              Delete
            </Button>
          )}
        </div>
      </div>

      {/* Module Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Link
          to={`/app/projects/${project.id}/chat`}
          className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] transition-colors flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-muted">
            <Hash className="w-4 h-4 text-primary" />
            <span className="text-[10px] font-mono tabular-nums">{project.channel_count} CH</span>
          </div>
          <div>
            <div className="text-[13px] font-semibold text-primary">Channels & Chat</div>
            <div className="text-[11px] text-secondary">Real-time messaging</div>
          </div>
        </Link>

        <Link
          to={`/app/projects/${project.id}/tasks`}
          className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] transition-colors flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-muted">
            <Calendar className="w-4 h-4 text-primary" />
            <span className="text-[10px] font-mono tabular-nums">{project.task_count} ITEMS</span>
          </div>
          <div>
            <div className="text-[13px] font-semibold text-primary">Notice Board</div>
            <div className="text-[11px] text-secondary">Calendar &amp; notices</div>
          </div>
        </Link>

        <Link
          to={`/app/projects/${project.id}/files`}
          className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] transition-colors flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-muted">
            <FolderOpen className="w-4 h-4 text-primary" />
            <span className="text-[10px] font-mono">DRIVE</span>
          </div>
          <div>
            <div className="text-[13px] font-semibold text-primary">Shared Drive</div>
            <div className="text-[11px] text-secondary">Docs, specs & assets</div>
          </div>
        </Link>

        <Link
          to={`/app/projects/${project.id}/github`}
          className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] transition-colors flex flex-col gap-2"
        >
          <div className="flex items-center justify-between text-muted">
            <GitBranch className="w-4 h-4 text-primary" />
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
          <div className="surface-card rounded-xl p-5">
            <div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--border-subtle)]">
              <h2 className="kicker">README.md</h2>
              {canEditSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsTab('general');
                    setSettingsOpen(true);
                  }}
                  className="text-[11px] font-mono text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Edit README
                </button>
              )}
            </div>
            <pre className="whitespace-pre-wrap font-sans text-sm text-secondary leading-relaxed">
              {project.readme ||
                'No README content yet. Document architecture and conventions here.'}
            </pre>
          </div>

          {/* Labels Quick Preview */}
          <div className="surface-card rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 kicker">
                <Tag className="w-3.5 h-3.5 text-[var(--accent)]" />
                Project Labels ({labels.length})
              </div>
              {canManageLabels && (
                <button
                  type="button"
                  onClick={() => {
                    setSettingsTab('labels');
                    setSettingsOpen(true);
                  }}
                  className="text-[11px] font-mono text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Manage Labels
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {labels.map((lb) => (
                <span
                  key={lb.id}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-mono font-medium rounded-[2px] border"
                  style={{
                    borderColor: `${lb.color}55`,
                    backgroundColor: `${lb.color}1a`,
                    color: lb.color,
                  }}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: lb.color }}
                  />
                  {lb.name}
                </span>
              ))}
            </div>
          </div>

          {/* AI Readiness Card */}
          <div className="surface-card rounded-xl p-5 space-y-2.5">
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
        <aside className="space-y-6">
          <div className="surface-card rounded-[3px] p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
              <h2 className="kicker flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5" />
                Project Members ({projMembers.length})
              </h2>
              {canInviteMembers && (
                <button
                  type="button"
                  onClick={() => setInviteOpen(true)}
                  className="text-[11px] font-mono text-[var(--accent)] hover:underline cursor-pointer"
                >
                  + Invite
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              {projMembers.map((pm) => {
                const roleColor = pm.role_color || '#7c3aed';
                const memberRoleName = pm.role_name || pm.role;
                const isMemberOwner = memberRoleName.toLowerCase() === 'owner';
                const canAssignThis =
                  canManageRoles &&
                  !isMemberOwner &&
                  (pm.user_id !== user?.id || isOwnerRole);

                return (
                  <div key={pm.id} className="flex items-center justify-between gap-2">
                    <Link
                      to={`/profile/${encodeURIComponent(pm.user.username)}`}
                      className="flex items-center gap-2 min-w-0 group"
                    >
                      <Avatar
                        name={pm.user.full_name}
                        avatarUrl={pm.user.avatar_url}
                        size="sm"
                        presence={getUserPresence(pm.user_id, pm.user.presence_status)}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-primary group-hover:underline truncate">
                          {pm.user.full_name}
                        </div>
                        <div className="text-[11px] text-muted truncate">
                          @{pm.user.username}
                        </div>
                      </div>
                    </Link>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {canAssignThis && roles.length > 0 ? (
                        <select
                          aria-label={`Role for ${pm.user.full_name}`}
                          value={pm.role_id || ''}
                          onChange={(e) => handleChangeMemberRole(pm.user_id, e.target.value)}
                          className="px-2 py-1 text-[11px] rounded-md bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                        >
                          {roles
                            .filter((r) => !r.is_owner || isOwnerRole)
                            .map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                        </select>
                      ) : (
                        <span
                          className="px-1.5 py-0.5 text-[10px] font-mono font-medium rounded-[2px] border"
                          style={{
                            borderColor: `${roleColor}55`,
                            backgroundColor: `${roleColor}18`,
                            color: roleColor,
                          }}
                        >
                          {memberRoleName}
                        </span>
                      )}

                      {canRemoveMembers && !isMemberOwner && pm.user_id !== user?.id && (
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(pm)}
                          aria-label={`Remove ${pm.user.full_name}`}
                          className="p-1 rounded-[2px] text-muted hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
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
                  <div
                    key={a.id}
                    className="text-xs border-l border-[var(--border-strong)] pl-2.5"
                  >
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

      {/* Invite Members Modal (by Username or Email) */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={`Invite Members to ${project.name}`}
        wide
      >
        <div className="space-y-5">
          <form onSubmit={handleSendInvite} className="space-y-3">
            <div className="relative">
              <Input
                label="Username or Email Address"
                placeholder="Search @username, name, or type email address..."
                value={inviteInput}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(e) => {
                  setInviteInput(e.target.value);
                  setSelectedUser(null);
                }}
                required={!selectedUser}
              />
              {searchingUsers && inviteInput.trim() && !selectedUser && (
                <div className="mt-1 px-3 py-2 text-xs text-muted rounded-xl border border-[var(--border-subtle)] surface-elevated">
                  Searching users...
                </div>
              )}
              {!searchingUsers && searchResults.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Matching users"
                  className="mt-1 rounded-xl surface-elevated border border-[var(--border-strong)] shadow-xl divide-y divide-[var(--border-subtle)] max-h-56 overflow-y-auto"
                >
                  {searchResults.map((u) => {
                    const alreadyMember = projMembers.some((m) => m.user_id === u.id);
                    const alreadyPending = invitations.some(
                      (i) => i.status === 'pending' && i.invited_user_id === u.id
                    );
                    const blocked = alreadyMember || alreadyPending;

                    return (
                      <button
                        key={u.id}
                        type="button"
                        role="option"
                        aria-selected={false}
                        disabled={blocked}
                        onClick={() => {
                          setSelectedUser(u);
                          setInviteInput(`@${u.username}`);
                          setSearchResults([]);
                        }}
                        className="w-full px-3 py-2 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-hover)] disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Avatar
                            name={u.full_name}
                            avatarUrl={u.avatar_url}
                            size="sm"
                            presence={getUserPresence(u.id, u.presence_status)}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-primary truncate">
                              {u.full_name}
                            </div>
                            <div className="text-[11px] text-muted truncate">
                              @{u.username}
                              {u.role_title ? ` · ${u.role_title}` : ''}
                            </div>
                          </div>
                        </div>
                        {alreadyMember ? (
                          <Badge>Already Member</Badge>
                        ) : alreadyPending ? (
                          <Badge tone="warning">Pending</Badge>
                        ) : (
                          <span className="text-[11px] text-[var(--accent)] font-medium">
                            Select
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
              {!searchingUsers &&
                inviteInput.trim().length > 0 &&
                !selectedUser &&
                searchResults.length === 0 && (
                  <div className="mt-1 px-3 py-2 text-xs text-muted rounded-xl border border-[var(--border-subtle)] surface-elevated">
                    No active registered user matched &ldquo;{inviteInput.trim()}&rdquo;. Enter an exact registered email address or @username.
                  </div>
                )}
            </div>

            {selectedUser && (
              <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-[var(--accent-soft)] border border-violet-500/30 text-xs">
                <span>
                  Inviting <strong>{selectedUser.full_name}</strong> (@{selectedUser.username})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedUser(null);
                    setInviteInput('');
                  }}
                  className="text-muted hover:text-primary cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-end gap-3">
              <div className="flex-1 flex flex-col gap-1.5">
                <label htmlFor="invite-role" className="text-xs font-medium text-secondary">
                  Assign Role
                </label>
                <select
                  id="invite-role"
                  value={inviteRoleId}
                  onChange={(e) => setInviteRoleId(e.target.value)}
                  className="px-3 py-2 text-sm rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                >
                  {roles
                    .filter((r) => !r.is_owner || isOwnerRole)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                </select>
              </div>
              <Button type="submit" loading={inviting}>
                <UserPlus className="w-4 h-4" />
                Send Invitation
              </Button>
            </div>
          </form>

          {/* Pending / Recent Invitations */}
          {invitations.length > 0 && (
            <div className="border-t border-[var(--border-subtle)] pt-4 space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                Invitations
              </h3>
              <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] overflow-hidden max-h-48 overflow-y-auto">
                {invitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-primary truncate">
                        {inv.invited_user
                          ? `${inv.invited_user.full_name} (@${inv.invited_user.username})`
                          : inv.invited_username
                          ? `@${inv.invited_username}`
                          : inv.invited_email}
                      </div>
                      <div className="text-[11px] text-muted">
                        Role: {inv.role_name}
                        {inv.inviter ? ` · Sent by ${inv.inviter.full_name}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge
                        tone={
                          inv.status === 'accepted'
                            ? 'success'
                            : inv.status === 'pending'
                            ? 'accent'
                            : 'neutral'
                        }
                        className="capitalize"
                      >
                        {inv.status}
                      </Badge>
                      {inv.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => handleRevokeInvite(inv.id)}
                          className="text-[11px] text-rose-400 hover:underline cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Project Settings, Labels & Role Management Modal */}
      <Modal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        title="Project Governance & Settings"
        wide
      >
        <div className="space-y-5">
          {/* Modal Tabs */}
          <div className="flex flex-wrap items-center gap-1 border-b border-[var(--border-subtle)] pb-2">
            {canEditSettings && (
              <button
                type="button"
                onClick={() => setSettingsTab('general')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  settingsTab === 'general'
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-secondary hover:bg-[var(--bg-hover)]'
                }`}
              >
                General Settings
              </button>
            )}
            <button
              type="button"
              onClick={() => setSettingsTab('members')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                settingsTab === 'members'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-secondary hover:bg-[var(--bg-hover)]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Members ({projMembers.length})
            </button>
            <button
              type="button"
              onClick={() => setSettingsTab('labels')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                settingsTab === 'labels'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-secondary hover:bg-[var(--bg-hover)]'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              Labels ({labels.length})
            </button>
            <button
              type="button"
              onClick={() => setSettingsTab('roles')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                settingsTab === 'roles'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-secondary hover:bg-[var(--bg-hover)]'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              Roles & Permissions ({roles.length})
            </button>
          </div>

          {/* Tab: Members inside Project Settings */}
          {settingsTab === 'members' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-primary">Project Members</h3>
                  <p className="text-[11px] text-secondary">
                    Collaborators added here get access only to {project.name} according to their role.
                  </p>
                </div>
                {canInviteMembers && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setSettingsOpen(false);
                      setInviteOpen(true);
                    }}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Invite Member
                  </Button>
                )}
              </div>

              <div className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] overflow-hidden max-h-72 overflow-y-auto">
                {projMembers.map((pm) => {
                  const roleColor = pm.role_color || '#7c3aed';
                  const memberRoleName = pm.role_name || pm.role;
                  const isMemberOwner = memberRoleName.toLowerCase() === 'owner';
                  const canAssignThis =
                    canManageRoles &&
                    !isMemberOwner &&
                    (pm.user_id !== user?.id || isOwnerRole);

                  return (
                    <div key={pm.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar
                          name={pm.user.full_name}
                          avatarUrl={pm.user.avatar_url}
                          size="sm"
                          presence={getUserPresence(pm.user_id, pm.user.presence_status)}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-primary truncate">
                            {pm.user.full_name}
                          </div>
                          <div className="text-[11px] text-muted truncate">@{pm.user.username}</div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {canAssignThis && roles.length > 0 ? (
                          <select
                            aria-label={`Settings role for ${pm.user.full_name}`}
                            value={pm.role_id || ''}
                            onChange={(e) => handleChangeMemberRole(pm.user_id, e.target.value)}
                            className="px-2 py-1 text-[11px] rounded-md bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                          >
                            {roles
                              .filter((r) => !r.is_owner || isOwnerRole)
                              .map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.name}
                                </option>
                              ))}
                          </select>
                        ) : (
                          <span
                            className="px-1.5 py-0.5 text-[10px] font-mono font-medium rounded-[2px] border"
                            style={{
                              borderColor: `${roleColor}55`,
                              backgroundColor: `${roleColor}18`,
                              color: roleColor,
                            }}
                          >
                            {memberRoleName}
                          </span>
                        )}

                        {canRemoveMembers && !isMemberOwner && pm.user_id !== user?.id && (
                          <button
                            type="button"
                            onClick={() => handleRemoveMember(pm)}
                            aria-label={`Remove ${pm.user.full_name}`}
                            className="p-1 rounded-[2px] text-muted hover:text-[var(--danger)] hover:bg-[var(--bg-hover)] cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tab 1: General */}
          {settingsTab === 'general' && canEditSettings && (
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
          )}

          {/* Tab 2: Labels Management */}
          {settingsTab === 'labels' && projectId && (
            <LabelManagerPanel
              projectId={projectId}
              labels={labels}
              canManageLabels={canManageLabels}
              onLabelsChange={setLabels}
            />
          )}

          {/* Tab 3: Custom Roles & Permissions */}
          {settingsTab === 'roles' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Role List */}
              <div className="space-y-3">
                <div className="space-y-1">
                  {roles.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => selectRole(r)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs text-left border cursor-pointer transition-colors ${
                        selectedRoleId === r.id
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-primary font-semibold'
                          : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-secondary hover:text-primary'
                      }`}
                    >
                      <span className="flex items-center gap-2 truncate">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: r.color }}
                        />
                        <span className="truncate">{r.name}</span>
                      </span>
                      <span className="text-[10px] text-muted">{r.member_count}</span>
                    </button>
                  ))}
                </div>

                {canManageRoles && (
                  <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-2">
                    <div className="text-[11px] font-semibold text-primary">New Custom Role</div>
                    <input
                      value={newRoleName}
                      onChange={(e) => setNewRoleName(e.target.value)}
                      placeholder="e.g., QA Lead, Security..."
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-primary"
                    />
                    <div className="flex items-center justify-between gap-2">
                      <input
                        type="color"
                        value={newRoleColor}
                        onChange={(e) => setNewRoleColor(e.target.value)}
                        aria-label="New role color"
                        className="w-7 h-7 rounded cursor-pointer bg-transparent border-0"
                      />
                      <Button
                        size="sm"
                        loading={creatingRole}
                        disabled={!newRoleName.trim()}
                        onClick={() => handleCreateCustomRole()}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Create Role
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              {/* Role Permission Matrix */}
              {selectedRole && (
                <div className="md:col-span-2 p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)] space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        disabled={!canManageRoles || selectedRole.is_owner}
                        value={roleColorDraft}
                        onChange={(e) => setRoleColorDraft(e.target.value)}
                        aria-label="Role color"
                        className="w-7 h-7 rounded cursor-pointer bg-transparent border-0 disabled:opacity-50"
                      />
                      <input
                        disabled={!canManageRoles || selectedRole.is_owner}
                        value={roleNameDraft}
                        onChange={(e) => setRoleNameDraft(e.target.value)}
                        aria-label="Role name"
                        className="px-2.5 py-1 text-sm font-semibold rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-primary disabled:opacity-60"
                      />
                      {selectedRole.is_owner && <Badge tone="accent">Protected Owner</Badge>}
                    </div>

                    {canManageRoles && (
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleCreateCustomRole(selectedRole.id)}
                        >
                          <Copy className="w-3.5 h-3.5" />
                          Duplicate
                        </Button>
                        {!selectedRole.is_system && !selectedRole.is_owner && (
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => handleDeleteRole(selectedRole)}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-4 max-h-80 overflow-y-auto pr-1 scroll-region">
                    {PERMISSION_GROUPS.map((grp) => (
                      <div key={grp.title} className="space-y-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                          {grp.title}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {grp.items.map((perm) => {
                            const checked = selectedRole.is_owner || Boolean(rolePermsDraft[perm.key]);
                            const locked =
                              !canManageRoles ||
                              selectedRole.is_owner ||
                              (perm.key === 'manage_roles' && !isOwnerRole);

                            return (
                              <label
                                key={perm.key}
                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                                  checked
                                    ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)]/40 text-primary'
                                    : 'border-[var(--border-subtle)] text-secondary'
                                } ${locked ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'}`}
                              >
                                <input
                                  type="checkbox"
                                  disabled={locked}
                                  checked={checked}
                                  onChange={(e) =>
                                    setRolePermsDraft((prev) => ({
                                      ...prev,
                                      [perm.key]: e.target.checked,
                                    }))
                                  }
                                  className="accent-[var(--accent)]"
                                />
                                <span>{perm.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  {canManageRoles && !selectedRole.is_owner && (
                    <div className="flex justify-end pt-2 border-t border-[var(--border-subtle)]">
                      <Button size="sm" loading={savingRole} onClick={handleSaveRole}>
                        Save Role & Permissions
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
