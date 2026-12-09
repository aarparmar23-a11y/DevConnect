import React, { useEffect, useRef } from 'react';

/**
 * Lightweight, GPU-composited atmospheric backdrop for OUTPOST authentication.
 * Combines subtle gradient washes, masked architectural gridlines, sparse geometric
 * hairlines, micro film grain, and on-demand cursor parallax (desktop fine pointers only).
 */
export function AuthBackground() {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const pointerMq = window.matchMedia('(hover: hover) and (pointer: fine)');
    const desktopMq = window.matchMedia('(min-width: 768px)');

    if (motionMq.matches || !pointerMq.matches || !desktopMq.matches) {
      return;
    }

    let targetX = 0;
    let targetY = 0;
    let currentX = 0;
    let currentY = 0;
    let rafId: number | null = null;

    const step = () => {
      currentX += (targetX - currentX) * 0.08;
      currentY += (targetY - currentY) * 0.08;

      el.style.setProperty('--px', currentX.toFixed(4));
      el.style.setProperty('--py', currentY.toFixed(4));

      if (Math.abs(targetX - currentX) > 0.001 || Math.abs(targetY - currentY) > 0.001) {
        rafId = window.requestAnimationFrame(step);
      } else {
        rafId = null;
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (motionMq.matches || !desktopMq.matches) return;
      targetX = (e.clientX / window.innerWidth - 0.5) * 2;
      targetY = (e.clientY / window.innerHeight - 0.5) * 2;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    const onPointerLeave = () => {
      targetX = 0;
      targetY = 0;
      if (rafId === null) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('mouseleave', onPointerLeave, { passive: true });

    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('mouseleave', onPointerLeave);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 overflow-hidden select-none"
      style={{ '--px': 0, '--py': 0 } as React.CSSProperties}
    >
      {/* Static ultra-subtle top illumination for mobile + base depth */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 80% 50% at 50% -10%, rgba(79, 140, 255, 0.08), transparent 65%)',
        }}
      />

      {/* Slowly drifting gradient lighting (tablet & desktop) */}
      <div
        className="hidden md:block absolute inset-0"
        style={{
          transform:
            'translate3d(calc(var(--px, 0) * -12px), calc(var(--py, 0) * -12px), 0)',
          willChange: 'transform',
        }}
      >
        <div
          className="auth-ambient-a absolute -top-[18%] -left-[10%] w-[62vw] h-[62vw] max-w-[840px] max-h-[840px] rounded-full"
          style={{
            background:
              'radial-gradient(circle at 42% 42%, rgba(79, 140, 255, 0.095) 0%, rgba(56, 107, 214, 0.035) 42%, transparent 72%)',
          }}
        />
        <div
          className="auth-ambient-b absolute -bottom-[22%] -right-[10%] w-[58vw] h-[58vw] max-w-[780px] max-h-[780px] rounded-full"
          style={{
            background:
              'radial-gradient(circle at 58% 58%, rgba(148, 163, 184, 0.055) 0%, rgba(79, 140, 255, 0.025) 44%, transparent 72%)',
          }}
        />
      </div>

      {/* Architectural grid with smooth radial vignette */}
      <div
        className="auth-grid hidden md:block absolute -inset-6"
        style={{
          transform:
            'translate3d(calc(var(--px, 0) * -6px), calc(var(--py, 0) * -6px), 0)',
        }}
      />

      {/* Precision geometric hairlines & subtle peripheral network lines (desktop) */}
      <div
        className="hidden lg:block absolute inset-0"
        style={{
          transform:
            'translate3d(calc(var(--px, 0) * 14px), calc(var(--py, 0) * 14px), 0)',
          willChange: 'transform',
        }}
      >
        <svg
          className="w-full h-full opacity-75"
          viewBox="0 0 1440 900"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
        >
          {/* Large subtle orbital hairline */}
          <g className="auth-geo-orbit" style={{ transformOrigin: '360px 450px' }}>
            <circle
              cx="360"
              cy="450"
              r="340"
              stroke="rgba(255,255,255,0.03)"
              strokeWidth="1"
              strokeDasharray="4 10"
            />
            <circle
              cx="360"
              cy="450"
              r="490"
              stroke="rgba(79,140,255,0.045)"
              strokeWidth="1"
            />
          </g>

          {/* Subtle peripheral network lines */}
          <g stroke="rgba(255,255,255,0.038)" strokeWidth="1">
            <line x1="80" y1="140" x2="260" y2="210" />
            <line x1="260" y1="210" x2="180" y2="390" />
            <line x1="1160" y1="120" x2="1340" y2="230" />
            <line x1="1340" y1="230" x2="1270" y2="410" />
            <line x1="110" y1="760" x2="310" y2="690" />
          </g>

          {/* Subtle intersection coordinate dots */}
          <g fill="rgba(148,163,184,0.22)">
            <circle cx="80" cy="140" r="2" />
            <circle cx="260" cy="210" r="2.2" fill="rgba(79,140,255,0.34)" />
            <circle cx="180" cy="390" r="1.8" />
            <circle cx="1160" cy="120" r="1.8" />
            <circle cx="1340" cy="230" r="2" fill="rgba(79,140,255,0.28)" />
            <circle cx="1270" cy="410" r="1.8" />
            <circle cx="110" cy="760" r="1.8" />
            <circle cx="310" cy="690" r="2" />
          </g>
        </svg>
      </div>

      {/* Tactile film grain */}
      <div className="auth-noise absolute inset-0 opacity-[0.035] mix-blend-overlay" />
    </div>
  );
}
