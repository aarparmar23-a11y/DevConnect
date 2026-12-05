import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, XCircle } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useToast } from '../contexts/ToastContext';
import { Workspace } from '../types';
import { Button } from '../components/ui/Primitives';

export function InviteAcceptPage() {
  const { token } = useParams<{ token: string }>();
  const { user } = useAuth();
  const { refreshWorkspaces, refreshInvites, selectWorkspace } = useWorkspace();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);

  const handleAccept = async () => {
    if (!token) return;
    setLoading(true);
    try {
      const ws = await apiFetch<Workspace>(`/workspaces/invitations/${token}/accept`, {
        method: 'POST',
      });
      await refreshWorkspaces();
      await refreshInvites();
      selectWorkspace(ws.id);
      pushToast(`Joined ${ws.name}!`, 'success');
      navigate('/app');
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
      await apiFetch(`/workspaces/invitations/${token}/decline`, { method: 'POST' });
      await refreshInvites();
      pushToast('Invitation declined', 'info');
      navigate('/app');
    } catch (err: any) {
      pushToast(err.message || 'Could not decline invitation', 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] surface-canvas flex items-center justify-center p-5">
      <div className="surface-card rounded-[4px] p-6 max-w-md w-full space-y-5">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <span className="kicker">Workspace Invitation</span>
          <span className="w-5 h-5 rounded-[2px] bg-[var(--text-primary)] text-[var(--bg-canvas)] flex items-center justify-center font-mono text-[10px]">
            D
          </span>
        </div>
        <div>
          <h1 className="font-display text-2xl font-normal text-primary">Join Workspace</h1>
          <p className="text-xs text-secondary mt-1.5 leading-relaxed">
            {user
              ? `Signed in as ${user.email}. Accept this invitation to join the workspace.`
              : 'Sign in with the invited email address to accept this workspace invitation.'}
          </p>
        </div>

        {user ? (
          <div className="flex gap-2.5 pt-2">
            <Button variant="secondary" onClick={handleDecline} disabled={loading}>
              <XCircle className="w-3.5 h-3.5" />
              Decline
            </Button>
            <Button onClick={handleAccept} loading={loading}>
              <CheckCircle2 className="w-3.5 h-3.5" />
              Accept Invitation
            </Button>
          </div>
        ) : (
          <div className="flex gap-2.5 pt-2">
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
