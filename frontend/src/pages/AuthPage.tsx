import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, KeyRound, Terminal } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { apiFetch } from '../api/client';
import { Button, Input } from '../components/ui/Primitives';

type Mode = 'login' | 'register' | 'reset';

export function AuthPage({ initialMode = 'login' }: { initialMode?: Mode }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const { login, register } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as any)?.from?.pathname || '/app';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [devResetHint, setDevResetHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        await login(email, password);
        pushToast('Welcome back to DevSpace', 'success');
        navigate(from, { replace: true });
      } else if (mode === 'register') {
        await register({ email, username, full_name: fullName, password });
        pushToast('Account created successfully', 'success');
        navigate('/app', { replace: true });
      } else if (mode === 'reset') {
        if (resetStep === 'request') {
          const res = await apiFetch<{ message: string; dev_reset_token?: string }>(
            '/auth/password-reset/request',
            {
              method: 'POST',
              skipAuth: true,
              body: JSON.stringify({ email }),
            }
          );
          if (res.dev_reset_token) {
            setDevResetHint(res.dev_reset_token);
            setResetToken(res.dev_reset_token);
          }
          setResetStep('confirm');
          pushToast(res.message, 'info');
        } else {
          const res = await apiFetch<{ message: string }>('/auth/password-reset/confirm', {
            method: 'POST',
            skipAuth: true,
            body: JSON.stringify({ token: resetToken, new_password: newPassword }),
          });
          pushToast(res.message, 'success');
          setMode('login');
          setResetStep('request');
          setDevResetHint(null);
        }
      }
    } catch (err: any) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setError(null);
    setLoading(true);
    try {
      await login('alex@devspace.dev', 'DevSpace123!');
      pushToast('Signed in to Acme Engineering demo workspace', 'success');
      navigate('/app', { replace: true });
    } catch (err: any) {
      setError(err.message || 'Demo login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] surface-canvas flex flex-col justify-center items-center p-5">
      <div className="w-full max-w-md space-y-4">
        <div className="flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-mono text-secondary hover:text-primary"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Index
          </Link>
          <div className="flex items-center gap-2 font-semibold text-sm">
            <span className="w-5 h-5 rounded-[2px] bg-[var(--text-primary)] text-[var(--bg-canvas)] flex items-center justify-center font-mono text-[10px]">
              D
            </span>
            DevSpace
          </div>
        </div>

        <div className="surface-card rounded-[4px] p-6 space-y-5">
          <div className="border-b border-[var(--border-subtle)] pb-4">
            <div className="kicker mb-1.5">
              {mode === 'login' && 'Authentication'}
              {mode === 'register' && 'Provision Account'}
              {mode === 'reset' && 'Credential Recovery'}
            </div>
            <h1 className="font-display text-2xl font-normal text-primary tracking-tight">
              {mode === 'login' && 'Sign in to DevSpace'}
              {mode === 'register' && 'Create developer account'}
              {mode === 'reset' && 'Reset password'}
            </h1>
            <p className="text-xs text-secondary mt-1">
              {mode === 'login' && 'Access workspaces, channels, Drive files, and Kanban boards.'}
              {mode === 'register' && 'Provision your account to join or create a workspace.'}
              {mode === 'reset' &&
                (resetStep === 'request'
                  ? 'Enter your email to generate a password reset token.'
                  : 'Enter your reset token and choose a new password.')}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-[3px] border border-[var(--danger)] text-xs text-[var(--danger)] bg-[var(--bg-canvas)]"
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'register' && (
              <>
                <Input
                  label="Full Name"
                  placeholder="Alex Rivera"
                  autoComplete="name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
                <Input
                  label="Username"
                  placeholder="alexrivera"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </>
            )}

            {(mode !== 'reset' || resetStep === 'request') && (
              <Input
                label="Email Address"
                type="email"
                placeholder="you@company.dev"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            )}

            {(mode === 'login' || mode === 'register') && (
              <Input
                label="Password"
                type="password"
                placeholder="Minimum 8 characters"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            )}

            {mode === 'reset' && resetStep === 'confirm' && (
              <>
                {devResetHint && (
                  <div className="p-2.5 rounded-[3px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-xs text-primary">
                    <div className="font-semibold flex items-center gap-1.5 mb-0.5">
                      <KeyRound className="w-3.5 h-3.5 text-[var(--accent)]" />
                      Development Reset Token Generated
                    </div>
                    <code className="text-[11px] break-all text-secondary">{devResetHint}</code>
                  </div>
                )}
                <Input
                  label="Reset Token"
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  required
                />
                <Input
                  label="New Password"
                  type="password"
                  placeholder="Minimum 8 characters"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </>
            )}

            <Button type="submit" loading={loading} className="w-full">
              {mode === 'login' && 'Sign In'}
              {mode === 'register' && 'Create Account'}
              {mode === 'reset' && (resetStep === 'request' ? 'Send Reset Token' : 'Reset Password')}
            </Button>
          </form>

          {mode === 'login' && (
            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
              <Button
                variant="secondary"
                className="w-full"
                onClick={handleDemoLogin}
                disabled={loading}
              >
                <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                Sign in with Demo Account
              </Button>
              <p className="text-[11px] font-mono text-muted text-center">
                alex@devspace.dev / DevSpace123!
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-secondary pt-2 border-t border-[var(--border-subtle)]">
            {mode !== 'login' ? (
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className="hover:text-primary cursor-pointer"
              >
                Already have an account? Sign in
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className="hover:text-primary cursor-pointer"
              >
                Need an account? Register
              </button>
            )}

            {mode !== 'reset' && (
              <button
                type="button"
                onClick={() => {
                  setMode('reset');
                  setResetStep('request');
                  setError(null);
                }}
                className="hover:text-primary cursor-pointer"
              >
                Forgot password?
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
