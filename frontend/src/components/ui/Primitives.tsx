import React, { useEffect, useId, useRef } from 'react';
import { Loader2, X } from 'lucide-react';
import { resolveMediaUrl } from '../../api/client';
import { PresenceStatus } from '../../types';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  className = '',
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed select-none tracking-[-0.01em]';
  const sizes = {
    sm: 'text-xs px-3 py-1.5 min-h-[32px]',
    md: 'text-[13px] px-4 py-2 min-h-[36px]',
    lg: 'text-[13px] px-5 py-2.5 min-h-[42px]',
  };
  const variants = {
    primary:
      'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] border border-transparent shadow-sm',
    secondary:
      'bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] border border-[var(--border-strong)]',
    ghost:
      'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent',
    danger:
      'bg-[var(--danger)] hover:opacity-90 text-white border border-transparent',
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
}

export function Input({ label, hint, error, id, className = '', ...rest }: InputProps) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const hintId = `${inputId}-hint`;
  const errId = `${inputId}-err`;

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-secondary"
        >
          {label}
        </label>
      )}
      {hint && (
        <span id={hintId} className="text-xs text-muted">
          {hint}
        </span>
      )}
      <input
        id={inputId}
        aria-describedby={error ? errId : hint ? hintId : undefined}
        aria-invalid={error ? true : undefined}
        className={`w-full px-3.5 py-2 text-[13px] rounded-lg bg-[var(--bg-canvas)] border ${
          error
            ? 'border-[var(--danger)]'
            : 'border-[var(--border-subtle)] focus:border-[var(--border-strong)]'
        } text-primary placeholder:text-muted transition-colors focus:outline-none ${className}`}
        {...rest}
      />
      {error && (
        <span id={errId} className="text-xs text-[var(--danger)]">
          {error}
        </span>
      )}
    </div>
  );
}

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
}

export function Textarea({ label, id, className = '', ...rest }: TextareaProps) {
  const generatedId = useId();
  const inputId = id || generatedId;

  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-secondary"
        >
          {label}
        </label>
      )}
      <textarea
        id={inputId}
        className={`w-full px-3.5 py-2 text-[13px] rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-primary placeholder:text-muted transition-colors focus:outline-none ${className}`}
        {...rest}
      />
    </div>
  );
}

export function PresenceDot({
  presence,
  size = 'md',
  glow = false,
}: {
  presence: PresenceStatus | 'idle';
  size?: 'sm' | 'md';
  glow?: boolean;
}) {
  const normalized: PresenceStatus = presence === 'idle' ? 'away' : presence;
  const labels: Record<PresenceStatus, string> = {
    online: 'Online',
    away: 'Away',
    busy: 'Busy',
    dnd: 'Do Not Disturb',
    offline: 'Offline',
  };
  const colors: Record<PresenceStatus, string> = {
    online: 'bg-[var(--success)]',
    away: 'bg-[var(--warning)]',
    busy: 'bg-[var(--danger)]',
    dnd: 'bg-[var(--danger)]',
    offline: 'bg-[var(--text-muted)]',
  };
  const dims = size === 'sm' ? 'w-1.5 h-1.5' : 'w-2 h-2';
  const glowStyle =
    glow && normalized === 'online'
      ? { boxShadow: '0 0 8px rgba(34, 197, 94, 0.7)' }
      : undefined;

  return (
    <span
      title={`Status: ${labels[normalized]}`}
      aria-label={`Status: ${labels[normalized]}`}
      style={glowStyle}
      className={`${dims} rounded-full inline-flex items-center justify-center shrink-0 ${colors[normalized]}`}
    >
      {normalized === 'dnd' && (
        <span className="w-1 h-[1.5px] bg-white rounded-full block" />
      )}
    </span>
  );
}

export function Avatar({
  name,
  avatarUrl,
  size = 'md',
  presence,
  className = '',
}: {
  name: string;
  avatarUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  presence?: PresenceStatus | 'idle';
  className?: string;
}) {
  const sizes = {
    xs: 'w-5 h-5 text-[9px]',
    sm: 'w-7 h-7 text-[11px]',
    md: 'w-8 h-8 text-xs',
    lg: 'w-11 h-11 text-sm',
    xl: 'w-20 h-20 sm:w-24 sm:h-24 text-2xl',
  };
  const resolvedAvatarUrl = resolveMediaUrl(avatarUrl);
  const initials = name
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const normalized: PresenceStatus | undefined = presence
    ? presence === 'idle'
      ? 'away'
      : presence
    : undefined;
  const presenceColors: Record<PresenceStatus, string> = {
    online: 'bg-[var(--success)]',
    away: 'bg-[var(--warning)]',
    busy: 'bg-[var(--danger)]',
    dnd: 'bg-[var(--danger)]',
    offline: 'bg-[var(--text-muted)]',
  };
  const presenceLabels: Record<PresenceStatus, string> = {
    online: 'Online',
    away: 'Away',
    busy: 'Busy',
    dnd: 'Do Not Disturb',
    offline: 'Offline',
  };
  const dotSizes =
    size === 'xl'
      ? 'bottom-1 right-1 w-4 h-4 ring-[3px]'
      : '-bottom-0.5 -right-0.5 w-2.5 h-2.5 ring-2';

  return (
    <div className={`relative inline-flex w-fit shrink-0 ${className}`}>
      {resolvedAvatarUrl ? (
        <img
          src={resolvedAvatarUrl}
          alt={name}
          loading="lazy"
          decoding="async"
          className={`${sizes[size]} rounded-full object-cover border border-[var(--border-subtle)] bg-[var(--bg-elevated)]`}
        />
      ) : (
        <div
          aria-hidden="true"
          className={`${sizes[size]} rounded-full bg-[var(--bg-elevated)] text-[var(--text-primary)] font-medium flex items-center justify-center border border-[var(--border-subtle)]`}
        >
          {initials || '?'}
        </div>
      )}
      {normalized && (
        <span
          title={`Status: ${presenceLabels[normalized]}`}
          className={`absolute ${dotSizes} rounded-full ring-[var(--bg-surface)] flex items-center justify-center ${presenceColors[normalized]}`}
        >
          {normalized === 'dnd' && (
            <span className="w-1.5 h-[1.5px] bg-white rounded-full block" />
          )}
        </span>
      )}
    </div>
  );
}

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
  className?: string;
}) {
  const tones = {
    neutral: 'bg-[var(--bg-elevated)] text-secondary border-[var(--border-subtle)]',
    accent: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]',
    success: 'bg-emerald-500/10 text-[var(--success)] border-emerald-500/20',
    warning: 'bg-amber-500/10 text-[var(--warning)] border-amber-500/20',
    danger: 'bg-rose-500/10 text-[var(--danger)] border-rose-500/20',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-medium rounded-md border tracking-wide ${tones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  wide = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={`devspace-dialog ${wide ? 'wide' : ''}`}
    >
      <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border-subtle)]">
        <h2 id={titleId} className="text-sm font-semibold tracking-tight text-primary">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="p-1.5 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-5 max-h-[80dvh] overflow-y-auto">{children}</div>
    </dialog>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)]">
      <div className="w-10 h-10 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary mb-3">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-primary mb-1">{title}</h3>
      <p className="text-xs text-secondary max-w-md mb-4 leading-relaxed">{description}</p>
      {action}
    </div>
  );
}

export function SkeletonList({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2.5" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-12 rounded-xl bg-[var(--bg-elevated)] animate-pulse border border-[var(--border-subtle)]"
        />
      ))}
    </div>
  );
}
