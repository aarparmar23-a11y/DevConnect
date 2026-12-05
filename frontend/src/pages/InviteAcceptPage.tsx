import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, Layers, XCircle } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useToast } from '../contexts/ToastContext';
import { ProjectInvitation, ProjectMember, Workspace } from '../types';
import { Badge, Button } from '../components/ui/Primitives';

export function InviteAcceptPage({ mode = 'workspace' }: { mode?: 'workspace' | 'project' }) {
  const { token } = useParams<{ token: string }>();
  const { user } = useAuth();
  const { refreshWorkspaces, refreshInvites, refreshProjects, selectWorkspace } = useWorkspace();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [projectInvite, setProjectInvite] = useState<ProjectInvitation | null>(null);

  useEffect(() => {
    if (mode === 'project' && user && token) {
      apiFetch<ProjectInvitation>(`/project-invitations/${token}`)
        .then(setProjectInvite)
        .catch(() => {});
    }
  }, [mode, user?.id, token]);

  const handleAccept = async () => {
    if (!token) return;
    setLoading(true);
    try {
      if (mode === 'project') {
        const pm = await apiFetch<ProjectMember>(`/project-invitations/${token}/accept`, {
          method: 'POST',
        });
        await refreshWorkspaces();
        await refreshProjects();
        pushToast(
          `Joined ${projectInvite?.project_name || 'project'} as ${pm.role_name || pm.role}!`,
          'success'
        );
        navigate(`/app/projects/${pm.project_id}`);
      } else {
        const ws = await apiFetch<Workspace>(`/workspaces/invitations/${token}/accept`, {
          method: 'POST',
        });
        await refreshWorkspaces();
        await refreshInvites();
        selectWorkspace(ws.id);
        pushToast(`Joined ${ws.name}!`, 'success');
        navigate('/app');
      }
    } catch (err: any) {
      pushToast(err.message || 'Could not accept invitation', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleDecline = async () => {
    if (!token) return;
    setLoading(true);
    try {
      if (mode === 'project') {
        await apiFetch(`/project-invitations/${token}/decline`, { method: 'POST' });
        pushToast('Project invitation declined', 'info');
        navigate('/app');
      } else {
        await apiFetch(`/workspaces/invitations/${token}/decline`, { method: 'POST' });
        await refreshInvites();
        pushToast('Invitation declined', 'info');
        navigate('/app');
      }
    } catch (err: any) {
      pushToast(err.message || 'Could not decline invitation', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] surface-canvas flex items-center justify-center p-5">
      <div className="surface-card rounded-[4px] p-6 max-w-md w-full space-y-5 text-center">
        <div className="w-10 h-10 rounded-[3px] bg-[var(--accent)] text-[var(--accent-text)] flex items-center justify-center mx-auto">
          <Layers className="w-4 h-4" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-primary">
            {mode === 'project' ? 'Project Invitation' : 'Workspace Invitation'}
          </h1>
          {mode === 'project' && projectInvite && (
            <div className="mt-2 flex items-center justify-center gap-2 text-xs text-secondary">
              <span className="font-semibold text-primary">
                {projectInvite.project_name || 'Project'}
              </span>
              <Badge tone="accent">{projectInvite.role_name}</Badge>
            </div>
          )}
          <p className="text-xs text-secondary mt-2">
            {user
              ? `Signed in as ${user.full_name} (@${user.username}). Accept this invitation to join.`
              : 'Sign in with your invited account to accept this invitation.'}
          </p>
        </div>

        {user ? (
          <div className="flex justify-center gap-3">
            <Button variant="secondary" onClick={handleDecline} disabled={loading}>
              <XCircle className="w-4 h-4" />
              Decline
            </Button>
            <Button onClick={handleAccept} loading={loading}>
              <CheckCircle2 className="w-4 h-4" />
              Accept Invitation
            </Button>
          </div>
        ) : (
          <div className="flex justify-center gap-3">
            <Link to="/login">
              <Button>Sign In to Accept</Button>
            </Link>
            <Link to="/register">
              <Button variant="secondary">Register</Button>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
