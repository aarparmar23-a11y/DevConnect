import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiFetch, getCachedApiData, getStoredAccessToken } from '../api/client';
import { Project, Workspace, WorkspaceInvitation, WorkspaceMember } from '../types';
import { useAuth } from './AuthContext';

interface WorkspaceContextValue {
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  projects: Project[];
  members: WorkspaceMember[];
  pendingInvites: WorkspaceInvitation[];
  loading: boolean;
  selectWorkspace: (workspaceId: string) => void;
  refreshWorkspaces: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  refreshMembers: () => Promise<void>;
  refreshInvites: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);
const ACTIVE_WS_KEY = 'devspace_active_workspace_id';

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { user, sessionVersion } = useAuth();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(() =>
    localStorage.getItem(ACTIVE_WS_KEY)
  );
  const [projects, setProjects] = useState<Project[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [pendingInvites, setPendingInvites] = useState<WorkspaceInvitation[]>([]);
  const [loading, setLoading] = useState(false);

  const activeWorkspace =
    workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;
  const targetWorkspaceId = activeWorkspace?.id || activeWorkspaceId;

  const refreshWorkspaces = useCallback(async () => {
    if (!user || !getStoredAccessToken()) {
      setWorkspaces([]);
      setProjects([]);
      setMembers([]);
      return;
    }
    const cached = getCachedApiData<Workspace[]>('/workspaces');
    if (cached && cached.length > 0) {
      setWorkspaces(cached);
    } else {
      setLoading(true);
    }
    try {
      const list = await apiFetch<Workspace[]>('/workspaces');
      setWorkspaces(list);
      if (list.length > 0) {
        const stored = localStorage.getItem(ACTIVE_WS_KEY);
        const match = list.find((w) => w.id === stored) || list[0];
        setActiveWorkspaceId(match.id);
        localStorage.setItem(ACTIVE_WS_KEY, match.id);
      }
    } catch {
      // AuthContext handles 401/logout state cleanly
    } finally {
      setLoading(false);
    }
  }, [user?.id, sessionVersion]);

  const refreshInvites = useCallback(async () => {
    if (!user || !getStoredAccessToken()) {
      setPendingInvites([]);
      return;
    }
    try {
      const invites = await apiFetch<WorkspaceInvitation[]>('/workspaces/invitations/pending');
      setPendingInvites(invites);
    } catch {
      // ignore
    }
  }, [user?.id, sessionVersion]);

  const refreshProjects = useCallback(async () => {
    if (!user || !targetWorkspaceId || !getStoredAccessToken()) {
      setProjects([]);
      return;
    }
    const path = `/workspaces/${targetWorkspaceId}/projects`;
    const cached = getCachedApiData<Project[]>(path);
    if (cached) setProjects(cached);
    try {
      const list = await apiFetch<Project[]>(path);
      setProjects(list);
    } catch {
      // ignore on auth invalidation
    }
  }, [user?.id, targetWorkspaceId, sessionVersion]);

  const refreshMembers = useCallback(async () => {
    if (!user || !targetWorkspaceId || !getStoredAccessToken()) {
      setMembers([]);
      return;
    }
    const path = `/workspaces/${targetWorkspaceId}/members`;
    const cached = getCachedApiData<WorkspaceMember[]>(path);
    if (cached) setMembers(cached);
    try {
      const list = await apiFetch<WorkspaceMember[]>(path);
      setMembers(list);
    } catch {
      // ignore on auth invalidation
    }
  }, [user?.id, targetWorkspaceId, sessionVersion]);

  useEffect(() => {
    refreshWorkspaces();
    refreshInvites();
  }, [refreshWorkspaces, refreshInvites]);

  useEffect(() => {
    if (targetWorkspaceId) {
      refreshProjects();
      refreshMembers();
    }
  }, [targetWorkspaceId, refreshProjects, refreshMembers]);

  useEffect(() => {
    const onProfileUpdated = () => {
      if (targetWorkspaceId) {
        refreshMembers();
      }
    };
    window.addEventListener('devspace:profile-updated', onProfileUpdated);
    return () => window.removeEventListener('devspace:profile-updated', onProfileUpdated);
  }, [targetWorkspaceId, refreshMembers]);

  const selectWorkspace = useCallback((workspaceId: string) => {
    setActiveWorkspaceId(workspaceId);
    localStorage.setItem(ACTIVE_WS_KEY, workspaceId);
  }, []);

  const contextValue = useMemo(
    () => ({
      workspaces,
      activeWorkspace,
      projects,
      members,
      pendingInvites,
      loading,
      selectWorkspace,
      refreshWorkspaces,
      refreshProjects,
      refreshMembers,
      refreshInvites,
    }),
    [
      workspaces,
      activeWorkspace,
      projects,
      members,
      pendingInvites,
      loading,
      selectWorkspace,
      refreshWorkspaces,
      refreshProjects,
      refreshMembers,
      refreshInvites,
    ]
  );

  return (
    <WorkspaceContext.Provider value={contextValue}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
