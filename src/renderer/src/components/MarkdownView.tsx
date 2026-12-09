import React, { useMemo } from 'react';
import { Marked } from 'marked';
import { stripProtocolBlocks } from '@shared/protocol-text';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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
