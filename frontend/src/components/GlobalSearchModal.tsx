import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckSquare, FileText, FolderKanban, MessageSquare, Search } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { GlobalSearchResponse, SearchResultItem } from '../types';
import { Modal } from './ui/Primitives';

export function GlobalSearchModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeWorkspace } = useWorkspace();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<GlobalSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setResults(null);
      return;
    }
  }, [open]);

  useEffect(() => {
    if (!open || !activeWorkspace || !query.trim()) {
      setResults(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiFetch<GlobalSearchResponse>(
          `/search?q=${encodeURIComponent(query.trim())}&workspace_id=${encodeURIComponent(activeWorkspace.id)}`
        );
        setResults(res);
      } catch {
        setResults(null);
      } finally {
        setLoading(false);
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [query, open, activeWorkspace?.id]);

  const handleSelect = (item: SearchResultItem) => {
    onClose();
    navigate(item.link);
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
            placeholder="Search projects, tasks, messages, and files..."
            aria-label="Global workspace search"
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

        {!loading && query.trim() && sections.length === 0 && (
          <p className="text-xs text-muted py-6 text-center">
            No matching projects, tasks, messages, or files found for "{query}".
          </p>
        )}

        <div className="space-y-4 max-h-[52dvh] overflow-y-auto">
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
