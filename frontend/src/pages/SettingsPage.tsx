import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Lock, Monitor, Moon, Sparkles, Sun } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useTheme, ThemeChoice } from '../contexts/ThemeContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useToast } from '../contexts/ToastContext';
import { AIStatus } from '../types';
import { Badge, Button, Input, Textarea } from '../components/ui/Primitives';

export function SettingsPage() {
  const { user, refreshUser } = useAuth();
  const { theme, setTheme, resolvedTheme } = useTheme();
  const { activeWorkspace, refreshWorkspaces } = useWorkspace();
  const { pushToast } = useToast();

  // Profile
  const [fullName, setFullName] = useState(user?.full_name || '');
  const [username, setUsername] = useState(user?.username || '');
  const [roleTitle, setRoleTitle] = useState(user?.role_title || '');
  const [statusText, setStatusText] = useState(user?.status_text || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [savingProfile, setSavingProfile] = useState(false);

  // Private Workspace Settings (owner-only)
  const [wsName, setWsName] = useState(activeWorkspace?.name || '');
  const [wsDesc, setWsDesc] = useState(activeWorkspace?.description || '');
  const [savingWs, setSavingWs] = useState(false);

  // AI status
  const [aiStatus, setAiStatus] = useState<AIStatus | null>(null);

  const isWsOwner = Boolean(activeWorkspace && user && activeWorkspace.owner_id === user.id);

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
    }
    apiFetch<AIStatus>('/ai/status', { cacheTtlMs: 120000 })
      .then(setAiStatus)
      .catch(() => {});
  }, [activeWorkspace?.id]);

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
    if (!activeWorkspace || !isWsOwner) return;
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

  return (
    <div className="px-6 sm:px-10 py-6 sm:py-8 max-w-4xl mx-auto space-y-7">
      <div className="pb-4 border-b border-[var(--border-subtle)]">
        <div className="kicker mb-1">Configuration</div>
        <h1 className="text-2xl font-semibold tracking-tight text-primary">Settings</h1>
        <p className="text-xs text-secondary mt-0.5">
          Developer profile, appearance, private workspace preferences, and integrations.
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

      {/* Private Workspace Settings (Owner Only) */}
      {activeWorkspace && isWsOwner && (
        <section className="surface-card rounded-xl p-5 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <h2 className="kicker">Private Workspace · {activeWorkspace.name}</h2>
            <Badge tone="accent" className="inline-flex items-center gap-1 uppercase">
              <Lock className="w-3 h-3" />
              Owner Only
            </Badge>
          </div>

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

          <div className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] px-4 py-3 text-xs text-secondary leading-relaxed flex items-start gap-2.5">
            <Lock className="w-4 h-4 text-muted shrink-0 mt-0.5" />
            <div>
              <div className="font-medium text-primary mb-0.5">Workspace Isolation Active</div>
              Your workspace is strictly private to your account. Collaboration happens per project
              only — open any project&apos;s <strong className="text-primary">Settings → Members</strong> tab to invite collaborators by email or username without granting access to your workspace.
            </div>
          </div>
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
