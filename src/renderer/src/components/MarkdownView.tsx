import React, { useMemo } from 'react';
import { Marked } from 'marked';
import { leadingMention, nextMention } from '@shared/mentions';
import { stripProtocolBlocks } from '@shared/protocol-text';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Who can be called in the text being parsed. Parsing is synchronous, so this only holds for one call. */
let callable: string[] = [];

const safeMarked = new Marked({
  gfm: true,
  breaks: true,
  extensions: [{
    name: 'mention',
    level: 'inline',
    start: src => {
      const index = callable.length ? nextMention(src) : -1;
      return index < 0 ? undefined : index;
    },
    tokenizer: src => {
      const raw = callable.length ? leadingMention(src, callable) : undefined;
      return raw ? { type: 'mention', raw } : undefined;
    },
    renderer: token => `<span class="mention">${escapeHtml(token.raw)}</span>`,
  }],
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
  /** Group chat: the members' names, one per line, so "@Name" stands out */
  mentionNames?: string;
}

export const MarkdownView: React.FC<MarkdownViewProps> = ({
  content,
  hideProtocolOnly = false,
  className = '',
  mentionNames,
}) => {
  const html = useMemo(() => {
    const cleaned = stripProtocolBlocks(content);
    if (!cleaned && hideProtocolOnly) return '';
    callable = mentionNames ? mentionNames.split('\n') : [];
    try {
      return safeMarked.parse(cleaned || content) as string;
    } finally {
      callable = [];
    }
  }, [content, hideProtocolOnly, mentionNames]);

  if (!html) return null;

  return (
    <div
      className={`markdown-body ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
