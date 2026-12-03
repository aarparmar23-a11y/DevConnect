import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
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
  const { user } = useAuth();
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

  const refreshWorkspaces = useCallback(async () => {
    if (!user) {
      setWorkspaces([]);
      setProjects([]);
      setMembers([]);
      return;
    }
    setLoading(true);
    try {
      const list = await apiFetch<Workspace[]>('/workspaces');
      setWorkspaces(list);
      if (list.length > 0) {
        const stored = localStorage.getItem(ACTIVE_WS_KEY);
        const match = list.find((w) => w.id === stored) || list[0];
        setActiveWorkspaceId(match.id);
        localStorage.setItem(ACTIVE_WS_KEY, match.id);
      }
    } finally {
      setLoading(false);
    }
  }, [user]);

  const refreshInvites = useCallback(async () => {
    if (!user) {
      setPendingInvites([]);
      return;
    }
    try {
      const invites = await apiFetch<WorkspaceInvitation[]>('/workspaces/invitations/pending');
      setPendingInvites(invites);
    } catch {
      // ignore
    }
  }, [user]);

  const refreshProjects = useCallback(async () => {
    if (!user || !activeWorkspace) {
      setProjects([]);
      return;
    }
    const list = await apiFetch<Project[]>(`/workspaces/${activeWorkspace.id}/projects`);
    setProjects(list);
  }, [user, activeWorkspace?.id]);

  const refreshMembers = useCallback(async () => {
    if (!user || !activeWorkspace) {
      setMembers([]);
      return;
    }
    const list = await apiFetch<WorkspaceMember[]>(`/workspaces/${activeWorkspace.id}/members`);
    setMembers(list);
  }, [user, activeWorkspace?.id]);

  useEffect(() => {
    refreshWorkspaces();
    refreshInvites();
  }, [refreshWorkspaces, refreshInvites]);

  useEffect(() => {
    if (activeWorkspace) {
      refreshProjects();
      refreshMembers();
    }
  }, [activeWorkspace?.id, refreshProjects, refreshMembers]);

  const selectWorkspace = (workspaceId: string) => {
    setActiveWorkspaceId(workspaceId);
    localStorage.setItem(ACTIVE_WS_KEY, workspaceId);
  };

  return (
    <WorkspaceContext.Provider
      value={{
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
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
