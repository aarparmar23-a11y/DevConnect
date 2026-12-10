import React from 'react';
import { Link } from 'react-router-dom';

const MENTION_TOKEN_RE = /(@[a-zA-Z0-9_-]{2,64})/g;

interface MentionTextProps {
  text: string;
  className?: string;
}

/**
 * Renders plain text with standalone @username mentions turned into clickable profile links.
 * Avoids matching email addresses such as user@domain.com.
 */
export function MentionText({ text, className = '' }: MentionTextProps) {
  if (!text) return null;

  const parts: React.ReactNode[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(MENTION_TOKEN_RE)) {
    const idx = match.index ?? 0;
    const token = match[0];
    const prevChar = idx > 0 ? text[idx - 1] : '';

    // Skip email local-part@domain patterns
    if (prevChar && /[a-zA-Z0-9._+-]/.test(prevChar)) {
      continue;
    }

    if (idx > lastIndex) {
      parts.push(text.slice(lastIndex, idx));
    }

    const handle = token.slice(1);
    parts.push(
      <Link
        key={`${idx}-${handle}`}
        to={`/profile/${encodeURIComponent(handle)}`}
        onClick={(e) => e.stopPropagation()}
        className="font-medium underline decoration-current/40 hover:decoration-current underline-offset-2"
      >
        {token}
      </Link>
    );
    lastIndex = idx + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return <span className={className}>{parts}</span>;
}
