import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, KeyRound, Layers, Sparkles } from 'lucide-react';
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
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-between">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs text-secondary hover:text-primary"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to home
          </Link>
          <div className="flex items-center gap-2 font-semibold text-sm">
            <span className="w-6 h-6 rounded-md bg-[var(--accent)] text-white flex items-center justify-center">
              <Layers className="w-3.5 h-3.5" />
            </span>
            DevSpace
          </div>
        </div>

        <div className="surface-card rounded-2xl p-6 shadow-xl space-y-5">
          <div>
            <h1 className="text-xl font-bold text-primary">
              {mode === 'login' && 'Sign in to DevSpace'}
              {mode === 'register' && 'Create your developer account'}
              {mode === 'reset' && 'Reset your password'}
            </h1>
            <p className="text-xs text-secondary mt-1">
              {mode === 'login' && 'Access your workspaces, channels, Drive files, and Kanban boards.'}
              {mode === 'register' && 'Start collaborating with your engineering team in seconds.'}
              {mode === 'reset' &&
                (resetStep === 'request'
                  ? 'Enter your email to generate a password reset token.'
                  : 'Enter your reset token and choose a new password.')}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400"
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
                  <div className="p-2.5 rounded-lg bg-[var(--accent-soft)] border border-indigo-500/25 text-xs text-primary">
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
            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2.5">
              <Button
                variant="secondary"
                className="w-full"
                onClick={handleDemoLogin}
                disabled={loading}
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                Sign in with Demo Account (alex@devspace.dev)
              </Button>
              <p className="text-[11px] text-muted text-center">
                Demo credentials: <code>alex@devspace.dev</code> / <code>DevSpace123!</code>
              </p>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-secondary pt-1">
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
