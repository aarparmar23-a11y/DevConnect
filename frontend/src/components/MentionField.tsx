import React, { useMemo, useRef, useState } from 'react';
import { ProjectMember } from '../types';
import { Avatar } from './ui/Primitives';

interface MentionFieldProps {
  label?: string;
  as?: 'textarea' | 'input';
  rows?: number;
  value: string;
  onChange: (nextValue: string, mentionedIds: string[]) => void;
  members: ProjectMember[];
  placeholder?: string;
  className?: string;
  inputId?: string;
  ariaLabel?: string;
}

export function resolveMentionedMemberIds(text: string, members: ProjectMember[]): string[] {
  const handles = new Set(
    Array.from((text || '').matchAll(/@([a-zA-Z0-9_-]{2,64})/g)).map((m) =>
      m[1].toLowerCase()
    )
  );
  if (handles.size === 0) return [];
  const ids: string[] = [];
  for (const m of members) {
    if (handles.has(m.user.username.toLowerCase()) && !ids.includes(m.user_id)) {
      ids.push(m.user_id);
    }
  }
  return ids;
}

export function MentionField({
  label,
  as = 'textarea',
  rows = 3,
  value,
  onChange,
  members,
  placeholder,
  className = '',
  inputId,
  ariaLabel,
}: MentionFieldProps) {
  const fieldRef = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [triggerIndex, setTriggerIndex] = useState<number>(-1);
  const [highlightIdx, setHighlightIdx] = useState(0);

  const candidates = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return members
      .filter(
        (m) =>
          !q ||
          m.user.username.toLowerCase().includes(q) ||
          m.user.full_name.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [members, mentionQuery]);

  const detectMentionTrigger = (text: string, cursorPos: number | null) => {
    if (cursorPos === null || cursorPos < 0) {
      setMentionQuery(null);
      return;
    }
    const before = text.slice(0, cursorPos);
    const match = before.match(/(^|\s)@([a-zA-Z0-9_-]{0,40})$/);
    if (match && match.index !== undefined) {
      const atIdx = before.lastIndexOf('@');
      setTriggerIndex(atIdx);
      setMentionQuery(match[2] || '');
      setHighlightIdx(0);
    } else {
      setMentionQuery(null);
      setTriggerIndex(-1);
    }
  };

  const insertMention = (member: ProjectMember) => {
    const el = fieldRef.current;
    const cursor = el?.selectionStart ?? value.length;
    const start = triggerIndex >= 0 ? triggerIndex : cursor;
    const prefix = value.slice(0, start);
    const suffix = value.slice(cursor);
    const token = `@${member.user.username} `;
    const nextValue = `${prefix}${token}${suffix}`;
    const ids = resolveMentionedMemberIds(nextValue, members);
    if (!ids.includes(member.user_id)) ids.push(member.user_id);
    onChange(nextValue, ids);
    setMentionQuery(null);
    setTriggerIndex(-1);

    window.requestAnimationFrame(() => {
      const nextPos = prefix.length + token.length;
      fieldRef.current?.focus();
      fieldRef.current?.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleValueChange = (e: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    const nextVal = e.target.value;
    const ids = resolveMentionedMemberIds(nextVal, members);
    onChange(nextVal, ids);
    detectMentionTrigger(nextVal, e.target.selectionStart);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>) => {
    if (mentionQuery === null || candidates.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => (i + 1) % candidates.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => (i - 1 + candidates.length) % candidates.length);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      const picked = candidates[highlightIdx] || candidates[0];
      if (picked) insertMention(picked);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setMentionQuery(null);
    }
  };

  const sharedClasses =
    as === 'textarea'
      ? `w-full px-3 py-2 text-sm rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary placeholder:text-muted focus:outline-none focus:border-[var(--border-strong)] resize-y ${className}`
      : `w-full px-3 py-2 text-xs rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-primary placeholder:text-muted focus:outline-none focus:border-[var(--border-strong)] ${className}`;

  return (
    <div className={label ? 'flex flex-col gap-1.5 relative' : 'relative flex-1'}>
      {label && (
        <label htmlFor={inputId} className="text-xs font-medium text-secondary">
          {label}
        </label>
      )}
      {as === 'textarea' ? (
        <textarea
          ref={fieldRef as React.RefObject<HTMLTextAreaElement>}
          id={inputId}
          rows={rows}
          aria-label={ariaLabel}
          placeholder={placeholder}
          value={value}
          onChange={handleValueChange}
          onKeyDown={handleKeyDown}
          onClick={(e) => detectMentionTrigger(value, e.currentTarget.selectionStart)}
          className={sharedClasses}
        />
      ) : (
        <input
          ref={fieldRef as React.RefObject<HTMLInputElement>}
          id={inputId}
          type="text"
          aria-label={ariaLabel}
          placeholder={placeholder}
          value={value}
          onChange={handleValueChange}
          onKeyDown={handleKeyDown}
          onClick={(e) => detectMentionTrigger(value, e.currentTarget.selectionStart)}
          className={sharedClasses}
        />
      )}

      {mentionQuery !== null && (
        <div
          role="listbox"
          aria-label="Project members to mention"
          className="absolute left-0 right-0 top-full mt-1 z-50 rounded-xl surface-elevated border border-[var(--border-strong)] shadow-2xl max-h-48 overflow-y-auto divide-y divide-[var(--border-subtle)]"
        >
          {candidates.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-muted">
              No project members match @{mentionQuery}
            </div>
          ) : (
            candidates.map((m, idx) => (
              <button
                key={m.user_id}
                type="button"
                role="option"
                aria-selected={idx === highlightIdx}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertMention(m);
                }}
                className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs cursor-pointer transition-colors ${
                  idx === highlightIdx ? 'bg-[var(--bg-hover)]' : 'hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Avatar
                    name={m.user.full_name}
                    avatarUrl={m.user.avatar_url}
                    size="xs"
                    presence={m.user.presence_status}
                  />
                  <span className="font-medium text-primary truncate">{m.user.full_name}</span>
                </span>
                <span className="text-[11px] font-mono text-muted shrink-0">
                  @{m.user.username}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
