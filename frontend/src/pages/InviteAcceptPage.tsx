import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, Layers, XCircle } from 'lucide-react';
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
      <div className="surface-card rounded-2xl p-6 max-w-md w-full space-y-5 text-center">
        <div className="w-11 h-11 rounded-xl bg-[var(--accent)] text-white flex items-center justify-center mx-auto">
          <Layers className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-primary">Workspace Invitation</h1>
          <p className="text-xs text-secondary mt-1.5">
            {user
              ? `Signed in as ${user.email}. Accept this invitation to join the workspace.`
              : 'Sign in with the invited email address to accept this workspace invitation.'}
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
