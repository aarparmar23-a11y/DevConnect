import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  HelpCircle,
  LogOut,
  Settings,
  User as UserIcon,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { PresenceStatus, UserProfile } from '../../types';
import { Avatar, PresenceDot } from '../ui/Primitives';

interface AccountDropdownProps {
  user: UserProfile | null;
  presence: PresenceStatus | 'idle';
  onOpenWorkspaces: () => void;
  onSignOut: () => void;
}

const PRESENCE_LABELS: Record<PresenceStatus, string> = {
  online: 'Online',
  away: 'Away',
  busy: 'Busy',
  dnd: 'Do Not Disturb',
  offline: 'Offline',
};

export function AccountDropdown({
  user,
  presence,
  onOpenWorkspaces,
  onSignOut,
}: AccountDropdownProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerId = useId();
  const menuId = useId();
  const navigate = useNavigate();

  const normalizedPresence: PresenceStatus = presence === 'idle' ? 'away' : presence;

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'Tab') {
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const getMenuItems = (): HTMLElement[] => {
    if (!menuRef.current) return [];
    return Array.from(menuRef.current.querySelectorAll<HTMLElement>('[role="menuitem"]'));
  };

  const focusItemAt = (index: number) => {
    const items = getMenuItems();
    if (items.length === 0) return;
    const bounded = ((index % items.length) + items.length) % items.length;
    items[bounded].focus();
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      window.requestAnimationFrame(() => focusItemAt(0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      window.requestAnimationFrame(() => focusItemAt(getMenuItems().length - 1));
    }
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = getMenuItems();
    if (items.length === 0) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusItemAt(currentIndex < 0 ? 0 : currentIndex + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusItemAt(currentIndex < 0 ? items.length - 1 : currentIndex - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusItemAt(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      focusItemAt(items.length - 1);
    }
  };

  const runAction = (action: () => void) => {
    setOpen(false);
    action();
  };

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`Account menu for ${user?.full_name || 'User'}`}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className={`inline-flex items-center gap-1.5 p-1 pr-1.5 rounded-full border transition-colors cursor-pointer ${
          open
            ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
            : 'border-transparent hover:bg-[var(--bg-hover)] hover:border-[var(--border-subtle)]'
        }`}
      >
        <Avatar
          name={user?.full_name || 'U'}
          avatarUrl={user?.avatar_url}
          size="sm"
          presence={normalizedPresence}
        />
        <ChevronDown
          className={`w-3.5 h-3.5 text-muted transition-transform duration-150 ${
            open ? 'rotate-180 text-primary' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      <div
        ref={menuRef}
        id={menuId}
        role="menu"
        aria-labelledby={triggerId}
        data-open={open}
        aria-hidden={!open}
        onKeyDown={handleMenuKeyDown}
        className="outpost-dropdown-panel absolute right-0 top-full mt-2 w-64 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-strong)] shadow-2xl z-50 overflow-hidden"
      >
        {/* User Identity Header */}
        <div className="px-3.5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/40">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar
              name={user?.full_name || 'U'}
              avatarUrl={user?.avatar_url}
              size="md"
              presence={normalizedPresence}
            />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold text-primary truncate leading-tight">
                {user?.full_name || 'Account'}
              </div>
              <div className="text-[11px] font-mono text-muted truncate mt-0.5">
                @{user?.username || 'user'}
              </div>
            </div>
          </div>
          <div className="mt-2.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[11px] text-secondary">
            <PresenceDot presence={normalizedPresence} size="sm" glow />
            <span>{PRESENCE_LABELS[normalizedPresence]}</span>
            {user?.status_text && (
              <>
                <span className="text-muted">·</span>
                <span className="truncate max-w-[130px] text-muted">{user.status_text}</span>
              </>
            )}
          </div>
        </div>

        {/* Navigation & Workspace Items */}
        <div className="p-1.5 space-y-0.5">
          <button
            type="button"
            role="menuitem"
            tabIndex={open ? 0 : -1}
            onClick={() => runAction(() => navigate('/profile'))}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-secondary hover:text-primary hover:bg-[var(--bg-hover)] focus:bg-[var(--bg-hover)] focus:text-primary focus:outline-none transition-colors cursor-pointer text-left"
          >
            <UserIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>My Profile</span>
          </button>

          <button
            type="button"
            role="menuitem"
            tabIndex={open ? 0 : -1}
            onClick={() => runAction(onOpenWorkspaces)}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-secondary hover:text-primary hover:bg-[var(--bg-hover)] focus:bg-[var(--bg-hover)] focus:text-primary focus:outline-none transition-colors cursor-pointer text-left"
          >
            <Building2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>My Workspaces</span>
          </button>

          <button
            type="button"
            role="menuitem"
            tabIndex={open ? 0 : -1}
            onClick={() => runAction(() => navigate('/app/settings'))}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-secondary hover:text-primary hover:bg-[var(--bg-hover)] focus:bg-[var(--bg-hover)] focus:text-primary focus:outline-none transition-colors cursor-pointer text-left"
          >
            <Settings className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Settings</span>
          </button>

          <button
            type="button"
            role="menuitem"
            tabIndex={open ? 0 : -1}
            onClick={() => runAction(() => navigate('/#docs'))}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-secondary hover:text-primary hover:bg-[var(--bg-hover)] focus:bg-[var(--bg-hover)] focus:text-primary focus:outline-none transition-colors cursor-pointer text-left"
          >
            <HelpCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Help &amp; Support</span>
          </button>
        </div>

        <hr aria-hidden="true" className="border-t border-[var(--border-subtle)] my-0" />

        {/* Sign Out */}
        <div className="p-1.5">
          <button
            type="button"
            role="menuitem"
            tabIndex={open ? 0 : -1}
            onClick={() => runAction(onSignOut)}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium text-[var(--danger)] hover:bg-rose-500/10 focus:bg-rose-500/10 focus:outline-none transition-colors cursor-pointer text-left"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
