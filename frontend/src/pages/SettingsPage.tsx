import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Monitor, Moon, Sparkles, Sun, Trash2, UserPlus } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useTheme, ThemeChoice } from '../contexts/ThemeContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useToast } from '../contexts/ToastContext';
import { AIStatus, WorkspaceInvitation } from '../types';
import { Avatar, Badge, Button, Input, Textarea } from '../components/ui/Primitives';

export function SettingsPage() {
  const { user, refreshUser } = useAuth();
  const { theme, setTheme, resolvedTheme } = useTheme();
  const { activeWorkspace, members, refreshWorkspaces, refreshMembers } = useWorkspace();
  const { pushToast } = useToast();

  // Profile
  const [fullName, setFullName] = useState(user?.full_name || '');
  const [username, setUsername] = useState(user?.username || '');
  const [roleTitle, setRoleTitle] = useState(user?.role_title || '');
  const [statusText, setStatusText] = useState(user?.status_text || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Workspace Settings
  const [wsName, setWsName] = useState(activeWorkspace?.name || '');
  const [wsDesc, setWsDesc] = useState(activeWorkspace?.description || '');
  const [savingWs, setSavingWs] = useState(false);

  // Invites
  const [invites, setInvites] = useState<WorkspaceInvitation[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'member' | 'admin'>('member');
  const [inviting, setInviting] = useState(false);

  // AI status
  const [aiStatus, setAiStatus] = useState<AIStatus | null>(null);

  const isWsAdmin =
    activeWorkspace?.current_user_role === 'owner' || activeWorkspace?.current_user_role === 'admin';

  useEffect(() => {
    if (user) {
      setFullName(user.full_name);
      setUsername(user.username);
      setRoleTitle(user.role_title || '');
      setStatusText(user.status_text || '');
      setBio(user.bio || '');
    }
  }, [user]);

  useEffect(() => {
    if (activeWorkspace) {
      setWsName(activeWorkspace.name);
      setWsDesc(activeWorkspace.description || '');
      if (isWsAdmin) {
        apiFetch<WorkspaceInvitation[]>(`/workspaces/${activeWorkspace.id}/invitations`)
          .then(setInvites)
          .catch(() => {});
      }
    }
    apiFetch<AIStatus>('/ai/status')
      .then(setAiStatus)
      .catch(() => {});
  }, [activeWorkspace?.id, isWsAdmin]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: fullName,
          username,
          role_title: roleTitle,
          status_text: statusText,
          bio,
          theme_preference: theme,
        }),
      });
      await refreshUser();
      pushToast('Profile saved', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to update profile', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace) return;
    setSavingWs(true);
    try {
      await apiFetch(`/workspaces/${activeWorkspace.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: wsName, description: wsDesc }),
      });
      await refreshWorkspaces();
      pushToast('Workspace updated', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to update workspace', 'error');
    } finally {
      setSavingWs(false);
    }
  };

  const handleRoleChange = async (memberUserId: string, role: 'admin' | 'member') => {
    if (!activeWorkspace) return;
    try {
      await apiFetch(`/workspaces/${activeWorkspace.id}/members/${memberUserId}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      await refreshMembers();
      pushToast('Member role updated', 'success');
    } catch (err: any) {
      pushToast(err.message || 'Failed to change role', 'error');
    }
  };

  const handleRemoveMember = async (memberUserId: string) => {
    if (!activeWorkspace || !window.confirm('Remove this member from the workspace?')) return;
    try {
      await apiFetch(`/workspaces/${activeWorkspace.id}/members/${memberUserId}`, {
        method: 'DELETE',
      });
      await refreshMembers();
      pushToast('Member removed', 'info');
    } catch (err: any) {
      pushToast(err.message || 'Failed to remove member', 'error');
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !inviteEmail.trim()) return;
    setInviting(true);
    try {
      const inv = await apiFetch<WorkspaceInvitation>(
        `/workspaces/${activeWorkspace.id}/invitations`,
        {
          method: 'POST',
          body: JSON.stringify({ identifier: inviteEmail.trim(), role: inviteRole }),
        }
      );
      setInvites((prev) => [inv, ...prev]);
      setInviteEmail('');
      pushToast(`Invitation created for ${inv.email}`, 'success');
    } catch (err: any) {
      pushToast(err.message || 'Invitation failed', 'error');
    } finally {
      setInviting(false);
    }
  };

  return (
    <div className="px-6 sm:px-10 py-6 sm:py-8 max-w-4xl mx-auto space-y-7">
      <div className="pb-4 border-b border-[var(--border-subtle)]">
        <div className="kicker mb-1">Configuration</div>
        <h1 className="text-2xl font-semibold tracking-tight text-primary">Settings</h1>
        <p className="text-xs text-secondary mt-0.5">
          Developer profile, appearance, workspace members, and integrations.
        </p>
      </div>

      {/* Appearance */}
      <section className="surface-card rounded-xl p-5 space-y-3">
        <h2 className="kicker">Appearance</h2>
        <p className="text-xs text-secondary">
          Choose how OUTPOST renders. System mode automatically matches your OS preference.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {(
            [
              ['system', `System (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`, Monitor],
              ['dark', 'Obsidian Dark', Moon],
              ['light', 'Minimal Light', Sun],
            ] as [ThemeChoice, string, any][]
          ).map(([val, label, Icon]) => (
            <button
              key={val}
              type="button"
              onClick={() => setTheme(val)}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                theme === val
                  ? 'bg-[var(--bg-active)] border-[var(--border-strong)] text-primary'
                  : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-secondary hover:text-primary'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* Profile */}
      <section className="surface-card rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="kicker">User Profile</h2>
          <Link
            to="/profile"
            className="text-xs font-medium text-secondary hover:text-primary transition-colors"
          >
            View My Profile →
          </Link>
        </div>
        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Input
              label="Full Name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />
            <Input
              label="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
            <Input
              label="Role / Title"
              placeholder="e.g., Staff Systems Engineer"
              value={roleTitle}
              onChange={(e) => setRoleTitle(e.target.value)}
            />
            <Input
              label="Status Message"
              placeholder="e.g., Shipping v2.4"
              value={statusText}
              onChange={(e) => setStatusText(e.target.value)}
            />
          </div>
          <Textarea
            label="Bio"
            rows={3}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Tell your team what you work on..."
          />
          <div className="flex justify-end">
            <Button type="submit" loading={savingProfile}>
              Save Profile
            </Button>
          </div>
        </form>
      </section>

      {/* Workspace Settings & Members */}
      {activeWorkspace && (
        <section className="surface-card rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="kicker">Workspace · {activeWorkspace.name}</h2>
            <Badge tone="accent" className="uppercase">
              {activeWorkspace.current_user_role}
            </Badge>
          </div>

          {isWsAdmin && (
            <form onSubmit={handleSaveWorkspace} className="space-y-3 pb-4 border-b border-[var(--border-subtle)]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Workspace Name"
                  value={wsName}
                  onChange={(e) => setWsName(e.target.value)}
                  required
                />
                <Input
                  label="Description"
                  value={wsDesc}
                  onChange={(e) => setWsDesc(e.target.value)}
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" loading={savingWs}>
                  Update Workspace
                </Button>
              </div>
            </form>
          )}

          {/* Member Management */}
          <div className="space-y-3">
            <h3 className="kicker">Members ({members.length})</h3>
            <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl overflow-hidden">
              {members.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <Link
                    to={`/profile/${encodeURIComponent(m.user.username)}`}
                    className="flex items-center gap-2.5 group min-w-0"
                  >
                    <Avatar name={m.user.full_name} avatarUrl={m.user.avatar_url} size="sm" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-primary group-hover:underline truncate">
                        {m.user.full_name}
                        <span className="ml-1.5 font-mono font-normal text-[11px] text-muted">
                          @{m.user.username}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted truncate">{m.user.email}</div>
                    </div>
                  </Link>
                  <div className="flex items-center gap-2">
                    {isWsAdmin && m.role !== 'owner' ? (
                      <>
                        <select
                          aria-label={`Role for ${m.user.full_name}`}
                          value={m.role}
                          onChange={(e) =>
                            handleRoleChange(m.user_id, e.target.value as 'admin' | 'member')
                          }
                          className="px-2 py-1 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                        >
                          <option value="member">Member</option>
                          <option value="admin">Admin</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => handleRemoveMember(m.user_id)}
                          aria-label={`Remove ${m.user.full_name}`}
                          className="p-1.5 rounded hover:bg-[var(--bg-hover)] text-muted hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <Badge className="capitalize">{m.role}</Badge>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {isWsAdmin && (
            <div className="space-y-3 pt-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">
                Invite Teammates
              </h3>
              <form onSubmit={handleInvite} className="flex flex-col sm:flex-row gap-2">
                <div className="flex-1">
                  <Input
                    type="text"
                    placeholder="@username or teammate@company.dev"
                    aria-label="Teammate username or email"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    required
                  />
                </div>
                <select
                  aria-label="Invite role"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as any)}
                  className="px-3 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary"
                >
                  <option value="member">Member</option>
                  <option value="admin">Admin</option>
                </select>
                <Button type="submit" loading={inviting}>
                  <UserPlus className="w-4 h-4" />
                  Send Invite
                </Button>
              </form>

              {invites.length > 0 && (
                <div className="space-y-1.5 pt-2">
                  {invites.slice(0, 5).map((inv) => (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[3px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs"
                    >
                      <span className="text-primary">{inv.email}</span>
                      <div className="flex items-center gap-2">
                        <Badge className="capitalize">{inv.role}</Badge>
                        <Badge tone={inv.status === 'accepted' ? 'success' : 'neutral'}>
                          {inv.status}
                        </Badge>
                        {inv.status === 'pending' && (
                          <code className="text-[10px] text-muted">/invite/{inv.token}</code>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* AI-Ready Module Status */}
      <section className="surface-card rounded-xl p-5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold text-primary flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
            AI Assistant Module (Ollama Integration)
          </h2>
          <Badge tone={aiStatus?.connected ? 'success' : 'neutral'}>
            {aiStatus?.connected ? 'Ollama Connected' : 'Not Enabled'}
          </Badge>
        </div>
        <p className="text-xs text-secondary leading-relaxed">
          {aiStatus?.message ||
            'Configure AI_ENABLED=true and run Ollama locally to enable document summarisation, semantic search, and project briefs.'}
        </p>
        <pre className="p-2.5 rounded-[3px] bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11px] font-mono text-secondary">
          AI_ENABLED=true{'\n'}
          OLLAMA_BASE_URL={aiStatus?.base_url || 'https://your-ollama-endpoint'}{'\n'}
          OLLAMA_MODEL={aiStatus?.model || 'llama3.1'}
        </pre>
      </section>
    </div>
  );
}
