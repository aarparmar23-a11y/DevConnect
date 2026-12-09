import React from 'react';
import { FolderGit2, GitBranch, Hash, LayoutGrid } from 'lucide-react';
import { BrandLogo } from '../ui/BrandLogo';

/**
 * Architectural collaboration topology visual for the desktop auth showcase.
 * Represents people, workspaces, and live engineering signals converging in OUTPOST.
 */
export function CollaborationNetwork() {
  return (
    <div
      aria-hidden="true"
      className="relative w-full max-w-[520px] rounded-2xl border border-white/[0.08] bg-[#0a0b0f]/90 p-5 shadow-[0_24px_64px_rgba(0,0,0,0.45)] overflow-hidden"
    >
      {/* Subtle top hairline shimmer */}
      <div
        className="absolute inset-x-0 top-0 h-px"
        style={{
          background:
            'linear-gradient(90deg, transparent 5%, rgba(79, 140, 255, 0.36) 50%, transparent 95%)',
        }}
      />

      {/* Subtle internal radial surface wash */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 50% 52%, rgba(79, 140, 255, 0.085), transparent 64%)',
        }}
      />

      {/* Top topology bar */}
      <div className="relative z-10 flex items-center justify-between text-[11px] font-mono text-[#7c8190] mb-3">
        <div className="flex items-center gap-2">
          <span className="auth-node-pulse w-1.5 h-1.5 rounded-full bg-[#4f8cff]" />
          <span className="text-[#c5c9d4]">workspace.sync</span>
        </div>
        <span className="text-[#646875]">3 collaborators active</span>
      </div>

      {/* Interconnected nodes canvas */}
      <div className="relative h-[228px] w-full">
        {/* SVG connection geometry + animated signal pulses */}
        <svg
          className="absolute inset-0 w-full h-full"
          viewBox="0 0 480 228"
          fill="none"
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <linearGradient id="auth-link-blue" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="rgba(79, 140, 255, 0.0)" />
              <stop offset="50%" stopColor="rgba(79, 140, 255, 0.85)" />
              <stop offset="100%" stopColor="rgba(79, 140, 255, 0.0)" />
            </linearGradient>
          </defs>

          {/* Subtle concentric rings behind central OUTPOST core */}
          <circle
            cx="240"
            cy="114"
            r="46"
            stroke="rgba(255,255,255,0.06)"
            strokeWidth="1"
          />
          <circle
            cx="240"
            cy="114"
            r="78"
            stroke="rgba(79,140,255,0.09)"
            strokeWidth="1"
            strokeDasharray="3 6"
          />

          {/* Base hairline links */}
          <g stroke="rgba(255,255,255,0.09)" strokeWidth="1">
            {/* Top-left (Channels) -> Center */}
            <path d="M 88 46 C 148 46, 174 96, 240 114" />
            {/* Bottom-left (Drive) -> Center */}
            <path d="M 88 182 C 148 182, 174 132, 240 114" />
            {/* Top-right (Notice Board) -> Center */}
            <path d="M 392 46 C 332 46, 306 96, 240 114" />
            {/* Bottom-right (Repo Sync) -> Center */}
            <path d="M 392 182 C 332 182, 306 132, 240 114" />
            {/* Collaborator arcs */}
            <path d="M 240 24 L 240 114" strokeDasharray="3 4" stroke="rgba(255,255,255,0.08)" />
            <path d="M 240 204 L 240 114" strokeDasharray="3 4" stroke="rgba(255,255,255,0.08)" />
          </g>

          {/* Animated electric-blue data pulses */}
          <path
            d="M 88 46 C 148 46, 174 96, 240 114"
            stroke="url(#auth-link-blue)"
            strokeWidth="1.5"
            strokeLinecap="round"
            className="auth-signal-path"
          />
          <path
            d="M 392 182 C 332 182, 306 132, 240 114"
            stroke="url(#auth-link-blue)"
            strokeWidth="1.5"
            strokeLinecap="round"
            className="auth-signal-path-delay"
          />
          <path
            d="M 392 46 C 332 46, 306 96, 240 114"
            stroke="url(#auth-link-blue)"
            strokeWidth="1.5"
            strokeLinecap="round"
            className="auth-signal-path-delay-2"
          />
        </svg>

        {/* Central OUTPOST Hub Node */}
        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center">
          <div className="w-12 h-12 rounded-xl bg-[#12151f] border border-[#4f8cff]/35 shadow-[0_0_28px_rgba(79,140,255,0.16)] flex items-center justify-center">
            <BrandLogo size={22} className="text-white" />
          </div>
        </div>

        {/* Top Collaborator Node */}
        <div className="absolute left-1/2 top-1.5 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#12141b] border border-white/[0.08] text-[10px] text-[#c5c9d4] shadow-sm">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          <span className="font-mono">AR · Maya</span>
        </div>

        {/* Bottom Collaborator Node */}
        <div className="absolute left-1/2 bottom-1.5 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#12141b] border border-white/[0.08] text-[10px] text-[#989ca8] shadow-sm">
          <span className="w-1.5 h-1.5 rounded-full bg-[#4f8cff]" />
          <span className="font-mono">Liam · Core</span>
        </div>

        {/* Top-Left Module Node: Channels */}
        <div className="absolute left-2 top-6 flex items-center gap-2 px-3 py-2 rounded-xl bg-[#101218] border border-white/[0.08] shadow-md">
          <div className="w-6 h-6 rounded-md bg-[#4f8cff]/12 border border-[#4f8cff]/25 flex items-center justify-center text-[#6ea1ff]">
            <Hash className="w-3.5 h-3.5" />
          </div>
          <div>
            <div className="text-[11px] font-medium text-[#e5e7ee] leading-none">Channels</div>
            <div className="text-[10px] font-mono text-[#6e7382] mt-1 leading-none">Live threads</div>
          </div>
        </div>

        {/* Bottom-Left Module Node: Drive & ACL */}
        <div className="absolute left-2 bottom-6 flex items-center gap-2 px-3 py-2 rounded-xl bg-[#101218] border border-white/[0.08] shadow-md">
          <div className="w-6 h-6 rounded-md bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-[#b7bcc9]">
            <FolderGit2 className="w-3.5 h-3.5" />
          </div>
          <div>
            <div className="text-[11px] font-medium text-[#e5e7ee] leading-none">Drive</div>
            <div className="text-[10px] font-mono text-[#6e7382] mt-1 leading-none">Shared ACL</div>
          </div>
        </div>

        {/* Top-Right Module Node: Notice Board */}
        <div className="absolute right-2 top-6 flex items-center gap-2 px-3 py-2 rounded-xl bg-[#101218] border border-white/[0.08] shadow-md">
          <div className="w-6 h-6 rounded-md bg-white/[0.05] border border-white/[0.09] flex items-center justify-center text-[#b7bcc9]">
            <LayoutGrid className="w-3.5 h-3.5" />
          </div>
          <div>
            <div className="text-[11px] font-medium text-[#e5e7ee] leading-none">Notice Board</div>
            <div className="text-[10px] font-mono text-[#6e7382] mt-1 leading-none">Sprints &amp; notes</div>
          </div>
        </div>

        {/* Bottom-Right Module Node: Repository */}
        <div className="absolute right-2 bottom-6 flex items-center gap-2 px-3 py-2 rounded-xl bg-[#101218] border border-white/[0.08] shadow-md">
          <div className="w-6 h-6 rounded-md bg-[#4f8cff]/12 border border-[#4f8cff]/25 flex items-center justify-center text-[#6ea1ff]">
            <GitBranch className="w-3.5 h-3.5" />
          </div>
          <div>
            <div className="text-[11px] font-medium text-[#e5e7ee] leading-none">GitHub Sync</div>
            <div className="text-[10px] font-mono text-[#6e7382] mt-1 leading-none">PRs &amp; commits</div>
          </div>
        </div>
      </div>
    </div>
  );
}
