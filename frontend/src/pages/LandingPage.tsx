import React, { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Check,
  Folder,
  GitBranch,
  Hash,
  LayoutGrid,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Settings,
  Shield,
  Sparkles,
  Sun,
  Terminal,
  Users,
} from 'lucide-react';
import { useTheme } from '../contexts/ThemeContext';
import { BrandLogo } from '../components/ui/BrandLogo';

gsap.registerPlugin(ScrollTrigger);

const PRODUCT_FEATURES = [
  {
    icon: MessageSquare,
    title: 'Real-time Channels & DMs',
    desc: 'Project-scoped channels, threaded replies, reactions, and live presence synced over persistent WebSockets.',
  },
  {
    icon: LayoutGrid,
    title: 'Calendar & Notice Board',
    desc: 'Interactive schedule synced with pinned notices, Kanban columns, and structured engineering tables.',
  },
  {
    icon: Folder,
    title: 'Shared Drive & ACL',
    desc: 'Nested folders with inline previews for source code, Markdown, images, and PDFs across teammates.',
  },
  {
    icon: GitBranch,
    title: 'GitHub Repository Sync',
    desc: 'Link repositories directly to projects to inspect branches, commits, pull requests, and open issues.',
  },
  {
    icon: Shield,
    title: 'Granular Project RBAC',
    desc: 'Argon2 hashing, rotating JWT refresh tokens, and 21-permission custom project roles.',
  },
  {
    icon: Sparkles,
    title: 'Local AI Assistant',
    desc: 'Optional server-side Ollama integration for document summaries, semantic search, and project briefs.',
  },
];

export function LandingPage() {
  const { resolvedTheme, toggleQuick } = useTheme();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ctx = gsap.context(() => {
      // Hero entrance choreography
      const tl = gsap.timeline({ defaults: { ease: 'power3.out', clearProps: 'transform' } });
      tl.from('.hero-badge', { y: 16, opacity: 0, duration: 0.55 })
        .from('.hero-title', { y: 24, opacity: 0, duration: 0.65 }, '-=0.35')
        .from('.hero-sub', { y: 18, opacity: 0, duration: 0.55 }, '-=0.4')
        .from('.hero-cta', { y: 16, opacity: 0, duration: 0.55 }, '-=0.35')
        .from('.hero-horizon', { opacity: 0, scale: 0.94, y: 16, duration: 1.0 }, '-=0.4')
        .from('.hero-preview', { y: 32, opacity: 0, duration: 0.8 }, '-=0.75');

      // Continuous natural breathing + subtle orbital drift on the horizon arc
      gsap.fromTo(
        '.horizon-img',
        { scale: 1, y: 4, opacity: 0.88 },
        {
          scale: 1.06,
          y: -8,
          opacity: 1,
          duration: 5.5,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        }
      );

      // Continuous luminous white glow sweeping from start (left) to end (right) along the curved horizon rim
      gsap.fromTo(
        '.horizon-sweep',
        { xPercent: -52, y: 34, scaleX: 0.85, opacity: 0 },
        {
          keyframes: [
            { xPercent: -32, y: 14, scaleX: 1.05, opacity: 0.85, duration: 1.0, ease: 'sine.in' },
            { xPercent: 0, y: -6, scaleX: 1.28, opacity: 1, duration: 1.3, ease: 'sine.inOut' },
            { xPercent: 32, y: 14, scaleX: 1.05, opacity: 0.85, duration: 1.0, ease: 'sine.out' },
            { xPercent: 52, y: 34, scaleX: 0.85, opacity: 0, duration: 0.8, ease: 'sine.in' },
          ],
          repeat: -1,
          repeatDelay: 0.35,
        }
      );

      // Subtle atmospheric spotlight drift behind the hero grid
      gsap.fromTo(
        '.hero-grid-glow',
        { xPercent: -8, scale: 0.96, opacity: 0.65 },
        {
          xPercent: 8,
          scale: 1.06,
          opacity: 1,
          duration: 8.5,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        }
      );

      // Subtle living pulse on beta dot
      gsap.to('.beta-dot', {
        opacity: 0.4,
        scale: 1.25,
        duration: 1.5,
        repeat: -1,
        yoyo: true,
        ease: 'sine.inOut',
      });

      // Scroll-triggered bento feature cards
      gsap.from('.product-card', {
        y: 22,
        opacity: 0,
        duration: 0.55,
        stagger: 0.08,
        ease: 'power2.out',
        clearProps: 'transform',
        scrollTrigger: {
          trigger: '#product',
          start: 'top 84%',
          once: true,
        },
      });

      // Scroll-triggered docs & community cards
      gsap.from('.docs-card', {
        y: 20,
        opacity: 0,
        duration: 0.55,
        stagger: 0.1,
        ease: 'power2.out',
        clearProps: 'transform',
        scrollTrigger: {
          trigger: '#docs',
          start: 'top 85%',
          once: true,
        },
      });

      // Scroll-triggered pricing cards
      gsap.from('.pricing-card', {
        y: 20,
        opacity: 0,
        duration: 0.55,
        stagger: 0.1,
        ease: 'power2.out',
        clearProps: 'transform',
        scrollTrigger: {
          trigger: '#pricing',
          start: 'top 85%',
          once: true,
        },
      });
    }, rootRef);

    return () => ctx.revert();
  }, []);

  return (
    <div ref={rootRef} className="min-h-[100dvh] surface-canvas text-primary flex flex-col overflow-x-hidden">
      {/* Top Navbar */}
      <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/80 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-10">
            <Link to="/" aria-label="OUTPOST Home" className="flex items-center gap-2.5 group">
              <BrandLogo size={24} className="transition-transform group-hover:scale-105" />
            </Link>

            <nav aria-label="Primary" className="hidden md:flex items-center gap-7 text-[13px] text-secondary">
              <a href="#product" className="hover:text-primary transition-colors">
                Product
              </a>
              <a href="#docs" className="hover:text-primary transition-colors">
                Docs
              </a>
              <a href="#community" className="hover:text-primary transition-colors">
                Community
              </a>
              <a href="#pricing" className="hover:text-primary transition-colors">
                Pricing
              </a>
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={toggleQuick}
              aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} mode`}
              className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-secondary hover:text-primary hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
            >
              {resolvedTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <Link
              to="/app"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-[13px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-primary border border-[var(--border-strong)] transition-colors"
            >
              Go to Workspace
              <ArrowRight className="w-3.5 h-3.5 text-secondary" />
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Section with Grid + Planetary Horizon Arc */}
        <section className="relative pt-20 sm:pt-24 pb-16 overflow-hidden hero-grid-bg">
          {/* Drifting top atmospheric spotlight over grid */}
          <div
            aria-hidden="true"
            className="hero-grid-glow pointer-events-none absolute inset-0"
            style={{
              background:
                resolvedTheme === 'dark'
                  ? 'radial-gradient(ellipse 70% 52% at 50% 6%, rgba(180,205,245,0.065), transparent 72%)'
                  : 'radial-gradient(ellipse 70% 52% at 50% 6%, rgba(0,0,0,0.035), transparent 72%)',
            }}
          />

          <div className="relative z-10 max-w-4xl mx-auto px-6 text-center space-y-6">
            {/* Public Beta Pill */}
            <div className="hero-badge inline-flex items-center gap-2 px-3.5 py-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)]/90 backdrop-blur-sm text-xs text-secondary shadow-sm">
              <span
                className="beta-dot w-1.5 h-1.5 rounded-full bg-[var(--success)]"
                style={{ boxShadow: '0 0 8px rgba(34, 197, 94, 0.8)' }}
              />
              <span>Now in Public Beta</span>
            </div>

            {/* Hero Headline */}
            <h1 className="hero-title text-4xl sm:text-6xl md:text-[64px] font-semibold tracking-[-0.035em] leading-[1.08] text-primary">
              Build. Collaborate.{' '}
              <span className="italic font-normal text-[#8e98a8]">Ship.</span>
            </h1>

            {/* Subtitle */}
            <p className="hero-sub text-base sm:text-lg text-secondary max-w-xl mx-auto leading-relaxed font-normal">
              A minimal workspace for modern developers —<br className="hidden sm:block" /> code,
              collaborate and deploy with ease.
            </p>

            {/* Primary & Secondary CTAs */}
            <div className="hero-cta flex flex-wrap items-center justify-center gap-3 pt-2">
              <Link
                to="/app"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-[13px] font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] shadow-sm transition-all"
              >
                Get Started
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
              <Link
                to="/app"
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-[13px] font-medium bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-primary border border-[var(--border-strong)] transition-all"
              >
                Explore Workspace
              </Link>
            </div>
          </div>

          {/* Glowing Planetary Horizon Backdrop + Dashboard Preview Window */}
          <div className="relative mt-8 sm:mt-10 pt-48 sm:pt-64 max-w-6xl mx-auto px-4 sm:px-6">
            {/* Horizon image glow + sweeping white shimmer positioned clearly above the dashboard block */}
            <div
              aria-hidden="true"
              className="hero-horizon pointer-events-none absolute -top-10 sm:-top-14 left-1/2 -translate-x-1/2 w-[135%] max-w-[1440px] h-[300px] sm:h-[400px] select-none overflow-hidden"
            >
              {resolvedTheme === 'dark' ? (
                <>
                  <img
                    src="/horizon-glow.jpg"
                    alt=""
                    className="horizon-img w-full h-full object-cover object-center brightness-125 mix-blend-screen will-change-transform"
                    style={{
                      maskImage:
                        'radial-gradient(ellipse 88% 82% at 50% 52%, black 45%, transparent 95%)',
                      WebkitMaskImage:
                        'radial-gradient(ellipse 88% 82% at 50% 52%, black 45%, transparent 95%)',
                    }}
                  />
                  {/* Sweeping crisp white glow traveling left-to-right across the arc */}
                  <div
                    className="horizon-sweep absolute inset-0 mix-blend-screen pointer-events-none will-change-transform"
                    style={{
                      background:
                        'radial-gradient(ellipse 26% 12% at 50% 53%, rgba(255, 255, 255, 0.85), rgba(235, 245, 255, 0.36) 44%, transparent 72%)',
                      filter: 'blur(14px)',
                    }}
                  />
                </>
              ) : (
                <div
                  className="horizon-sweep w-full h-full will-change-transform"
                  style={{
                    background:
                      'radial-gradient(ellipse 55% 40% at 50% 68%, rgba(0, 0, 0, 0.09), transparent 72%)',
                  }}
                />
              )}
            </div>

            {/* Embedded Workspace Preview Frame */}
            <div className="hero-preview relative z-10 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 backdrop-blur-md shadow-[0_24px_90px_rgba(0,0,0,0.65)] overflow-hidden">
              <div className="grid grid-cols-1 md:grid-cols-12 min-h-[380px]">
                {/* Preview Sidebar */}
                <div className="hidden md:flex md:col-span-3 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-canvas)]/90 p-3.5 justify-between">
                  <div className="space-y-5">
                    <div className="px-1.5 pt-0.5">
                      <BrandLogo size={20} />
                    </div>

                    <div className="space-y-1 text-xs">
                      <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-primary font-medium">
                        <LayoutGrid className="w-3.5 h-3.5 text-secondary" />
                        <span>Overview</span>
                      </div>
                      <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-secondary">
                        <Bell className="w-3.5 h-3.5" />
                        <span>Notifications</span>
                      </div>
                      <div className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-secondary">
                        <Settings className="w-3.5 h-3.5" />
                        <span>Settings &amp; Team</span>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
                      <div className="flex items-center justify-between px-2 text-[11px] text-muted">
                        <span>Projects</span>
                        <Plus className="w-3 h-3" />
                      </div>
                      <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-secondary">
                        <span className="flex items-center gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-zinc-400" />
                          DevSpace Test
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-muted">
                          DST
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Preview Main Area */}
                <div className="md:col-span-9 flex flex-col bg-[var(--bg-canvas)]/70">
                  {/* Preview Top Bar */}
                  <div className="h-12 px-5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs text-primary font-medium">
                      <span className="w-5 h-5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[10px] text-secondary">
                        ⌘
                      </span>
                      <span>Ansh&apos;s Workspace</span>
                      <span className="text-muted text-[10px]">▾</span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] text-muted w-44">
                        <Search className="w-3 h-3" />
                        <span>Search...</span>
                      </div>
                      <div className="w-6 h-6 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[10px] font-medium text-primary">
                        A
                      </div>
                    </div>
                  </div>

                  {/* Preview Body */}
                  <div className="p-6 sm:p-8 space-y-6">
                    <div>
                      <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-primary">
                        Welcome back, Ansh
                      </h2>
                      <p className="text-xs text-secondary mt-1">
                        Let&apos;s build something great today.
                      </p>
                    </div>

                    {/* Preview Stat Cards */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                      <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary shrink-0">
                          <Folder className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-[11px] text-muted">Active Projects</div>
                          <div className="text-lg font-semibold text-primary tabular-nums">01</div>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary shrink-0">
                          <Users className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-[11px] text-muted">Members</div>
                          <div className="text-lg font-semibold text-primary tabular-nums">09</div>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full bg-[var(--success)]"
                            style={{ boxShadow: '0 0 8px rgba(34, 197, 94, 0.7)' }}
                          />
                        </div>
                        <div>
                          <div className="text-[11px] text-muted">Online Now</div>
                          <div className="text-lg font-semibold text-primary tabular-nums">01</div>
                        </div>
                      </div>
                    </div>

                    {/* Preview Project Row */}
                    <div className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="w-10 h-10 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-secondary shrink-0">
                          <Folder className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-primary truncate">DevSpace Test</div>
                          <div className="flex items-center gap-3 text-[11px] text-muted mt-0.5">
                            <span className="inline-flex items-center gap-1">
                              <Hash className="w-3 h-3" /> 2
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <GitBranch className="w-3 h-3" /> 8
                            </span>
                          </div>
                        </div>
                      </div>
                      <span className="text-xs text-secondary inline-flex items-center gap-1">
                        Open <ArrowRight className="w-3 h-3" />
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Product Section */}
        <section id="product" className="max-w-6xl mx-auto px-6 py-20 border-t border-[var(--border-subtle)]">
          <div className="max-w-2xl mb-12 space-y-3">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-secondary">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-muted)]" />
              <span>Product Architecture</span>
            </div>
            <h2 className="text-2xl sm:text-4xl font-semibold tracking-tight text-primary">
              Everything your engineering team needs in one surface.
            </h2>
            <p className="text-sm text-secondary leading-relaxed">
              Every module shares a unified project RBAC layer, global ⌘K command search, and live
              WebSocket activity ledger.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {PRODUCT_FEATURES.map((feat) => {
              const Icon = feat.icon;
              return (
                <div
                  key={feat.title}
                  className="product-card p-6 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] transition-colors space-y-4"
                >
                  <div className="w-9 h-9 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-primary">
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="space-y-1.5">
                    <h3 className="text-sm font-semibold text-primary tracking-tight">
                      {feat.title}
                    </h3>
                    <p className="text-xs text-secondary leading-relaxed">{feat.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Docs & Community Split */}
        <section id="docs" className="max-w-6xl mx-auto px-6 py-16 border-t border-[var(--border-subtle)]">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="docs-card p-7 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4">
              <div className="flex items-center gap-2 text-xs text-secondary">
                <BookOpen className="w-4 h-4 text-primary" />
                <span>Documentation</span>
              </div>
              <h3 className="text-xl font-semibold tracking-tight text-primary">
                FastAPI, PostgreSQL &amp; React — built for speed.
              </h3>
              <p className="text-xs text-secondary leading-relaxed">
                Deploy with Docker Compose or Render/Vercel in minutes. Supports rotating JWT auth,
                WebSocket rooms, GitHub OAuth inspection, and self-hosted Ollama models.
              </p>
              <div className="p-3.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] font-mono text-[11px] text-secondary space-y-1">
                <div className="text-muted"># Start backend &amp; frontend locally</div>
                <div className="text-primary">$ docker compose up --build</div>
              </div>
            </div>

            <div
              id="community"
              className="docs-card p-7 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-4 flex flex-col justify-between"
            >
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-xs text-secondary">
                  <Terminal className="w-4 h-4 text-primary" />
                  <span>Developer Community</span>
                </div>
                <h3 className="text-xl font-semibold tracking-tight text-primary">
                  Open collaboration for distributed teams.
                </h3>
                <p className="text-xs text-secondary leading-relaxed">
                  Invite teammates with instant workspace or project links, customize 21-permission
                  roles, and collaborate in real time with zero clutter.
                </p>
              </div>
              <div className="pt-2">
                <Link
                  to="/app"
                  className="inline-flex items-center gap-2 text-xs font-medium text-primary hover:underline"
                >
                  Create your workspace <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="max-w-6xl mx-auto px-6 py-16 border-t border-[var(--border-subtle)]">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
            <div>
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-primary">
                Simple, transparent access.
              </h2>
              <p className="text-xs text-secondary mt-1.5">
                Start free in public beta or self-host on your own infrastructure.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="pricing-card p-6 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-primary">Public Beta Cloud</span>
                <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-secondary">
                  FREE
                </span>
              </div>
              <div className="text-3xl font-semibold text-primary">
                $0 <span className="text-xs font-normal text-muted">/ month</span>
              </div>
              <ul className="space-y-2 text-xs text-secondary">
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[var(--success)]" /> Unlimited workspaces &amp; projects
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[var(--success)]" /> Real-time WebSocket channels &amp; DMs
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[var(--success)]" /> GitHub repository sync &amp; Notice Board
                </li>
              </ul>
              <Link
                to="/app"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] transition-colors"
              >
                Get Started <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="pricing-card p-6 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-5">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-primary">Self-Hosted Enterprise</span>
                <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-secondary">
                  DOCKER
                </span>
              </div>
              <div className="text-3xl font-semibold text-primary">
                Open Source <span className="text-xs font-normal text-muted">/ MIT</span>
              </div>
              <ul className="space-y-2 text-xs text-secondary">
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[var(--success)]" /> Full data sovereignty on PostgreSQL
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[var(--success)]" /> Local Ollama LLM document summaries
                </li>
                <li className="flex items-center gap-2">
                  <Check className="w-3.5 h-3.5 text-[var(--success)]" /> Custom 21-permission RBAC governance
                </li>
              </ul>
              <Link
                to="/app"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] text-primary border border-[var(--border-strong)] transition-colors"
              >
                Explore Workspace
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-subtle)] py-8 px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-muted">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={18} />
            <span className="text-secondary font-medium">OUTPOST</span>
            <span>· Build. Collaborate. Ship.</span>
          </div>
          <div className="flex items-center gap-5">
            <a href="#product" className="hover:text-primary transition-colors">
              Product
            </a>
            <a href="#docs" className="hover:text-primary transition-colors">
              Docs
            </a>
            <Link to="/app" className="hover:text-primary transition-colors">
              Workspace
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
