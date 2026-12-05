import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Moon, Sun } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { Button } from '../components/ui/Primitives';

const MODULES = [
  {
    index: '01',
    code: 'MSG / WS',
    title: 'Real-time Channels & DMs',
    desc: 'Project-scoped channels, direct threads, replies, reactions, and live presence synced over persistent WebSockets.',
  },
  {
    index: '02',
    code: 'KNB / 05',
    title: 'Five-Stage Kanban',
    desc: 'Structured sprint flow across Backlog, To Do, In Progress, Review, and Done with priorities, due dates, and comments.',
  },
  {
    index: '03',
    code: 'DRV / ACL',
    title: 'Shared Drive & Permissions',
    desc: 'Nested folders, inline previews for source code, Markdown, images, and PDFs, with per-user access controls.',
  },
  {
    index: '04',
    code: 'GIT / SYNC',
    title: 'GitHub Repository Inspector',
    desc: 'Link repositories directly to projects to inspect branches, commits, pull requests, and open issues in one place.',
  },
  {
    index: '05',
    code: 'SEC / RBAC',
    title: 'Workspace Access Control',
    desc: 'Argon2 credential hashing, rotating JWT refresh tokens, role-based workspace memberships, and explicit file scopes.',
  },
  {
    index: '06',
    code: 'LOC / LLM',
    title: 'Local Ollama Integration',
    desc: 'Optional server-side layer prepared for self-hosted Ollama models for document summaries and project briefs.',
  },
];

export function LandingPage() {
  const { user } = useAuth();
  const { resolvedTheme, toggleQuick } = useTheme();

  return (
    <div className="min-h-[100dvh] surface-canvas text-primary flex flex-col">
      {/* Top Architectural Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/95 backdrop-blur-sm">
        <div className="max-w-6xl mx-auto px-6 h-13 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3">
            <span className="w-5 h-5 rounded-[2px] bg-[var(--text-primary)] text-[var(--bg-canvas)] flex items-center justify-center font-mono text-[10px] font-semibold">
              D
            </span>
            <span className="font-semibold tracking-tight text-sm">DevSpace</span>
            <span className="hidden sm:inline text-[10px] font-mono text-muted border-l border-[var(--border-subtle)] pl-3">
              SYS // WORKSPACE
            </span>
          </Link>

          <nav aria-label="Landing navigation" className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleQuick}
              aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} mode`}
              className="p-2 rounded-[3px] text-secondary hover:text-primary hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              {resolvedTheme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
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
        {/* Asymmetric Swiss Hero */}
        <section className="max-w-6xl mx-auto px-6 pt-14 pb-12 md:pt-20 md:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-end">
            <div className="lg:col-span-7 space-y-5">
              <div className="flex items-center gap-2.5 text-[11px] font-mono uppercase tracking-[0.12em] text-muted">
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
                <span>Engineering Collaboration System</span>
              </div>

              <h1 className="font-display text-4xl sm:text-5xl md:text-[56px] font-normal tracking-[-0.025em] leading-[1.06] text-primary">
                One quiet surface for teams who{' '}
                <em className="italic text-[var(--accent)]">chat, track, and ship</em>.
              </h1>
            </div>

            <div className="lg:col-span-5 space-y-5 lg:border-l lg:border-[var(--border-subtle)] lg:pl-8">
              <p className="text-sm text-secondary leading-relaxed">
                DevSpace consolidates real-time engineering channels, five-stage Kanban execution,
                permissioned project files, and GitHub repository telemetry into a single
                keyboard-first interface.
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                <Link to={user ? '/app' : '/register'}>
                  <Button size="lg">
                    {user ? 'Go to Dashboard' : 'Launch Workspace'}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Button>
                </Link>
                <Link to="/login">
                  <Button variant="secondary" size="lg">
                    Try Demo Workspace
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Button>
                </Link>
              </div>

              <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-[10px] font-mono text-muted uppercase tracking-wider">
                <span>FastAPI · PostgreSQL · React</span>
                <span className="tabular-nums">⌘K Command Index</span>
              </div>
            </div>
          </div>

          {/* Architectural System Blueprint Preview (Zero fake traffic lights) */}
          <div className="mt-12 border border-[var(--border-strong)] bg-[var(--bg-surface)] rounded-[3px] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between text-[11px] font-mono">
              <div className="flex items-center gap-3 text-secondary">
                <span className="text-primary font-medium">ACME-ENG</span>
                <span className="text-muted">/</span>
                <span>devspace-core</span>
              </div>
              <div className="flex items-center gap-4 text-[10px] uppercase tracking-wider">
                <span className="text-muted hidden sm:inline">4 MODULES ACTIVE</span>
                <span className="inline-flex items-center gap-1.5 text-[var(--success)]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)]" />
                  WS CONNECTED
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-[var(--border-subtle)]">
              {/* Navigation Rail */}
              <div className="md:col-span-3 p-4 space-y-3 bg-[var(--bg-surface)]">
                <div className="kicker">Index</div>
                <div className="space-y-1 text-xs font-mono">
                  <div className="px-2.5 py-1.5 bg-[var(--bg-active)] border-l-2 border-[var(--accent)] text-primary font-medium">
                    # general
                  </div>
                  <div className="px-2.5 py-1.5 text-secondary"># backend-api</div>
                  <div className="px-2.5 py-1.5 text-secondary">Kanban Board (06)</div>
                  <div className="px-2.5 py-1.5 text-secondary">Shared Drive</div>
                  <div className="px-2.5 py-1.5 text-secondary">GitHub Sync</div>
                </div>
              </div>

              {/* Channel Feed */}
              <div className="md:col-span-6 p-4 space-y-3 bg-[var(--bg-canvas)]">
                <div className="flex items-center justify-between">
                  <span className="kicker">Stream · #general</span>
                  <span className="text-[10px] font-mono text-muted tabular-nums">TODAY</span>
                </div>
                <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  <div className="p-3 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-primary">Alex Rivera</span>
                      <span className="text-[10px] font-mono text-muted tabular-nums">10:15</span>
                    </div>
                    <p className="text-xs text-secondary leading-relaxed">
                      JWT refresh rotation and WebSocket rooms are deployed to staging.
                    </p>
                  </div>
                  <div className="p-3 space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-primary">Maya Chen</span>
                      <span className="text-[10px] font-mono text-muted tabular-nums">10:18</span>
                    </div>
                    <p className="text-xs text-secondary leading-relaxed">
                      Moved "Audit file permission matrix" to Review on the Kanban board.
                    </p>
                  </div>
                </div>
              </div>

              {/* Task Queue */}
              <div className="md:col-span-3 p-4 space-y-3 bg-[var(--bg-surface)]">
                <div className="kicker">Sprint Queue</div>
                <div className="space-y-2 text-xs">
                  <div className="p-2.5 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                    <div className="text-[10px] font-mono text-[var(--warning)] mb-1">
                      IN_PROGRESS
                    </div>
                    <div className="font-medium text-primary">Optimize WS heartbeat</div>
                  </div>
                  <div className="p-2.5 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                    <div className="text-[10px] font-mono text-[var(--success)] mb-1">DONE</div>
                    <div className="font-medium text-primary">Ship JWT token rotation</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Swiss Border-Matrix Capabilities */}
        <section className="max-w-6xl mx-auto px-6 py-12 border-t border-[var(--border-subtle)]">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
            <div>
              <div className="kicker mb-2">Architecture</div>
              <h2 className="font-display text-2xl sm:text-3xl font-normal tracking-tight text-primary">
                Six integrated modules, one permission model.
              </h2>
            </div>
            <p className="text-xs text-secondary max-w-sm leading-relaxed">
              Every module shares a unified workspace RBAC layer, global command search, and
              real-time activity ledger.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 border-t border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            {MODULES.map((m) => (
              <div
                key={m.index}
                className="p-6 border-r border-b border-[var(--border-subtle)] flex flex-col justify-between gap-5"
              >
                <div className="flex items-center justify-between text-[10px] font-mono text-muted">
                  <span className="text-[var(--accent)] font-semibold">{m.index}</span>
                  <span>{m.code}</span>
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-primary mb-1.5 tracking-tight">
                    {m.title}
                  </h3>
                  <p className="text-xs text-secondary leading-relaxed">{m.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-subtle)] py-5 px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-[11px] font-mono text-muted">
          <span>DEVSPACE // COLLABORATION WORKSPACE</span>
          <span>FASTAPI · POSTGRESQL · REACT · WEBSOCKETS</span>
        </div>
      </footer>
    </div>
  );
}
