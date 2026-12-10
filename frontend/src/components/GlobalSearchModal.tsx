import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckSquare, FileText, FolderKanban, MessageSquare, Search, Users } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useWS } from '../contexts/WebSocketContext';
import { useToast } from '../contexts/ToastContext';
import { DMThread, GlobalSearchResponse, SearchResultItem, UserSearchResult } from '../types';
import { Avatar, Modal } from './ui/Primitives';

export function GlobalSearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeWorkspace } = useWorkspace();
  const { getUserPresence } = useWS();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GlobalSearchResponse | null>(null);
  const [people, setPeople] = useState<UserSearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [startingDmUserId, setStartingDmUserId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults(null);
      setPeople([]);
      setStartingDmUserId(null);
      return;
    }
  }, [open]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!open || !trimmed) {
      setResults(null);
      setPeople([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const [wsRes, usersRes] = await Promise.all([
          activeWorkspace
            ? apiFetch<GlobalSearchResponse>(
                `/search?q=${encodeURIComponent(trimmed)}&workspace_id=${encodeURIComponent(activeWorkspace.id)}`
              ).catch(() => null)
            : Promise.resolve(null),
          apiFetch<UserSearchResult[]>(`/users/search?q=${encodeURIComponent(trimmed)}`).catch(
            () => [] as UserSearchResult[]
          ),
        ]);
        if (!cancelled) {
          setResults(wsRes);
          setPeople(usersRes);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, open, activeWorkspace?.id]);

  const handleSelect = (item: SearchResultItem) => {
    onClose();
    navigate(item.link);
  };

  const handleMessagePerson = async (person: UserSearchResult) => {
    setStartingDmUserId(person.id);
    try {
      const thread = await apiFetch<DMThread>('/dms', {
        method: 'POST',
        body: JSON.stringify({
          workspace_id: activeWorkspace?.id ?? null,
          recipient_id: person.id,
        }),
      });
      onClose();
      navigate(`/app/dm/${thread.id}`);
    } catch (err: any) {
      pushToast(err.message || 'Could not open direct message', 'error');
    } finally {
      setStartingDmUserId(null);
    }
  };

  const sections: { label: string; icon: React.ReactNode; items: SearchResultItem[] }[] = results
    ? [
        { label: 'Projects', icon: <FolderKanban className="w-3.5 h-3.5" />, items: results.projects },
        { label: 'Tasks', icon: <CheckSquare className="w-3.5 h-3.5" />, items: results.tasks },
        { label: 'Messages', icon: <MessageSquare className="w-3.5 h-3.5" />, items: results.messages },
        { label: 'Files', icon: <FileText className="w-3.5 h-3.5" />, items: results.files },
      ].filter((s) => s.items.length > 0)
    : [];

  return (
    <Modal open={open} onClose={onClose} title="Search Workspace" wide>
      <div className="space-y-4">
        <div className="relative">
          <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            autoFocus
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search people (@username, name, email), projects, tasks, files..."
            aria-label="Global workspace and people search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="w-full pl-9 pr-3 py-2 text-[13px] rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] focus:border-[var(--border-strong)] text-primary placeholder:text-muted focus:outline-none"
          />
        </div>

        {!query.trim() && (
          <p className="text-xs text-muted py-4 text-center">
            Type to search across {activeWorkspace?.name || 'your workspace'}. Press{' '}
            <kbd className="px-1.5 py-0.5 rounded-[2px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px]">
              Ctrl + K
            </kbd>{' '}
            anytime.
          </p>
        )}

        {loading && <p className="text-xs text-secondary py-4 text-center font-mono">Searching…</p>}

        {!loading && query.trim() && sections.length === 0 && people.length === 0 && (
          <p className="text-xs text-muted py-6 text-center">
            No matching people, projects, tasks, messages, or files found for &ldquo;{query}&rdquo;.
          </p>
        )}

        <div className="space-y-4 max-h-[52dvh] overflow-y-auto">
          {people.length > 0 && (
            <div>
              <div className="flex items-center gap-1.5 kicker mb-1.5 px-1">
                <Users className="w-3.5 h-3.5" />
                <span>People</span>
              </div>
              <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl overflow-hidden">
                {people.map((person) => {
                  const st = getUserPresence(person.id, person.presence_status);
                  return (
                    <div
                      key={person.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 hover:bg-[var(--bg-hover)] transition-colors"
                    >
                      <Link
                        to={`/profile/${encodeURIComponent(person.username)}`}
                        onClick={onClose}
                        className="flex items-center gap-2.5 min-w-0 flex-1 group"
                      >
                        <Avatar
                          name={person.full_name}
                          avatarUrl={person.avatar_url}
                          size="sm"
                          presence={st}
                        />
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-primary group-hover:underline truncate">
                            {person.full_name}
                          </div>
                          <div className="text-xs text-secondary truncate">
                            @{person.username}
                            {person.role_title ? ` · ${person.role_title}` : ''}
                            {` · ${st}`}
                          </div>
                        </div>
                      </Link>
                      <button
                        type="button"
                        disabled={startingDmUserId === person.id}
                        onClick={() => void handleMessagePerson(person)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-[var(--accent)] text-[var(--accent-text)] hover:opacity-90 disabled:opacity-50 shrink-0 cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        {startingDmUserId === person.id ? 'Opening...' : 'Message'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          {sections.map((sec) => (
            <div key={sec.label}>
              <div className="flex items-center gap-1.5 kicker mb-1.5 px-1">
                {sec.icon}
                <span>{sec.label}</span>
              </div>
              <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl overflow-hidden">
                {sec.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item)}
                    className="w-full text-left px-3 py-2 hover:bg-[var(--bg-hover)] transition-colors flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-primary truncate">{item.title}</div>
                      {item.subtitle && (
                        <div className="text-xs text-secondary truncate">{item.subtitle}</div>
                      )}
                    </div>
                    <span className="text-[10px] font-mono text-muted shrink-0 uppercase">{item.kind}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
