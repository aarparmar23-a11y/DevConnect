import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiFetch, getCachedApiData, getStoredAccessToken } from '../api/client';
import { Project, ProjectInvitation, Workspace, WorkspaceInvitation, WorkspaceMember } from '../types';
import { useAuth } from './AuthContext';

interface WorkspaceContextValue {
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  projects: Project[];
  sharedProjects: Project[];
  members: WorkspaceMember[];
  pendingInvites: WorkspaceInvitation[];
  pendingProjectInvites: ProjectInvitation[];
  loading: boolean;
  selectWorkspace: (workspaceId: string) => void;
  refreshWorkspaces: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  refreshSharedProjects: () => Promise<void>;
  refreshMembers: () => Promise<void>;
  refreshInvites: () => Promise<void>;
  refreshProjectInvites: (fresh?: boolean) => Promise<void>;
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
  const [sharedProjects, setSharedProjects] = useState<Project[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [pendingProjectInvites, setPendingProjectInvites] = useState<ProjectInvitation[]>([]);
  const [loading, setLoading] = useState(false);

  const activeWorkspace =
    workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;
  const targetWorkspaceId = activeWorkspace?.id || null;

  const refreshWorkspaces = useCallback(async () => {
    if (!user || !getStoredAccessToken()) {
      setWorkspaces([]);
      setActiveWorkspaceId(null);
      setProjects([]);
      setSharedProjects([]);
      setMembers([]);
      setPendingProjectInvites([]);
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

  const refreshProjectInvites = useCallback(
    async (fresh = false) => {
      if (!user || !getStoredAccessToken()) {
        setPendingProjectInvites([]);
        return;
      }
      try {
        const invites = await apiFetch<ProjectInvitation[]>('/project-invitations/pending', {
          fresh,
        });
        setPendingProjectInvites(invites);
      } catch {
        // ignore
      }
    },
    [user?.id, sessionVersion]
  );

  const refreshInvites = useCallback(async () => {
    await refreshProjectInvites(true);
  }, [refreshProjectInvites]);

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

  const refreshSharedProjects = useCallback(async () => {
    if (!user || !getStoredAccessToken()) {
      setSharedProjects([]);
      return;
    }
    const path = '/projects/shared';
    const cached = getCachedApiData<Project[]>(path);
    if (cached) setSharedProjects(cached);
    try {
      const list = await apiFetch<Project[]>(path);
      setSharedProjects(list);
    } catch {
      // ignore
    }
  }, [user?.id, sessionVersion]);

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
    refreshSharedProjects();
    refreshProjectInvites();
  }, [refreshWorkspaces, refreshSharedProjects, refreshProjectInvites]);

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
      sharedProjects,
      members,
      pendingInvites: [] as WorkspaceInvitation[],
      pendingProjectInvites,
      loading,
      selectWorkspace,
      refreshWorkspaces,
      refreshProjects,
      refreshSharedProjects,
      refreshMembers,
      refreshInvites,
      refreshProjectInvites,
    }),
    [
      workspaces,
      activeWorkspace,
      projects,
      sharedProjects,
      members,
      pendingProjectInvites,
      loading,
      selectWorkspace,
      refreshWorkspaces,
      refreshProjects,
      refreshSharedProjects,
      refreshMembers,
      refreshInvites,
      refreshProjectInvites,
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
