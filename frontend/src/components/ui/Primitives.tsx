import React, { useEffect, useId, useRef } from 'react';
import { Loader2, X } from 'lucide-react';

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
    'inline-flex items-center justify-center gap-2 font-medium rounded-lg transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed select-none';
  const sizes = {
    sm: 'text-xs px-2.5 py-1.5 min-h-[28px]',
    md: 'text-sm px-3.5 py-2 min-h-[36px]',
    lg: 'text-sm px-5 py-2.5 min-h-[42px]',
  };
  const variants = {
    primary: 'bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] shadow-sm',
    secondary:
      'bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] border border-[var(--border-subtle)]',
    ghost: 'hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
    danger: 'bg-rose-600 hover:bg-rose-500 text-white',
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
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
        <label htmlFor={inputId} className="text-xs font-medium text-secondary">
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
        className={`w-full px-3 py-2 text-sm rounded-lg bg-[var(--bg-canvas)] border ${
          error ? 'border-rose-500' : 'border-[var(--border-subtle)] focus:border-[var(--accent)]'
        } text-primary placeholder:text-muted transition-colors ${className}`}
        {...rest}
      />
      {error && (
        <span id={errId} className="text-xs text-rose-500">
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
        <label htmlFor={inputId} className="text-xs font-medium text-secondary">
          {label}
        </label>
      )}
      <textarea
        id={inputId}
        className={`w-full px-3 py-2 text-sm rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--accent)] text-primary placeholder:text-muted transition-colors ${className}`}
        {...rest}
      />
    </div>
  );
}

export function Avatar({
  name,
  avatarUrl,
  size = 'md',
  presence,
}: {
  name: string;
  avatarUrl?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  presence?: 'online' | 'idle' | 'dnd' | 'offline';
}) {
  const sizes = {
    xs: 'w-5 h-5 text-[10px]',
    sm: 'w-7 h-7 text-xs',
    md: 'w-8 h-8 text-xs',
    lg: 'w-11 h-11 text-sm',
  };
  const initials = name
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const presenceColors = {
    online: 'bg-emerald-500',
    idle: 'bg-amber-400',
    dnd: 'bg-rose-500',
    offline: 'bg-slate-500',
  };

  return (
    <div className="relative inline-flex shrink-0">
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt={name}
          className={`${sizes[size]} rounded-full object-cover border border-[var(--border-subtle)]`}
        />
      ) : (
        <div
          aria-hidden="true"
          className={`${sizes[size]} rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-semibold flex items-center justify-center border border-[var(--border-subtle)]`}
        >
          {initials || '?'}
        </div>
      )}
      {presence && (
        <span
          title={`Status: ${presence}`}
          className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[var(--bg-surface)] ${presenceColors[presence]}`}
        />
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
    accent: 'bg-[var(--accent-soft)] text-[var(--accent)] border-indigo-500/20',
    success: 'bg-emerald-500/12 text-emerald-400 border-emerald-500/25',
    warning: 'bg-amber-500/12 text-amber-400 border-amber-500/25',
    danger: 'bg-rose-500/12 text-rose-400 border-rose-500/25',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded-md border ${tones[tone]} ${className}`}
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
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)]">
        <h2 id={titleId} className="text-base font-semibold text-primary">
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
    <div className="flex flex-col items-center justify-center text-center py-12 px-6 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/50">
      <div className="w-11 h-11 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary mb-3">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-primary mb-1">{title}</h3>
      <p className="text-xs text-secondary max-w-sm mb-4 leading-relaxed">{description}</p>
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
          className="h-14 rounded-xl bg-[var(--bg-elevated)] animate-pulse border border-[var(--border-subtle)]"
        />
      ))}
    </div>
  );
}
