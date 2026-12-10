import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  Calendar,
  ChevronDown,
  FolderOpen,
  GitBranch,
  Hash,
  LayoutGrid,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  Share2,
  Sun,
  Terminal,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { useWorkspace } from '../../contexts/WorkspaceContext';
import { useWS } from '../../contexts/WebSocketContext';
import { useToast } from '../../contexts/ToastContext';
import { apiFetch } from '../../api/client';
import { PresenceStatus } from '../../types';
import { Avatar, Badge, Button, Input, Modal, PresenceDot, Textarea } from '../ui/Primitives';
import { GlobalSearchModal } from '../GlobalSearchModal';
import { NotificationBell } from '../NotificationBell';
import { BrandLogo } from '../ui/BrandLogo';
import { AccountDropdown } from './AccountDropdown';

const SIDEBAR_STORAGE_KEY = 'devspace_sidebar_collapsed';

export function AppShell() {
  const { user, logout } = useAuth();
  const { resolvedTheme, toggleQuick } = useTheme();
  const {
    workspaces,
    activeWorkspace,
    projects,
    sharedProjects,
    pendingProjectInvites,
    selectWorkspace,
    refreshWorkspaces,
    refreshProjects,
    refreshSharedProjects,
    refreshProjectInvites,
  } = useWorkspace();
  const { connected: wsConnected, getUserPresence, updatePresence, subscribe } = useWS();
  const { pushToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();

  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false);
  const [presenceMenuOpen, setPresenceMenuOpen] = useState(false);
  const wsDropdownRef = useRef<HTMLDivElement>(null);
  const presenceMenuRef = useRef<HTMLDivElement>(null);
  const [newWsOpen, setNewWsOpen] = useState(false);
  const [workspacesModalOpen, setWorkspacesModalOpen] = useState(false);
  const [newProjOpen, setNewProjOpen] = useState(false);

  const [wsName, setWsName] = useState('');
  const [wsDesc, setWsDesc] = useState('');
  const [wsCreating, setWsCreating] = useState(false);

  const [projName, setProjName] = useState('');
  const [projKey, setProjKey] = useState('');
  const [projDesc, setProjDesc] = useState('');
  const [projCreating, setProjCreating] = useState(false);

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  useEffect(() => {
    setMobileNavOpen(false);
    setPresenceMenuOpen(false);
    setWsDropdownOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!wsDropdownOpen && !presenceMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (wsDropdownOpen && wsDropdownRef.current && !wsDropdownRef.current.contains(target)) {
        setWsDropdownOpen(false);
      }
      if (presenceMenuOpen && presenceMenuRef.current && !presenceMenuRef.current.contains(target)) {
        setPresenceMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setWsDropdownOpen(false);
        setPresenceMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [wsDropdownOpen, presenceMenuOpen]);

  const refreshProjectsRef = useRef(refreshProjects);
  refreshProjectsRef.current = refreshProjects;
  const refreshSharedProjectsRef = useRef(refreshSharedProjects);
  refreshSharedProjectsRef.current = refreshSharedProjects;
  const refreshProjectInvitesRef = useRef(refreshProjectInvites);
  refreshProjectInvitesRef.current = refreshProjectInvites;

  useEffect(() => {
    if (!user) return;
    const onInvitesChanged = () => {
      refreshProjectInvitesRef.current(true);
      refreshSharedProjectsRef.current();
    };
    window.addEventListener('devspace:invitations-changed', onInvitesChanged);
    const unsub = subscribe((ev) => {
      if (ev.type === 'notification:new' && ev.notification?.type === 'invitation') {
        refreshProjectInvitesRef.current(true);
      }
      if (ev.type === 'member:added') {
        refreshProjectInvitesRef.current(true);
        refreshProjectsRef.current();
        refreshSharedProjectsRef.current();
      }
    });
    return () => {
      window.removeEventListener('devspace:invitations-changed', onInvitesChanged);
      unsub();
    };
  }, [user?.id, subscribe]);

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

  const projectMatch = location.pathname.match(/\/app\/projects\/([^/]+)/);
  const activeProjectId = projectMatch ? projectMatch[1] : null;
  const activeProject = [...projects, ...sharedProjects].find((p) => p.id === activeProjectId) || null;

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

  const renderSidebar = (isMobileDrawer = false) => {
    const collapsed = isMobileDrawer ? false : sidebarCollapsed;

    const navLinkClass = ({ isActive }: { isActive: boolean }) =>
      `flex items-center ${
        collapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
      } py-2 rounded-lg text-[13px] transition-colors border ${
        isActive
          ? 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-primary font-medium'
          : 'border-transparent text-secondary hover:text-primary hover:bg-[var(--bg-hover)]'
      }`;

    const currentPresence = wsConnected
      ? getUserPresence(user?.id, user?.presence_status)
      : 'offline';

    return (
      <div className="flex flex-col h-full bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] select-none">
        {/* Top Brand + Workspace Switcher */}
        <div
          ref={wsDropdownRef}
          className={`px-3 pt-4 pb-3 relative flex items-center ${
            collapsed ? 'justify-center flex-col gap-2' : 'justify-between gap-2'
          }`}
        >
          <div className={`flex items-center ${collapsed ? 'justify-center' : 'gap-3 min-w-0 flex-1'}`}>
            <Link
              to="/app"
              aria-label="OUTPOST Home"
              className="shrink-0 hover:opacity-85 transition-opacity"
            >
              <BrandLogo size={24} />
            </Link>

            {!collapsed && (
              <button
                type="button"
                onClick={() => setWsDropdownOpen((v) => !v)}
                aria-expanded={wsDropdownOpen}
                title={activeWorkspace?.name || 'Switch workspace'}
                aria-label="Switch workspace"
                className="flex items-center justify-between gap-1.5 min-w-0 flex-1 px-1.5 py-1 rounded-lg hover:bg-[var(--bg-hover)] transition-colors cursor-pointer text-left"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[13px] font-medium text-primary truncate leading-tight">
                      {activeWorkspace?.name || 'Select Workspace'}
                    </span>
                    <ChevronDown className="w-3 h-3 text-muted shrink-0" />
                  </div>
                  <div className="text-[11px] text-muted truncate mt-0.5">
                    {activeWorkspace?.description
                      ? activeWorkspace.description
                      : 'Personal workspace'}
                  </div>
                </div>
              </button>
            )}
          </div>

          {!isMobileDrawer ? (
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="p-1.5 rounded-lg text-muted hover:text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              {collapsed ? (
                <PanelLeftOpen className="w-3.5 h-3.5" />
              ) : (
                <PanelLeftClose className="w-3.5 h-3.5" />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation menu"
              className="p-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}

          {wsDropdownOpen && (
            <div
              className={`absolute ${
                collapsed ? 'left-full ml-2 top-3 w-60' : 'left-3 right-3 top-16'
              } z-50 rounded-xl surface-elevated border border-[var(--border-strong)] shadow-2xl p-1.5 space-y-0.5`}
            >
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-muted">Workspaces</div>
              {workspaces.map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => {
                    selectWorkspace(ws.id);
                    setWsDropdownOpen(false);
                    navigate('/app');
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs text-left cursor-pointer transition-colors ${
                    ws.id === activeWorkspace?.id
                      ? 'bg-[var(--bg-active)] text-primary font-medium'
                      : 'hover:bg-[var(--bg-hover)] text-secondary'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      ws.id === activeWorkspace?.id ? 'bg-[var(--success)]' : 'bg-[var(--text-muted)]'
                    }`}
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
                  className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create workspace
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Primary Nav */}
        <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-3 py-3 space-y-6 scroll-region">
          <div className="space-y-1">
            <NavLink to="/app" end className={navLinkClass} title="Overview" aria-label="Overview">
              <LayoutGrid className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="truncate">Overview</span>}
            </NavLink>
            <NavLink
              to="/app/notifications"
              className={navLinkClass}
              title="Notifications"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="truncate">Notifications</span>}
            </NavLink>
            <NavLink
              to="/app/chat"
              className={navLinkClass}
              title="Direct Messages"
              aria-label="Direct Messages"
            >
              <MessageSquare className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="truncate">Messages</span>}
            </NavLink>
            <NavLink
              to="/app/settings"
              className={navLinkClass}
              title="Settings"
              aria-label="Settings"
            >
              <Settings className="w-4 h-4 shrink-0" />
              {!collapsed && <span className="truncate">Settings</span>}
            </NavLink>
          </div>

          {/* My Projects & Shared Projects List */}
          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-4">
            <div>
              <div
                className={`flex items-center ${
                  collapsed ? 'justify-center' : 'justify-between px-2'
                } mb-2 pt-2`}
              >
                {!collapsed && <span className="text-xs font-medium text-muted">My Projects</span>}
                <button
                  type="button"
                  onClick={() => setNewProjOpen(true)}
                  aria-label="Create project"
                  title="Create project"
                  className="p-1 rounded-md hover:bg-[var(--bg-hover)] text-muted hover:text-primary cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-1">
                {projects.length === 0 && !collapsed && (
                  <p className="px-2.5 py-2 text-xs text-muted">No owned projects yet</p>
                )}
                {projects.map((p) => {
                  const isCurrent = p.id === activeProjectId;
                  return (
                    <div key={p.id} className="space-y-1">
                      <Link
                        to={`/app/projects/${p.id}`}
                        title={`${p.name} (${p.key})`}
                        aria-label={p.name}
                        className={`flex items-center ${
                          collapsed ? 'justify-center px-1.5' : 'gap-2.5 px-2.5'
                        } py-2 rounded-lg text-[13px] transition-colors border ${
                          isCurrent
                            ? 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-primary font-medium'
                            : 'border-transparent text-secondary hover:text-primary hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <span
                          className={`${
                            collapsed
                              ? 'w-6 h-6 text-[9px] font-mono font-bold text-white flex items-center justify-center rounded-md'
                              : 'w-1.5 h-1.5 rounded-full'
                          } shrink-0`}
                          style={{ backgroundColor: p.color || '#a1a1aa' }}
                        >
                          {collapsed ? p.key.slice(0, 2) : null}
                        </span>
                        {!collapsed && (
                          <>
                            <span className="truncate flex-1">{p.name}</span>
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted">
                              {p.key}
                            </span>
                          </>
                        )}
                      </Link>

                      {isCurrent && (
                        <div
                          className={
                            collapsed
                              ? 'pt-1 space-y-1 border-t border-[var(--border-subtle)] mt-1'
                              : 'pl-4 pr-1 py-0.5 space-y-0.5 border-l border-[var(--border-subtle)] ml-3.5'
                          }
                        >
                          <NavLink to={`/app/projects/${p.id}`} end className={navLinkClass} title="Summary" aria-label="Project Summary">
                            <Terminal className="w-3.5 h-3.5 shrink-0" />
                            {!collapsed && <span>Summary</span>}
                          </NavLink>
                          <NavLink to={`/app/projects/${p.id}/chat`} className={navLinkClass} title="Chat & DMs" aria-label="Project Chat">
                            <Hash className="w-3.5 h-3.5 shrink-0" />
                            {!collapsed && <span>Chat &amp; DMs</span>}
                          </NavLink>
                          <NavLink to={`/app/projects/${p.id}/tasks`} className={navLinkClass} title="Notice Board" aria-label="Notice Board">
                            <Calendar className="w-3.5 h-3.5 shrink-0" />
                            {!collapsed && <span>Notice Board</span>}
                          </NavLink>
                          <NavLink to={`/app/projects/${p.id}/files`} className={navLinkClass} title="Files" aria-label="Shared Files">
                            <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                            {!collapsed && <span>Files</span>}
                          </NavLink>
                          <NavLink to={`/app/projects/${p.id}/github`} className={navLinkClass} title="GitHub" aria-label="GitHub Integration">
                            <GitBranch className="w-3.5 h-3.5 shrink-0" />
                            {!collapsed && <span>GitHub</span>}
                          </NavLink>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {sharedProjects.length > 0 && (
              <div className="pt-2 border-t border-[var(--border-subtle)]">
                {!collapsed && (
                  <div className="flex items-center gap-1.5 px-2 mb-2 pt-1 text-xs font-medium text-muted">
                    <Share2 className="w-3 h-3" />
                    <span>Shared With Me</span>
                  </div>
                )}
                <div className="space-y-1">
                  {sharedProjects.map((p) => {
                    const isCurrent = p.id === activeProjectId;
                    return (
                      <div key={p.id} className="space-y-1">
                        <Link
                          to={`/app/projects/${p.id}`}
                          title={`${p.name} (${p.key}) — Shared by ${p.owner_name || 'Owner'}`}
                          aria-label={p.name}
                          className={`flex items-center ${
                            collapsed ? 'justify-center px-1.5' : 'gap-2.5 px-2.5'
                          } py-2 rounded-lg text-[13px] transition-colors border ${
                            isCurrent
                              ? 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-primary font-medium'
                              : 'border-transparent text-secondary hover:text-primary hover:bg-[var(--bg-hover)]'
                          }`}
                        >
                          <span
                            className={`${
                              collapsed
                                ? 'w-6 h-6 text-[9px] font-mono font-bold text-white flex items-center justify-center rounded-md'
                                : 'w-1.5 h-1.5 rounded-full'
                            } shrink-0`}
                            style={{ backgroundColor: p.color || '#0ea5e9' }}
                          >
                            {collapsed ? p.key.slice(0, 2) : null}
                          </span>
                          {!collapsed && (
                            <>
                              <span className="truncate flex-1">{p.name}</span>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted">
                                {p.current_user_role_name || p.key}
                              </span>
                            </>
                          )}
                        </Link>

                        {isCurrent && (
                          <div
                            className={
                              collapsed
                                ? 'pt-1 space-y-1 border-t border-[var(--border-subtle)] mt-1'
                                : 'pl-4 pr-1 py-0.5 space-y-0.5 border-l border-[var(--border-subtle)] ml-3.5'
                            }
                          >
                            <NavLink to={`/app/projects/${p.id}`} end className={navLinkClass} title="Summary" aria-label="Project Summary">
                              <Terminal className="w-3.5 h-3.5 shrink-0" />
                              {!collapsed && <span>Summary</span>}
                            </NavLink>
                            <NavLink to={`/app/projects/${p.id}/chat`} className={navLinkClass} title="Chat & DMs" aria-label="Project Chat">
                              <Hash className="w-3.5 h-3.5 shrink-0" />
                              {!collapsed && <span>Chat &amp; DMs</span>}
                            </NavLink>
                            <NavLink to={`/app/projects/${p.id}/tasks`} className={navLinkClass} title="Notice Board" aria-label="Notice Board">
                              <Calendar className="w-3.5 h-3.5 shrink-0" />
                              {!collapsed && <span>Notice Board</span>}
                            </NavLink>
                            <NavLink to={`/app/projects/${p.id}/files`} className={navLinkClass} title="Files" aria-label="Shared Files">
                              <FolderOpen className="w-3.5 h-3.5 shrink-0" />
                              {!collapsed && <span>Files</span>}
                            </NavLink>
                            <NavLink to={`/app/projects/${p.id}/github`} className={navLinkClass} title="GitHub" aria-label="GitHub Integration">
                              <GitBranch className="w-3.5 h-3.5 shrink-0" />
                              {!collapsed && <span>GitHub</span>}
                            </NavLink>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {pendingProjectInvites.length > 0 && !collapsed && (
            <div className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-strong)] space-y-2">
              <div>
                <div className="text-xs font-medium text-primary">
                  {pendingProjectInvites.length} Project Invite{pendingProjectInvites.length > 1 ? 's' : ''}
                </div>
                <Link
                  to={`/project-invite/${pendingProjectInvites[0].token}`}
                  className="text-[11px] text-secondary hover:text-primary hover:underline"
                >
                  Join {pendingProjectInvites[0].project_name || 'project'} →
                </Link>
              </div>
            </div>
          )}
        </nav>

        {/* Current User Footer + Presence Status Selector */}
        <div
          ref={presenceMenuRef}
          className={`relative px-3 py-3 border-t border-[var(--border-subtle)] flex items-center ${
            collapsed ? 'flex-col gap-2' : 'justify-between gap-2'
          }`}
        >
          {presenceMenuOpen && (
            <div
              role="menu"
              aria-label="Set presence status"
              className={`absolute ${
                collapsed ? 'left-full bottom-2 ml-2' : 'bottom-full mb-2 left-3 right-3'
              } w-56 surface-elevated border border-[var(--border-strong)] rounded-xl shadow-2xl p-1.5 z-50 space-y-0.5`}
            >
              <div className="px-2.5 py-1 text-[11px] font-medium text-muted">Set Status</div>
              {(
                [
                  { id: 'online', label: 'Online', desc: 'Active & available' },
                  { id: 'away', label: 'Away', desc: 'Stepped away briefly' },
                  { id: 'busy', label: 'Busy', desc: 'In focus / meetings' },
                  { id: 'dnd', label: 'Do Not Disturb', desc: 'Mute notification popups' },
                  { id: 'offline', label: 'Appear Offline', desc: 'Show as offline to team' },
                ] as { id: PresenceStatus; label: string; desc: string }[]
              ).map((opt) => {
                const currentSt = getUserPresence(user?.id, user?.presence_status);
                const selected = currentSt === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitem"
                    onClick={async () => {
                      setPresenceMenuOpen(false);
                      try {
                        await updatePresence(opt.id);
                        pushToast(`Status set to ${opt.label}`, 'success');
                      } catch (err: any) {
                        pushToast(err.message || 'Failed to update status', 'error');
                      }
                    }}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[var(--bg-active)] text-primary'
                        : 'text-secondary hover:bg-[var(--bg-hover)] hover:text-primary'
                    }`}
                  >
                    <PresenceDot presence={opt.id} />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium leading-tight">{opt.label}</div>
                      <div className="text-[10px] text-muted truncate">{opt.desc}</div>
                    </div>
                  </button>
                );
              })}
              <div className="border-t border-[var(--border-subtle)] my-1" />
              <Link
                to="/profile"
                onClick={() => setPresenceMenuOpen(false)}
                className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-secondary hover:bg-[var(--bg-hover)] hover:text-primary"
              >
                <UserIcon className="w-3.5 h-3.5" />
                My Profile
              </Link>
              <Link
                to="/app/settings"
                onClick={() => setPresenceMenuOpen(false)}
                className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-secondary hover:bg-[var(--bg-hover)] hover:text-primary"
              >
                <Settings className="w-3.5 h-3.5" />
                Settings
              </Link>
              <button
                type="button"
                onClick={() => {
                  setPresenceMenuOpen(false);
                  void logout();
                  navigate('/login', { replace: true });
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs text-[var(--danger)] hover:bg-[var(--bg-hover)] cursor-pointer text-left"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setPresenceMenuOpen((v) => !v)}
            title={`${user?.full_name} (@${user?.username}) — Click to change status`}
            className={`flex items-center gap-2.5 min-w-0 ${
              collapsed ? 'justify-center' : 'flex-1 text-left'
            } p-1.5 rounded-lg hover:bg-[var(--bg-hover)] transition-colors cursor-pointer`}
          >
            <Avatar
              name={user?.full_name || 'User'}
              avatarUrl={user?.avatar_url}
              size="sm"
            />
            {!collapsed && (
              <div className="min-w-0">
                <div className="text-[13px] font-medium text-primary truncate">{user?.full_name}</div>
                <div className="flex items-center gap-1.5 text-[11px] text-muted truncate capitalize">
                  <PresenceDot presence={currentPresence} size="sm" glow />
                  <span>{currentPresence === 'dnd' ? 'Do Not Disturb' : currentPresence}</span>
                </div>
              </div>
            )}
          </button>

          {!collapsed && (
            <Link
              to="/app/settings"
              aria-label="Settings"
              title="Settings"
              className="p-1.5 rounded-lg text-muted hover:text-primary hover:bg-[var(--bg-hover)] transition-colors"
            >
              <Settings className="w-4 h-4" />
            </Link>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="h-[100dvh] flex overflow-hidden surface-canvas">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden md:block relative z-30 shrink-0 h-full transition-[width] duration-200 ease-out ${
          sidebarCollapsed ? 'w-16' : 'w-64'
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* Mobile Slide-In Drawer */}
      <div
        className={`fixed inset-0 z-50 md:hidden flex transition-opacity duration-200 ${
          mobileNavOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!mobileNavOpen}
      >
        <div
          className={`w-72 max-w-[85vw] h-full shadow-2xl transition-transform duration-200 ease-out ${
            mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          {renderSidebar(true)}
        </div>
        <div
          className="flex-1 bg-black/60"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      </div>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 h-full workspace-ambient-glow">
        {/* Top Bar */}
        <header className="h-14 shrink-0 px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-secondary cursor-pointer"
            >
              {mobileNavOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>

            {activeProject && (
              <div className="flex items-center gap-2 text-xs text-secondary truncate">
                <Link to="/app" className="hover:text-primary transition-colors truncate">
                  {activeWorkspace?.name || 'Workspace'}
                </Link>
                <span className="text-muted">/</span>
                <span className="text-primary font-medium truncate">{activeProject.name}</span>
                <span className="hidden sm:inline text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted">
                  {activeProject.key}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex items-center justify-between gap-4 sm:w-52 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs text-muted transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Search className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Search...</span>
              </span>
              <kbd className="hidden lg:inline text-[10px] font-mono text-muted">
                ⌘ K
              </kbd>
            </button>

            <button
              type="button"
              onClick={toggleQuick}
              aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg hover:bg-[var(--bg-hover)] text-secondary hover:text-primary transition-colors cursor-pointer"
            >
              {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <span
              title={wsConnected ? 'Real-time WebSocket connected' : 'Reconnecting WebSocket...'}
              className="hidden sm:inline-flex items-center gap-1.5 px-2 py-1 text-xs text-secondary"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  wsConnected ? 'bg-[var(--success)]' : 'bg-[var(--warning)] animate-pulse'
                }`}
                style={wsConnected ? { boxShadow: '0 0 8px rgba(34, 197, 94, 0.7)' } : undefined}
              />
              {wsConnected ? 'Live' : 'Sync'}
            </span>

            <NotificationBell />

            <AccountDropdown
              user={user}
              presence={wsConnected ? getUserPresence(user?.id, user?.presence_status) : 'offline'}
              onOpenWorkspaces={() => setWorkspacesModalOpen(true)}
              onSignOut={() => {
                void logout();
                navigate('/login', { replace: true });
              }}
            />
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 min-h-0 overflow-y-auto scroll-region">
          <Outlet />
        </main>
      </div>

      <GlobalSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />

      {/* My Workspaces Modal */}
      <Modal
        open={workspacesModalOpen}
        onClose={() => setWorkspacesModalOpen(false)}
        title="My Workspaces"
      >
        <div className="space-y-4">
          <div className="space-y-2 max-h-72 overflow-y-auto scroll-region">
            {workspaces.length === 0 ? (
              <p className="text-xs text-muted py-4 text-center">
                No workspaces found yet. Create one to get started.
              </p>
            ) : (
              workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspace?.id;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => {
                      selectWorkspace(ws.id);
                      setWorkspacesModalOpen(false);
                      navigate('/app');
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
                        : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isActive ? 'bg-[var(--success)]' : 'bg-[var(--text-muted)]'
                          }`}
                        />
                        <span className="text-[13px] font-semibold text-primary truncate">
                          {ws.name}
                        </span>
                        {isActive && <Badge tone="success">Active</Badge>}
                      </div>
                      <p className="text-xs text-secondary truncate mt-1">
                        {ws.description || 'Workspace'}
                      </p>
                      <div className="flex items-center gap-3 mt-1.5 text-[11px] font-mono text-muted tabular-nums">
                        <span>{ws.project_count} projects</span>
                        <span>·</span>
                        <span>{ws.member_count} members</span>
                      </div>
                    </div>
                    {ws.current_user_role && (
                      <Badge className="capitalize shrink-0">{ws.current_user_role}</Badge>
                    )}
                  </button>
                );
              })
            )}
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setWorkspacesModalOpen(false);
                navigate('/app/settings');
              }}
            >
              Manage Active Workspace
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setWorkspacesModalOpen(false);
                setNewWsOpen(true);
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              Create Workspace
            </Button>
          </div>
        </div>
      </Modal>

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
