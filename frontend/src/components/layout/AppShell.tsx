import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronDown,
  FolderOpen,
  GitBranch,
  Hash,
  KanbanSquare,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useWS } from '../../contexts/WebSocketContext';
import { useToast } from '../../contexts/ToastContext';
import { apiFetch } from '../../api/client';
import { Avatar, Button, Input, Modal, Textarea } from '../ui/Primitives';
import { GlobalSearchModal } from '../GlobalSearchModal';
import { NotificationBell } from '../NotificationBell';

export function AppShell() {
  const { user, logout } = useAuth();
  const { resolvedTheme, toggleQuick } = useTheme();
  const {
    workspaces,
    activeWorkspace,
    projects,
    pendingInvites,
    selectWorkspace,
    refreshWorkspaces,
    refreshProjects,
  } = useWorkspace();
  const { connected: wsConnected } = useWS();
  const { pushToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false);
  const [newWsOpen, setNewWsOpen] = useState(false);
  const [newProjOpen, setNewProjOpen] = useState(false);

  // Create workspace form
  const [wsName, setWsName] = useState('');
  const [wsDesc, setWsDesc] = useState('');
  const [wsCreating, setWsCreating] = useState(false);

  // Create project form
  const [projName, setProjName] = useState('');
  const [projKey, setProjKey] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projCreating, setProjCreating] = useState(false);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Detect active project from URL
  const projectMatch = location.pathname.match(/\/app\/projects\/([^/]+)/);
  const activeProjectId = projectMatch ? projectMatch[1] : null;
  const activeProject = projects.find((p) => p.id === activeProjectId) || null;

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wsName.trim()) return;
    setWsCreating(true);
    try {
      const created = await apiFetch<{ id: string; name: string }>('/workspaces', {
        method: 'POST',
        body: JSON.stringify({ name: wsName, description: wsDesc }),
      });
      await refreshWorkspaces();
      selectWorkspace(created.id);
      setNewWsOpen(false);
      setWsName('');
      setWsDesc('');
      pushToast(`Workspace "${created.name}" created`, 'success');
      navigate('/app');
    } catch (err: any) {
      pushToast(err.message || 'Failed to create workspace', 'error');
    } finally {
      setWsCreating(false);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !projName.trim() || !projKey.trim()) return;
    setProjCreating(true);
    try {
      const created = await apiFetch<{ id: string; name: string }>(
        `/workspaces/${activeWorkspace.id}/projects`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: projName,
            key: projKey.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12),
            description: projDesc,
          }),
        }
      );
      await refreshProjects();
      setNewProjOpen(false);
      setProjName('');
      setProjKey('');
      setProjDesc('');
      pushToast(`Project "${created.name}" created`, 'success');
      navigate(`/app/projects/${created.id}`);
    } catch (err: any) {
      pushToast(err.message || 'Failed to create project', 'error');
    } finally {
      setProjCreating(false);
    }
  };

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-sm transition-colors ${
      isActive
        ? 'bg-[var(--bg-active)] text-primary font-medium'
        : 'text-secondary hover:text-primary hover:bg-[var(--bg-hover)]'
    }`;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] select-none">
      {/* Workspace Switcher */}
      <div className="p-3 border-b border-[var(--border-subtle)] relative">
        <button
          type="button"
          onClick={() => setWsDropdownOpen((v) => !v)}
          aria-expanded={wsDropdownOpen}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center text-white text-xs font-bold shrink-0"
              style={{ backgroundColor: activeWorkspace?.icon_color || '#6366f1' }}
            >
              {(activeWorkspace?.name || 'D')[0].toUpperCase()}
            </div>
            <div className="text-left min-w-0">
              <div className="text-sm font-semibold text-primary truncate">
                {activeWorkspace?.name || 'Select Workspace'}
              </div>
              <div className="text-[11px] text-muted truncate capitalize">
                {activeWorkspace?.current_user_role || 'member'} · {activeWorkspace?.member_count || 0} members
              </div>
            </div>
          </div>
          <ChevronDown className="w-4 h-4 text-muted shrink-0" />
        </button>

        {wsDropdownOpen && (
          <div className="absolute left-3 right-3 top-16 z-40 rounded-xl surface-elevated shadow-2xl p-1.5 space-y-1">
            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted">
              Workspaces
            </div>
            {workspaces.map((ws) => (
              <button
                key={ws.id}
                type="button"
                onClick={() => {
                  selectWorkspace(ws.id);
                  setWsDropdownOpen(false);
                  navigate('/app');
                }}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-sm text-left cursor-pointer ${
                  ws.id === activeWorkspace?.id
                    ? 'bg-[var(--accent-soft)] text-primary font-medium'
                    : 'hover:bg-[var(--bg-hover)] text-secondary'
                }`}
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: ws.icon_color }}
                />
                <span className="truncate flex-1">{ws.name}</span>
              </button>
            ))}
            <div className="border-t border-[var(--border-subtle)] pt-1 mt-1">
              <button
                type="button"
                onClick={() => {
                  setWsDropdownOpen(false);
                  setNewWsOpen(true);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Create workspace
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Primary Nav */}
      <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto p-3 space-y-5 scroll-region">
        <div className="space-y-1">
          <NavLink to="/app" end className={navLinkClass}>
            <LayoutDashboard className="w-4 h-4 shrink-0" />
            <span>Overview</span>
          </NavLink>
          <NavLink to="/app/notifications" className={navLinkClass}>
            <Bell className="w-4 h-4 shrink-0" />
            <span>Notifications</span>
          </NavLink>
          <NavLink to="/app/settings" className={navLinkClass}>
            <Settings className="w-4 h-4 shrink-0" />
            <span>Settings & Team</span>
          </NavLink>
        </div>

        {/* Projects List */}
        <div>
          <div className="flex items-center justify-between px-2 mb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Projects
            </span>
            <button
              type="button"
              onClick={() => setNewProjOpen(true)}
              aria-label="Create project"
              className="p-1 rounded hover:bg-[var(--bg-hover)] text-muted hover:text-primary cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="space-y-1">
            {projects.length === 0 && (
              <p className="px-2.5 py-2 text-xs text-muted">No projects yet</p>
            )}
            {projects.map((p) => {
              const isCurrent = p.id === activeProjectId;
              return (
                <div key={p.id} className="space-y-0.5">
                  <Link
                    to={`/app/projects/${p.id}`}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-sm transition-colors ${
                      isCurrent
                        ? 'bg-[var(--bg-active)] text-primary font-medium'
                        : 'text-secondary hover:text-primary hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-sm shrink-0"
                      style={{ backgroundColor: p.color }}
                    />
                    <span className="truncate flex-1">{p.name}</span>
                    <span className="text-[10px] font-mono text-muted">{p.key}</span>
                  </Link>

                  {isCurrent && (
                    <div className="pl-5 pr-1 py-0.5 space-y-0.5 border-l border-[var(--border-subtle)] ml-3.5">
                      <NavLink to={`/app/projects/${p.id}`} end className={navLinkClass}>
                        <Terminal className="w-3.5 h-3.5 shrink-0" />
                        <span>Summary</span>
                      </NavLink>
                      <NavLink to={`/app/projects/${p.id}/chat`} className={navLinkClass}>
                        <Hash className="w-3.5 h-3.5 shrink-0" />
                        <span>Chat & DMs</span>
                      </NavLink>
                      <NavLink to={`/app/projects/${p.id}/tasks`} className={navLinkClass}>
                        <KanbanSquare className="w-3.5 h-3.5 shrink-0" />
                        <span>Kanban Board</span>
                      </NavLink>
                      <NavLink to={`/app/projects/${p.id}/files`} className={navLinkClass}>
                        <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                        <span>Files</span>
                      </NavLink>
                      <NavLink to={`/app/projects/${p.id}/github`} className={navLinkClass}>
                        <GitBranch className="w-3.5 h-3.5 shrink-0" />
                        <span>GitHub</span>
                      </NavLink>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {pendingInvites.length > 0 && (
          <div className="p-2.5 rounded-xl bg-[var(--accent-soft)] border border-indigo-500/25">
            <div className="text-xs font-semibold text-primary mb-1">
              {pendingInvites.length} Pending Invite{pendingInvites.length > 1 ? 's' : ''}
            </div>
            <Link
              to={`/invite/${pendingInvites[0].token}`}
              className="text-xs text-[var(--accent)] hover:underline font-medium"
            >
              Review invitation →
            </Link>
          </div>
        )}
      </nav>

      {/* Current User Footer */}
      <div className="p-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <Link to="/app/settings" className="flex items-center gap-2.5 min-w-0 flex-1 hover:opacity-90">
          <Avatar
            name={user?.full_name || 'User'}
            avatarUrl={user?.avatar_url}
            presence={wsConnected ? (user?.presence_status || 'online') : 'offline'}
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-primary truncate">{user?.full_name}</div>
            <div className="text-[11px] text-muted truncate">@{user?.username}</div>
          </div>
        </Link>
        <button
          type="button"
          onClick={logout}
          aria-label="Sign out"
          title="Sign out"
          className="p-2 rounded-lg text-muted hover:text-rose-400 hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="h-[100dvh] flex overflow-hidden surface-canvas">
      {/* Desktop Sidebar */}
      <aside className="hidden md:block w-64 shrink-0 h-full">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex">
          <div className="w-72 max-w-[85vw] h-full shadow-2xl">{sidebarContent}</div>
          <div
            className="flex-1 bg-black/60"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Top Bar */}
        <header className="h-13 shrink-0 px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden p-2 rounded-lg hover:bg-[var(--bg-hover)] text-secondary cursor-pointer"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <div className="flex items-center gap-2 text-xs text-secondary truncate">
              <span className="font-semibold text-primary truncate">
                {activeWorkspace?.name || 'DevSpace'}
              </span>
              {activeProject && (
                <>
                  <span className="text-muted">/</span>
                  <span className="font-medium text-primary truncate">{activeProject.name}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-xs text-secondary cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Search</span>
              <kbd className="hidden lg:inline text-[10px] px-1 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                ⌘K
              </kbd>
            </button>

            <span
              title={wsConnected ? 'Real-time WebSocket connected' : 'Reconnecting WebSocket...'}
              className={`hidden sm:inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] border border-[var(--border-subtle)] ${
                wsConnected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  wsConnected ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
                }`}
              />
              {wsConnected ? 'Live' : 'Syncing'}
            </span>

            <button
              type="button"
              onClick={toggleQuick}
              aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg hover:bg-[var(--bg-hover)] text-secondary hover:text-primary cursor-pointer"
            >
              {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <NotificationBell />
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 min-h-0 overflow-y-auto scroll-region">
          <Outlet />
        </main>
      </div>

      <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />

      {/* Create Workspace Modal */}
      <Modal open={newWsOpen} onClose={() => setNewWsOpen(false)} title="Create Workspace">
        <form onSubmit={handleCreateWorkspace} className="space-y-4">
          <Input
            label="Workspace Name"
            placeholder="e.g., Platform Engineering"
            value={wsName}
            onChange={(e) => setWsName(e.target.value)}
            required
          />
          <Textarea
            label="Description"
            placeholder="What is this workspace for?"
            rows={3}
            value={wsDesc}
            onChange={(e) => setWsDesc(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setNewWsOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={wsCreating}>
              Create Workspace
            </Button>
          </div>
        </form>
      </Modal>

      {/* Create Project Modal */}
      <Modal open={newProjOpen} onClose={() => setNewProjOpen(false)} title="Create Project">
        <form onSubmit={handleCreateProject} className="space-y-4">
          <Input
            label="Project Name"
            placeholder="e.g., Realtime Gateway"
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
          <Input
            label="Project Key"
            placeholder="e.g., RTG"
            value={projKey}
            onChange={(e) => setProjKey(e.target.value.toUpperCase())}
            maxLength={12}
            required
          />
          <Textarea
            label="Description"
            placeholder="Goals, tech stack, and scope..."
            rows={3}
            value={projDesc}
            onChange={(e) => setProjDesc(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setNewProjOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={projCreating}>
              Create Project
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
