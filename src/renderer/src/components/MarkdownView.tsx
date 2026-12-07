import React, { useMemo } from 'react';
import { Marked } from 'marked';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isProtocolJson(candidate: string): boolean {
  try {
    const parsed = JSON.parse(candidate.trim()) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const isVote =
      typeof parsed.verdict === 'string' &&
      ['approve', 'request_changes', 'abstain'].includes(parsed.verdict);
    const isControl =
      typeof parsed.action === 'string' &&
      ['CONTINUE', 'CALL_VOTE', 'ASK_USER', 'FINALIZE'].includes(parsed.action);
    return isVote || isControl;
  } catch {
    return false;
  }
}

export function stripProtocolBlocks(raw: string): string {
  // 1. Remove explicit parliament_control / parliament_vote fenced blocks
  let cleaned = raw
    .replace(/```(?:parliament_control|parliament_vote)[\s\S]*?```/gi, '')
    // 2. Remove ```json or plain ``` fenced blocks whose payload is a protocol vote/control JSON
    .replace(/```(?:json)?\s*\n([\s\S]*?)```/gi, (match, inner: string) =>
      isProtocolJson(inner) ? '' : match,
    )
    .trim();

  // 3. Remove bare/trailing single-object JSON if it is a protocol vote/control payload
  if (cleaned.endsWith('}')) {
    if (cleaned.startsWith('{') && isProtocolJson(cleaned)) {
      return '';
    }
    const lastOpen = cleaned.lastIndexOf('\n{');
    if (lastOpen >= 0) {
      const tail = cleaned.slice(lastOpen).trim();
      if (isProtocolJson(tail)) {
        cleaned = cleaned.slice(0, lastOpen).trim();
      }
    }
  }

  return cleaned;
}

const safeMarked = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }) {
      return escapeHtml(text);
    },
    link({ href, title, tokens }) {
      const safeHref = /^https?:\/\//i.test(href || '') ? href : '#';
      const label = this.parser.parseInline(tokens);
      const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
      return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noreferrer"${titleAttr} class="text-blue-600 underline underline-offset-2 hover:text-blue-700">${label}</a>`;
    },
  },
});

interface MarkdownViewProps {
  content: string;
  hideProtocolOnly?: boolean;
  className?: string;
}

export const MarkdownView: React.FC<MarkdownViewProps> = ({
  content,
  hideProtocolOnly = false,
  className = '',
}) => {
  const html = useMemo(() => {
    const cleaned = stripProtocolBlocks(content);
    if (!cleaned) {
      return hideProtocolOnly ? '' : (safeMarked.parse(content) as string);
    }
    return safeMarked.parse(cleaned) as string;
  }, [content, hideProtocolOnly]);

  if (!html) return null;

  return (
    <div
      className={`markdown-body ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
