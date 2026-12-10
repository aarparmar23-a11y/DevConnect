import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, Lock, XCircle } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useToast } from '../contexts/ToastContext';
import { ProjectInvitation, ProjectMember } from '../types';
import { Avatar, Badge, Button } from '../components/ui/Primitives';
import { BrandLogo } from '../components/ui/BrandLogo';

export function InviteAcceptPage({ mode = 'project' }: { mode?: 'workspace' | 'project' }) {
  const { token } = useParams<{ token: string }>();
  const { user } = useAuth();
  const { refreshProjects, refreshSharedProjects, refreshProjectInvites } = useWorkspace();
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
    if (!token || mode !== 'project') return;
    setLoading(true);
    try {
      const pm = await apiFetch<ProjectMember>(`/project-invitations/${token}/accept`, {
        method: 'POST',
      });
      await Promise.all([
        refreshProjects(),
        refreshSharedProjects(),
        refreshProjectInvites(true),
      ]);
      window.dispatchEvent(new Event('devspace:invitations-changed'));
      pushToast(
        `Joined ${projectInvite?.project_name || 'project'} as ${pm.role_name || pm.role}!`,
        'success'
      );
      navigate(`/app/projects/${pm.project_id}`);
    } catch (err: any) {
      pushToast(err.message || 'Could not accept invitation', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleReject = async () => {
    if (!token || mode !== 'project') return;
    setLoading(true);
    try {
      await apiFetch(`/project-invitations/${token}/reject`, { method: 'POST' });
      await refreshProjectInvites(true);
      window.dispatchEvent(new Event('devspace:invitations-changed'));
      pushToast('Project invitation declined', 'info');
      navigate('/app');
    } catch (err: any) {
      pushToast(err.message || 'Could not reject invitation', 'error');
    } finally {
      setLoading(false);
    }
  };

  if (mode === 'workspace') {
    return (
      <div className="min-h-[100dvh] surface-canvas hero-grid-bg flex items-center justify-center p-5">
        <div className="surface-card rounded-xl p-7 max-w-md w-full space-y-5 text-center shadow-2xl">
          <div className="flex justify-center">
            <BrandLogo size={42} />
          </div>
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] text-secondary">
              <Lock className="w-3 h-3" />
              Private Workspaces
            </div>
            <h1 className="text-xl font-bold text-primary">Workspace Invitations Disabled</h1>
            <p className="text-xs text-secondary leading-relaxed">
              In OUTPOST, workspaces remain private to their owner. Collaborators are invited to
              individual projects via project invitations instead.
            </p>
          </div>
          <div className="flex justify-center">
            <Button variant="secondary" onClick={() => navigate('/app')}>
              Back to OUTPOST
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] surface-canvas hero-grid-bg flex items-center justify-center p-5">
      <div className="surface-card rounded-xl p-7 max-w-md w-full space-y-5 text-center shadow-2xl">
        <div className="flex justify-center">
          <BrandLogo size={42} />
        </div>
        <div>
          <h1 className="text-xl font-bold text-primary">Project Invitation</h1>
          {projectInvite && (
            <div className="mt-4 space-y-3 text-left p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-primary">
                  {projectInvite.project_name || 'Shared Project'}
                </span>
                <Badge tone="accent">{projectInvite.role_name}</Badge>
              </div>
              <div className="flex items-center gap-3">
                <Avatar
                  name={projectInvite.inviter?.full_name || 'Project Admin'}
                  avatarUrl={projectInvite.inviter?.avatar_url}
                  size="sm"
                  className="shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-primary truncate">
                    Invited by {projectInvite.inviter?.full_name || 'Project Admin'}
                  </div>
                  {projectInvite.inviter?.email && (
                    <div className="text-[11px] font-mono text-muted truncate">
                      {projectInvite.inviter.email}
                    </div>
                  )}
                </div>
              </div>
              <p className="text-xs text-secondary leading-relaxed">
                <span className="text-primary font-medium">
                  {projectInvite.inviter?.full_name || 'A project administrator'}
                </span>{' '}
                invited you to join the project{' '}
                <span className="text-primary font-medium">
                  {projectInvite.project_name || 'Shared Project'}
                </span>
                .
              </p>
              <div className="text-[11px] font-mono text-muted">
                Sent on {new Date(projectInvite.created_at).toLocaleDateString()}
              </div>
            </div>
          )}
          <p className="text-xs text-secondary mt-2">
            {user
              ? `Signed in as ${user.full_name} (@${user.username}). Accepting grants access only to this shared project.`
              : 'Sign in with your invited account to accept this project invitation.'}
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
              <Button variant="secondary" onClick={handleReject} disabled={loading}>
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
