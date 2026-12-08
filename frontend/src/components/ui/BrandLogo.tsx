import React from 'react';

interface BrandLogoProps {
  size?: number;
  className?: string;
}

export function BrandLogo({ size = 24, className = '' }: BrandLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 100 100"
      width={size}
      height={size}
      fill="none"
      aria-hidden="true"
      className={`shrink-0 rounded-[3px] border border-[var(--border-subtle)] ${className}`}
    >
      <rect width="100" height="100" fill="#000000" />
      <path d="M32.8 19.5H42V23.6H36.9V40.2H42V44.3H32.8V19.5Z" fill="#FFFFFF" />
      <path d="M58.1 19.5H67.3V44.3H58.1V40.2H63.2V23.6H58.1V19.5Z" fill="#FFFFFF" />
      <path d="M42.85 44.8H48.3L33.7 76.5H28.2L42.85 44.8Z" fill="#FFFFFF" />
      <path d="M51.8 44.8H57.25L71.9 76.5H66.4L51.8 44.8Z" fill="#FFFFFF" />
    </svg>
  );
}
