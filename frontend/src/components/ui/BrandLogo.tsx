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
      className={`shrink-0 text-primary ${className}`}
    >
      <path d="M29 14H42V20H35V41H42V47H29V14Z" fill="currentColor" />
      <path d="M58 14H71V47H58V41H65V20H58V14Z" fill="currentColor" />
      <path d="M42.5 48H50L31.5 86H24L42.5 48Z" fill="currentColor" />
      <path d="M50 48H57.5L76 86H68.5L50 48Z" fill="currentColor" />
    </svg>
  );
}
