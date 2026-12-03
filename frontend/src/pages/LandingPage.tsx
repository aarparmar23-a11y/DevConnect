import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  FolderOpen,
  GitBranch,
  Hash,
  KanbanSquare,
  Layers,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Zap,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { Button } from '../components/ui/Primitives';

const FEATURES = [
  {
    icon: Hash,
    title: 'Real-time Channels & DMs',
    desc: 'Project-scoped Discord-style channels, direct messages, replies, emoji reactions, typing indicators, and live presence over WebSockets.',
  },
  {
    icon: KanbanSquare,
    title: '5-Stage Kanban Boards',
    desc: 'Organize sprints across Backlog, To Do, In Progress, Review, and Done with priorities, due dates, assignees, labels, and comments.',
  },
  {
    icon: FolderOpen,
    title: 'Shared Drive & Permissions',
    desc: 'Hierarchical folders, instant file previews for code/Markdown/images/PDFs, granular access controls, and MinIO-ready storage.',
  },
  {
    icon: GitBranch,
    title: 'GitHub OAuth & Repo Sync',
    desc: 'Link repositories to projects and inspect live branches, commits, pull requests, and issues with server-side encrypted tokens.',
  },
  {
    icon: ShieldCheck,
    title: 'Workspace RBAC & Security',
    desc: 'Argon2 password hashing, rotating JWT refresh tokens, role-based workspace controls, and strict file permission enforcement.',
  },
  {
    icon: Sparkles,
    title: 'AI-Ready Architecture',
    desc: 'Built-in integration layer prepared for local Ollama models for document summarisation, semantic search, and project briefs.',
  },
];

export function LandingPage() {
  const { user } = useAuth();
  const { resolvedTheme, toggleQuick } = useTheme();

  return (
    <div className="min-h-[100dvh] surface-canvas text-primary flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/85 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-5 h-15 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5 font-semibold tracking-tight text-base">
            <span className="w-8 h-8 rounded-lg bg-[var(--accent)] text-white flex items-center justify-center shadow-sm">
              <Layers className="w-4 h-4" />
            </span>
            <span>DevSpace</span>
          </Link>

          <nav aria-label="Landing navigation" className="flex items-center gap-3">
            <button
              type="button"
              onClick={toggleQuick}
              aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} mode`}
              className="p-2 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            {user ? (
              <Link to="/app">
                <Button size="sm">
                  Open Workspace <ArrowRight className="w-3.5 h-3.5" />
                </Button>
              </Link>
            ) : (
              <>
                <Link to="/login">
                  <Button variant="ghost" size="sm">
                    Sign in
                  </Button>
                </Link>
                <Link to="/register">
                  <Button size="sm">Get Started</Button>
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="max-w-6xl mx-auto px-5 pt-16 pb-14 md:pt-24 md:pb-20 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[var(--accent-soft)] border border-indigo-500/25 text-xs font-medium text-[var(--accent)] mb-6">
            <Zap className="w-3.5 h-3.5" />
            All-in-one developer collaboration workspace
          </div>

          <h1 className="text-4xl sm:text-5xl md:text-6xl font-bold tracking-tight max-w-3xl mx-auto leading-[1.1] mb-5">
            Where engineering teams{' '}
            <span className="text-[var(--accent)]">chat, ship, and store</span> in one place.
          </h1>

          <p className="text-base sm:text-lg text-secondary max-w-2xl mx-auto mb-8 leading-relaxed">
            DevSpace unifies Discord-speed real-time messaging, Trello-style Kanban execution,
            Google Drive-grade file management, and GitHub repository insights inside one cohesive,
            keyboard-first workspace.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <Link to={user ? '/app' : '/register'}>
              <Button size="lg">
                {user ? 'Go to Dashboard' : 'Launch Your Workspace'}
                <ArrowRight className="w-4 h-4" />
              </Button>
            </Link>
            <Link to="/login">
              <Button variant="secondary" size="lg">
                Try Demo Workspace
              </Button>
            </Link>
          </div>

          {/* Product Preview Window */}
          <div className="mt-14 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl overflow-hidden text-left">
            <div className="h-10 px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400/80" />
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500/80" />
              </div>
              <span className="text-[11px] font-mono text-muted">
                acme-engineering / devspace-core
              </span>
              <span className="text-[11px] text-emerald-400 font-medium">● WebSocket Live</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-[var(--border-subtle)]">
              <div className="p-4 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Workspace Rail
                </div>
                <div className="space-y-1.5 text-xs">
                  <div className="px-2.5 py-1.5 rounded-md bg-[var(--bg-active)] font-medium">
                    # general
                  </div>
                  <div className="px-2.5 py-1.5 rounded-md text-secondary"># backend-api</div>
                  <div className="px-2.5 py-1.5 rounded-md text-secondary">Kanban Board (6)</div>
                  <div className="px-2.5 py-1.5 rounded-md text-secondary">Shared Drive</div>
                  <div className="px-2.5 py-1.5 rounded-md text-secondary">GitHub Repos</div>
                </div>
              </div>
              <div className="p-4 md:col-span-2 space-y-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Realtime Channel · #general
                </div>
                <div className="space-y-2.5 text-xs">
                  <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <span className="font-semibold text-primary">Alex Rivera</span>{' '}
                    <span className="text-muted">· 10:15 AM</span>
                    <p className="text-secondary mt-1">
                      JWT refresh rotation and WebSocket rooms are live in Acme Engineering.
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <span className="font-semibold text-primary">Maya Chen</span>{' '}
                    <span className="text-muted">· 10:18 AM</span>
                    <p className="text-secondary mt-1">
                      Moved "Audit file permission matrix" to Review on the Kanban board. 🚀 2
                    </p>
                  </div>
                </div>
              </div>
              <div className="p-4 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Kanban Snapshot
                </div>
                <div className="space-y-2 text-xs">
                  <div className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-amber-400 font-medium mb-0.5">IN PROGRESS</div>
                    <div className="font-medium">Optimize WS heartbeat</div>
                  </div>
                  <div className="p-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-emerald-400 font-medium mb-0.5">DONE</div>
                    <div className="font-medium">Ship JWT token rotation</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section className="max-w-6xl mx-auto px-5 py-14 border-t border-[var(--border-subtle)]">
          <div className="mb-10">
            <h2 className="text-2xl font-bold tracking-tight mb-2">
              Built for high-velocity engineering teams
            </h2>
            <p className="text-sm text-secondary max-w-xl">
              Every module shares one permission model, global search index, and live activity stream.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {FEATURES.map((f) => {
              const Icon = f.icon;
              return (
                <div
                  key={f.title}
                  className="p-5 rounded-xl surface-card hover:border-[var(--border-strong)] transition-colors"
                >
                  <div className="w-9 h-9 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center mb-3.5">
                    <Icon className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-semibold mb-1.5">{f.title}</h3>
                  <p className="text-xs text-secondary leading-relaxed">{f.desc}</p>
                </div>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-subtle)] py-6 px-5 text-center text-xs text-muted">
        DevSpace — FastAPI, PostgreSQL, React, TypeScript & WebSockets
      </footer>
    </div>
  );
}
