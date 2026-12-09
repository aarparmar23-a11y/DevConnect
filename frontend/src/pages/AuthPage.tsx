import React, { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  GitBranch,
  KeyRound,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { apiFetch } from '../api/client';
import { BrandLogo } from '../components/ui/BrandLogo';
import { AuthBackground } from '../components/auth/AuthBackground';
import { CollaborationNetwork } from '../components/auth/CollaborationNetwork';

type Mode = 'login' | 'register' | 'reset';

interface FieldErrors {
  fullName?: string;
  username?: string;
  email?: string;
  password?: string;
  resetToken?: string;
  newPassword?: string;
}

const MODE_PATHS: Record<Mode, string> = {
  login: '/login',
  register: '/register',
  reset: '/reset-password',
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_REGEX = /^[a-zA-Z0-9_-]{2,64}$/;

export function AuthPage({ initialMode = 'login' }: { initialMode?: Mode }) {
  const [mode, setMode] = useState<Mode>(initialMode);
  const { login, register } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/app';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [devResetHint, setDevResetHint] = useState<string | null>(null);

  const [rememberMe, setRememberMe] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);

  const [loading, setLoading] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [authSuccess, setAuthSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [touched, setTouched] = useState<Record<string, boolean>>({});

  const headingId = useId();
  const emailId = useId();
  const passwordId = useId();
  const fullNameId = useId();
  const usernameId = useId();
  const resetTokenId = useId();
  const newPasswordId = useId();
  const rememberId = useId();
  const pwWarningId = useId();

  const fullNameRef = useRef<HTMLInputElement>(null);
  const usernameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const resetTokenRef = useRef<HTMLInputElement>(null);
  const newPasswordRef = useRef<HTMLInputElement>(null);

  // Sync mode when route changes (/login <-> /register <-> /reset-password)
  useEffect(() => {
    setMode(initialMode);
    setError(null);
    setFieldErrors({});
    setTouched({});
    setShowPassword(false);
    setShowNewPassword(false);
    if (initialMode !== 'reset') {
      setResetStep('request');
      setDevResetHint(null);
    }
  }, [initialMode]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setFieldErrors({});
    setTouched({});
    setShowPassword(false);
    setShowNewPassword(false);
    if (next !== 'reset') {
      setResetStep('request');
      setDevResetHint(null);
    }
    if (location.pathname !== MODE_PATHS[next]) {
      navigate(MODE_PATHS[next], { state: location.state });
    }
  };

  const validateSingleField = (field: keyof FieldErrors, value: string): string | undefined => {
    const trimmed = value.trim();
    if (field === 'fullName') {
      if (!trimmed) return 'Please enter your full name.';
      if (trimmed.length > 120) return 'Full name must be 120 characters or fewer.';
    }
    if (field === 'username') {
      if (!trimmed) return 'Please choose a username.';
      if (!USERNAME_REGEX.test(trimmed)) {
        return 'Use 2–64 letters, numbers, underscores, or hyphens.';
      }
    }
    if (field === 'email') {
      if (!trimmed) return 'Please enter your email address.';
      if (!EMAIL_REGEX.test(trimmed)) return 'Enter a valid email address.';
    }
    if (field === 'password') {
      if (!value) return 'Please enter your password.';
      if (mode === 'register' && value.length < 8) {
        return 'Password must be at least 8 characters.';
      }
    }
    if (field === 'resetToken') {
      if (!trimmed) return 'Please enter the reset token.';
    }
    if (field === 'newPassword') {
      if (!value) return 'Please enter a new password.';
      if (value.length < 8) return 'New password must be at least 8 characters.';
    }
    return undefined;
  };

  const handleFieldBlur = (field: keyof FieldErrors, value: string) => {
    setTouched((prev) => ({ ...prev, [field]: true }));
    const err = validateSingleField(field, value);
    setFieldErrors((prev) => ({ ...prev, [field]: err }));
  };

  const clearFieldErrorOnInput = (field: keyof FieldErrors, value: string) => {
    if (!fieldErrors[field]) return;
    const err = validateSingleField(field, value);
    if (!err) {
      setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
    }
  };

  const validateForm = (): boolean => {
    const nextErrors: FieldErrors = {};
    let firstInvalidRef: React.RefObject<HTMLInputElement | null> | null = null;

    const check = (
      field: keyof FieldErrors,
      value: string,
      ref: React.RefObject<HTMLInputElement | null>
    ) => {
      const msg = validateSingleField(field, value);
      if (msg) {
        nextErrors[field] = msg;
        if (!firstInvalidRef) firstInvalidRef = ref;
      }
    };

    if (mode === 'register') {
      check('fullName', fullName, fullNameRef);
      check('username', username, usernameRef);
      check('email', email, emailRef);
      check('password', password, passwordRef);
    } else if (mode === 'login') {
      check('email', email, emailRef);
      check('password', password, passwordRef);
    } else if (mode === 'reset') {
      if (resetStep === 'request') {
        check('email', email, emailRef);
      } else {
        check('resetToken', resetToken, resetTokenRef);
        check('newPassword', newPassword, newPasswordRef);
      }
    }

    setFieldErrors(nextErrors);
    if (firstInvalidRef) {
      (firstInvalidRef as React.RefObject<HTMLInputElement | null>).current?.focus();
      return false;
    }
    return true;
  };

  const completeNavigation = (targetPath: string) => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setAuthSuccess(true);
    window.setTimeout(
      () => {
        navigate(targetPath, { replace: true });
      },
      reduced ? 0 : 240
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || demoLoading || authSuccess) return;
    setError(null);

    if (!validateForm()) return;

    setLoading(true);
    try {
      if (mode === 'login') {
        await login(email.trim(), password, { rememberMe });
        pushToast('Welcome back to OUTPOST', 'success');
        completeNavigation(from);
      } else if (mode === 'register') {
        await register({
          email: email.trim(),
          username: username.trim(),
          full_name: fullName.trim(),
          password,
        });
        pushToast('Account created successfully', 'success');
        completeNavigation('/app');
      } else if (mode === 'reset') {
        if (resetStep === 'request') {
          const res = await apiFetch<{ message: string; dev_reset_token?: string }>(
            '/auth/password-reset/request',
            {
              method: 'POST',
              skipAuth: true,
              body: JSON.stringify({ email: email.trim() }),
            }
          );
          if (res.dev_reset_token) {
            setDevResetHint(res.dev_reset_token);
            setResetToken(res.dev_reset_token);
          }
          setResetStep('confirm');
          setFieldErrors({});
          pushToast(res.message, 'info');
        } else {
          const res = await apiFetch<{ message: string }>('/auth/password-reset/confirm', {
            method: 'POST',
            skipAuth: true,
            body: JSON.stringify({ token: resetToken.trim(), new_password: newPassword }),
          });
          pushToast(res.message, 'success');
          setNewPassword('');
          setResetToken('');
          setResetStep('request');
          setDevResetHint(null);
          switchMode('login');
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Authentication failed';
      setError(message);
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    if (loading || demoLoading || authSuccess) return;
    setError(null);
    setDemoLoading(true);
    try {
      await login('alex@devspace.dev', 'DevSpace123!', { rememberMe: true });
      pushToast('Signed in to Acme Engineering demo workspace', 'success');
      completeNavigation('/app');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Demo login failed';
      setError(message);
    } finally {
      setDemoLoading(false);
    }
  };

  const isBusy = loading || demoLoading || authSuccess;

  const headingText =
    mode === 'login'
      ? 'Welcome back'
      : mode === 'register'
        ? 'Create your account'
        : resetStep === 'request'
          ? 'Reset your password'
          : 'Set a new password';

  const subtitleText =
    mode === 'login'
      ? 'Sign in to access your workspaces, channels, and files.'
      : mode === 'register'
        ? 'Provision your OUTPOST profile to join or create a workspace.'
        : resetStep === 'request'
          ? 'Enter the email associated with your account to generate a reset token.'
          : 'Confirm your reset token and choose a new password.';

  const submitLabel =
    authSuccess
      ? 'Opening workspace…'
      : loading
        ? mode === 'login'
          ? 'Signing in…'
          : mode === 'register'
            ? 'Creating account…'
            : resetStep === 'request'
              ? 'Sending token…'
              : 'Resetting password…'
        : mode === 'login'
          ? 'Sign In'
          : mode === 'register'
            ? 'Create Account'
            : resetStep === 'request'
              ? 'Send Reset Token'
              : 'Reset Password';

  return (
    <div className="auth-shell min-h-[100dvh] relative overflow-x-hidden flex flex-col">
      <AuthBackground />

      {/* Top Navigation */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-5 sm:px-8 pt-5 sm:pt-7 flex items-center justify-between">
        <Link
          to="/"
          aria-label="OUTPOST Home"
          className="inline-flex items-center gap-2.5 group rounded-lg py-1 pr-2 transition-opacity hover:opacity-90"
        >
          <div className="w-8 h-8 rounded-lg bg-[#11131a] border border-white/[0.1] flex items-center justify-center shadow-sm transition-colors group-hover:border-white/[0.18]">
            <BrandLogo size={18} className="text-white" />
          </div>
          <span className="text-[15px] font-semibold tracking-[-0.02em] text-[#f5f5f7]">
            OUTPOST
          </span>
        </Link>

        <Link
          to="/"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-[#989ca8] hover:text-[#f5f5f7] hover:bg-white/[0.04] border border-transparent hover:border-white/[0.08] transition-all"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to Home</span>
        </Link>
      </header>

      {/* Main Two-Column Composition */}
      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-5 sm:px-8 py-8 sm:py-10 lg:py-12 grid grid-cols-1 lg:grid-cols-12 items-center gap-10 lg:gap-12">
        {/* LEFT COLUMN — Brand Statement & Collaboration Topology (Desktop) */}
        <section
          aria-label="About OUTPOST"
          className="auth-enter-left hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-center space-y-7 pr-4"
        >
          <div className="space-y-4 max-w-xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#11131a] border border-white/[0.08] text-[11px] font-mono text-[#989ca8]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#4f8cff]" />
              <span>OUTPOST WORKSPACE PLATFORM</span>
            </div>

            <h2 className="text-4xl xl:text-[44px] font-semibold tracking-[-0.035em] leading-[1.1] text-[#f5f5f7]">
              Your workspace.
              <br />
              Your people.
              <br />
              <span className="text-[#7da9ff]">Your progress.</span>
            </h2>

            <p className="text-[15px] text-[#989ca8] leading-relaxed max-w-md">
              Built for engineering teams that value clarity — real-time channels, shared Drive
              permissions, notice boards, and repository sync in one calm surface.
            </p>
          </div>

          <CollaborationNetwork />

          <ul className="flex flex-wrap items-center gap-x-6 gap-y-2.5 text-xs text-[#7c8190]">
            <li className="inline-flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5 text-[#6ea1ff]" aria-hidden="true" />
              <span>Granular 21-permission RBAC</span>
            </li>
            <li className="inline-flex items-center gap-2">
              <Radio className="w-3.5 h-3.5 text-[#6ea1ff]" aria-hidden="true" />
              <span>WebSocket live presence</span>
            </li>
            <li className="inline-flex items-center gap-2">
              <GitBranch className="w-3.5 h-3.5 text-[#6ea1ff]" aria-hidden="true" />
              <span>Integrated GitHub sync</span>
            </li>
          </ul>
        </section>

        {/* RIGHT COLUMN — Authentication Card */}
        <section
          aria-labelledby={headingId}
          className="lg:col-span-6 xl:col-span-5 flex flex-col items-center lg:items-end justify-center w-full"
        >
          {/* Tablet subtle tagline (visible on md only, hidden on mobile & desktop) */}
          <p className="hidden md:block lg:hidden text-xs font-medium tracking-wide text-[#8b909d] mb-5 text-center">
            Your workspace. Your people. Your progress.
          </p>

          <div
            className={`auth-enter-card w-full max-w-[420px] rounded-2xl bg-[#0c0d11]/95 border border-white/[0.085] shadow-[0_24px_80px_rgba(0,0,0,0.68)] relative overflow-hidden transition-all duration-200 ${
              authSuccess ? 'opacity-75 scale-[0.985]' : 'opacity-100 scale-100'
            }`}
          >
            {/* Subtle top hairline accent */}
            <div
              aria-hidden="true"
              className="h-px w-full"
              style={{
                background:
                  'linear-gradient(90deg, transparent 5%, rgba(79, 140, 255, 0.5) 50%, transparent 95%)',
              }}
            />

            <div className="p-6 sm:p-8 space-y-6">
              {/* Card Heading */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="w-9 h-9 rounded-xl bg-[#13151d] border border-white/[0.09] flex items-center justify-center shadow-inner">
                    <BrandLogo size={18} className="text-white" />
                  </div>
                  <span className="text-[11px] font-mono uppercase tracking-[0.08em] text-[#6e7382]">
                    {mode === 'login' && 'Authentication'}
                    {mode === 'register' && 'New Account'}
                    {mode === 'reset' && 'Recovery'}
                  </span>
                </div>

                <div>
                  <h1
                    id={headingId}
                    className="text-[22px] sm:text-2xl font-semibold tracking-[-0.025em] text-[#f5f5f7]"
                  >
                    {headingText}
                  </h1>
                  <p className="text-[13px] text-[#9095a3] mt-1 leading-relaxed">
                    {subtitleText}
                  </p>
                </div>
              </div>

              {/* Error Alert */}
              {error && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="auth-enter-mode flex items-start gap-2.5 p-3 rounded-xl border border-red-500/30 bg-red-500/[0.08] text-xs text-red-300 leading-relaxed"
                >
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              {/* Auth Form */}
              <form
                key={`${mode}-${resetStep}`}
                onSubmit={handleSubmit}
                noValidate
                aria-labelledby={headingId}
                className="auth-enter-mode space-y-4"
              >
                {mode === 'register' && (
                  <div className="space-y-4">
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor={fullNameId}
                        className="text-xs font-medium text-[#b9beca]"
                      >
                        Full name
                      </label>
                      <input
                        ref={fullNameRef}
                        id={fullNameId}
                        name="full_name"
                        type="text"
                        autoComplete="name"
                        enterKeyHint="next"
                        placeholder="Alex Rivera"
                        value={fullName}
                        onChange={(e) => {
                          setFullName(e.target.value);
                          clearFieldErrorOnInput('fullName', e.target.value);
                        }}
                        onBlur={(e) => handleFieldBlur('fullName', e.target.value)}
                        aria-invalid={Boolean(fieldErrors.fullName)}
                        aria-describedby={fieldErrors.fullName ? `${fullNameId}-err` : undefined}
                        disabled={isBusy}
                        required
                        className="auth-input"
                      />
                      {fieldErrors.fullName && (
                        <span id={`${fullNameId}-err`} className="text-[11px] text-red-400">
                          {fieldErrors.fullName}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor={usernameId}
                        className="text-xs font-medium text-[#b9beca]"
                      >
                        Username
                      </label>
                      <input
                        ref={usernameRef}
                        id={usernameId}
                        name="username"
                        type="text"
                        autoComplete="nickname"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="next"
                        placeholder="alexrivera"
                        value={username}
                        onChange={(e) => {
                          setUsername(e.target.value);
                          clearFieldErrorOnInput('username', e.target.value);
                        }}
                        onBlur={(e) => handleFieldBlur('username', e.target.value)}
                        aria-invalid={Boolean(fieldErrors.username)}
                        aria-describedby={fieldErrors.username ? `${usernameId}-err` : undefined}
                        disabled={isBusy}
                        required
                        className="auth-input"
                      />
                      {fieldErrors.username && (
                        <span id={`${usernameId}-err`} className="text-[11px] text-red-400">
                          {fieldErrors.username}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {(mode !== 'reset' || resetStep === 'request') && (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={emailId}
                      className="text-xs font-medium text-[#b9beca]"
                    >
                      Email address
                    </label>
                    <input
                      ref={emailRef}
                      id={emailId}
                      name="email"
                      type="email"
                      autoComplete={mode === 'register' ? 'email' : 'username'}
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      enterKeyHint={mode === 'reset' ? 'done' : 'next'}
                      placeholder="you@company.dev"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        clearFieldErrorOnInput('email', e.target.value);
                      }}
                      onBlur={(e) => {
                        if (touched.email || e.target.value.trim()) {
                          handleFieldBlur('email', e.target.value);
                        }
                      }}
                      aria-invalid={Boolean(fieldErrors.email)}
                      aria-describedby={fieldErrors.email ? `${emailId}-err` : undefined}
                      disabled={isBusy}
                      required
                      className="auth-input"
                    />
                    {fieldErrors.email && (
                      <span id={`${emailId}-err`} className="text-[11px] text-red-400">
                        {fieldErrors.email}
                      </span>
                    )}
                  </div>
                )}

                {(mode === 'login' || mode === 'register') && (
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={passwordId}
                      className="text-xs font-medium text-[#b9beca]"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <input
                        ref={passwordRef}
                        id={passwordId}
                        name="password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                        minLength={mode === 'register' ? 8 : undefined}
                        enterKeyHint="done"
                        placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter your password'}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          clearFieldErrorOnInput('password', e.target.value);
                        }}
                        onBlur={(e) => {
                          if (touched.password || e.target.value) {
                            handleFieldBlur('password', e.target.value);
                          }
                        }}
                        aria-invalid={Boolean(fieldErrors.password)}
                        aria-describedby={fieldErrors.password ? `${passwordId}-err` : undefined}
                        disabled={isBusy}
                        required
                        className="auth-input pr-11"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-pressed={showPassword}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        aria-describedby={pwWarningId}
                        disabled={isBusy}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-[#7c8190] hover:text-[#f5f5f7] hover:bg-white/[0.06] transition-all cursor-pointer disabled:opacity-40"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4 transition-transform duration-150 scale-100" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4 transition-transform duration-150 scale-100" aria-hidden="true" />
                        )}
                      </button>
                      <span id={pwWarningId} className="visually-hidden">
                        Warning: this will display your password on the screen.
                      </span>
                    </div>
                    {fieldErrors.password && (
                      <span id={`${passwordId}-err`} className="text-[11px] text-red-400">
                        {fieldErrors.password}
                      </span>
                    )}
                  </div>
                )}

                {mode === 'login' && (
                  <div className="flex items-center justify-between gap-3 pt-0.5">
                    <label
                      htmlFor={rememberId}
                      className="inline-flex items-center gap-2.5 text-xs text-[#a2a7b4] hover:text-[#e5e7ee] cursor-pointer select-none py-1 transition-colors"
                    >
                      <span className="relative inline-flex items-center justify-center w-4 h-4">
                        <input
                          id={rememberId}
                          name="remember"
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          disabled={isBusy}
                          className="peer appearance-none w-4 h-4 rounded-[5px] border border-white/[0.18] bg-[#090a0e] checked:bg-[#4f8cff] checked:border-[#4f8cff] transition-all cursor-pointer"
                        />
                        <Check
                          className="w-3 h-3 text-white pointer-events-none absolute opacity-0 peer-checked:opacity-100 transition-opacity duration-150"
                          strokeWidth={2.75}
                          aria-hidden="true"
                        />
                      </span>
                      <span>Remember me</span>
                    </label>

                    <button
                      type="button"
                      onClick={() => switchMode('reset')}
                      disabled={isBusy}
                      className="text-xs font-medium text-[#8ab4ff] hover:text-[#adcaff] transition-colors cursor-pointer py-1"
                    >
                      Forgot password?
                    </button>
                  </div>
                )}

                {mode === 'reset' && resetStep === 'confirm' && (
                  <div className="space-y-4">
                    {devResetHint && (
                      <div className="p-3 rounded-xl bg-[#4f8cff]/10 border border-[#4f8cff]/30 text-xs text-[#e5e7ee] space-y-1">
                        <div className="font-medium flex items-center gap-1.5 text-[#8ab4ff]">
                          <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Development Reset Token Generated</span>
                        </div>
                        <code className="block text-[11px] font-mono break-all text-[#b8c0d0]">
                          {devResetHint}
                        </code>
                      </div>
                    )}

                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor={resetTokenId}
                        className="text-xs font-medium text-[#b9beca]"
                      >
                        Reset token
                      </label>
                      <input
                        ref={resetTokenRef}
                        id={resetTokenId}
                        name="reset_token"
                        type="text"
                        autoComplete="one-time-code"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        enterKeyHint="next"
                        placeholder="Paste your reset token"
                        value={resetToken}
                        onChange={(e) => {
                          setResetToken(e.target.value);
                          clearFieldErrorOnInput('resetToken', e.target.value);
                        }}
                        onBlur={(e) => handleFieldBlur('resetToken', e.target.value)}
                        aria-invalid={Boolean(fieldErrors.resetToken)}
                        aria-describedby={fieldErrors.resetToken ? `${resetTokenId}-err` : undefined}
                        disabled={isBusy}
                        required
                        className="auth-input font-mono text-[13px]"
                      />
                      {fieldErrors.resetToken && (
                        <span id={`${resetTokenId}-err`} className="text-[11px] text-red-400">
                          {fieldErrors.resetToken}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor={newPasswordId}
                        className="text-xs font-medium text-[#b9beca]"
                      >
                        New password
                      </label>
                      <div className="relative">
                        <input
                          ref={newPasswordRef}
                          id={newPasswordId}
                          name="new_password"
                          type={showNewPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          minLength={8}
                          enterKeyHint="done"
                          placeholder="Minimum 8 characters"
                          value={newPassword}
                          onChange={(e) => {
                            setNewPassword(e.target.value);
                            clearFieldErrorOnInput('newPassword', e.target.value);
                          }}
                          onBlur={(e) => handleFieldBlur('newPassword', e.target.value)}
                          aria-invalid={Boolean(fieldErrors.newPassword)}
                          aria-describedby={fieldErrors.newPassword ? `${newPasswordId}-err` : undefined}
                          disabled={isBusy}
                          required
                          className="auth-input pr-11"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPassword((prev) => !prev)}
                          aria-pressed={showNewPassword}
                          aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                          disabled={isBusy}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-[#7c8190] hover:text-[#f5f5f7] hover:bg-white/[0.06] transition-all cursor-pointer disabled:opacity-40"
                        >
                          {showNewPassword ? (
                            <EyeOff className="w-4 h-4" aria-hidden="true" />
                          ) : (
                            <Eye className="w-4 h-4" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                      {fieldErrors.newPassword && (
                        <span id={`${newPasswordId}-err`} className="text-[11px] text-red-400">
                          {fieldErrors.newPassword}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Primary Submit Button */}
                <button
                  type="submit"
                  disabled={isBusy}
                  aria-busy={loading}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl font-medium text-[13.5px] tracking-[-0.01em] text-white bg-[#3c78f2] hover:bg-[#4e87f7] active:scale-[0.985] disabled:opacity-60 disabled:cursor-not-allowed transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_4px_16px_rgba(60,120,242,0.24)]"
                >
                  {loading && <progress aria-label={submitLabel} className="auth-spinner" />}
                  {authSuccess && (
                    <CheckCircle2 className="w-4 h-4 text-white" aria-hidden="true" />
                  )}
                  <span>{submitLabel}</span>
                  {!loading && !authSuccess && (
                    <ArrowRight className="w-3.5 h-3.5 opacity-85" aria-hidden="true" />
                  )}
                </button>
              </form>

              {/* Demo Workspace Quick Access (Login Mode) */}
              {mode === 'login' && (
                <div className="space-y-3 pt-1">
                  <div className="relative flex items-center justify-center">
                    <div className="absolute inset-x-0 h-px bg-white/[0.07]" />
                    <span className="relative px-3 bg-[#0c0d11] text-[11px] font-mono uppercase tracking-wider text-[#646875]">
                      or
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleDemoLogin}
                    disabled={isBusy}
                    aria-busy={demoLoading}
                    className="w-full min-h-[42px] px-4 py-2 rounded-xl text-[13px] font-medium text-[#e5e7ee] bg-[#13151d] hover:bg-[#181b25] active:scale-[0.985] border border-white/[0.09] hover:border-white/[0.16] transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {demoLoading ? (
                      <progress aria-label="Signing in to demo workspace" className="auth-spinner" />
                    ) : (
                      <BrandLogo size={15} className="text-[#8ab4ff]" />
                    )}
                    <span>{demoLoading ? 'Connecting workspace…' : 'Sign in with Demo Workspace'}</span>
                  </button>

                  <p className="text-[11px] font-mono text-[#646875] text-center">
                    alex@devspace.dev · DevSpace123!
                  </p>
                </div>
              )}

              {/* Card Footer Navigation */}
              <div className="pt-4 border-t border-white/[0.07] flex items-center justify-center text-xs text-[#8d92a0]">
                {mode === 'login' && (
                  <p>
                    Don&apos;t have an account?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('register')}
                      disabled={isBusy}
                      className="font-medium text-[#f5f5f7] hover:text-[#8ab4ff] transition-colors cursor-pointer"
                    >
                      Sign up
                    </button>
                  </p>
                )}

                {mode === 'register' && (
                  <p>
                    Already have an account?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      disabled={isBusy}
                      className="font-medium text-[#f5f5f7] hover:text-[#8ab4ff] transition-colors cursor-pointer"
                    >
                      Sign in
                    </button>
                  </p>
                )}

                {mode === 'reset' && (
                  <p>
                    Remembered your password?{' '}
                    <button
                      type="button"
                      onClick={() => switchMode('login')}
                      disabled={isBusy}
                      className="font-medium text-[#f5f5f7] hover:text-[#8ab4ff] transition-colors cursor-pointer"
                    >
                      Back to sign in
                    </button>
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
