import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, XCircle } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useToast } from '../contexts/ToastContext';
import { ProjectInvitation, ProjectMember, Workspace } from '../types';
import { Badge, Button } from '../components/ui/Primitives';
import { BrandLogo } from '../components/ui/BrandLogo';

export function InviteAcceptPage({ mode = 'workspace' }: { mode?: 'workspace' | 'project' }) {
  const { token } = useParams<{ token: string }>();
  const { user } = useAuth();
  const { refreshWorkspaces, refreshInvites, refreshProjects, selectWorkspace } = useWorkspace();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [loading, setLoading] = useState(false);
  const [projectInvite, setProjectInvite] = useState<ProjectInvitation | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);

  useEffect(() => {
    if (mode === 'project' && user && token) {
      setInviteError(null);
      apiFetch<ProjectInvitation>(`/project-invitations/${token}`)
        .then(setProjectInvite)
        .catch((err: any) => setInviteError(err.message || 'Unable to load invitation details'));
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
        window.dispatchEvent(new Event('devspace:invitations-changed'));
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
        window.dispatchEvent(new Event('devspace:invitations-changed'));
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
        window.dispatchEvent(new Event('devspace:invitations-changed'));
        pushToast('Project invitation declined', 'info');
        navigate('/app');
      } else {
        await apiFetch(`/workspaces/invitations/${token}/decline`, { method: 'POST' });
        await refreshInvites();
        window.dispatchEvent(new Event('devspace:invitations-changed'));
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
    <div className="min-h-[100dvh] surface-canvas hero-grid-bg flex items-center justify-center p-5">
      <div className="surface-card rounded-xl p-7 max-w-md w-full space-y-5 text-center shadow-2xl">
        <div className="flex justify-center">
          <BrandLogo size={42} />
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

        {inviteError ? (
          <div className="space-y-3 pt-1">
            <p className="text-xs text-rose-400">{inviteError}</p>
            <Button variant="secondary" onClick={() => navigate('/app')}>
              Back to OUTPOST
            </Button>
          </div>
        ) : user ? (
          projectInvite && projectInvite.status !== 'pending' ? (
            <div className="space-y-3 pt-1">
              <Badge className="capitalize">{projectInvite.status}</Badge>
              <div className="flex justify-center">
                <Button variant="secondary" onClick={() => navigate('/app')}>
                  Back to OUTPOST
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex gap-2.5 pt-2 justify-center">
              <Button variant="secondary" onClick={handleDecline} disabled={loading}>
                <XCircle className="w-3.5 h-3.5" />
                Decline
              </Button>
              <Button onClick={handleAccept} loading={loading}>
                <CheckCircle2 className="w-3.5 h-3.5" />
                Accept Invitation
              </Button>
            </div>
          )
        ) : (
          <div className="flex gap-2.5 pt-2 justify-center">
            <Link to="/login" state={{ from: location }}>
              <Button>Sign In to Accept</Button>
            </Link>
            <Link to="/register" state={{ from: location }}>
              <Button variant="secondary">Register</Button>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
