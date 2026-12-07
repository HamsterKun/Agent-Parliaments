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
      return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noreferrer"${titleAttr} class="text-[#E2B96F] underline underline-offset-2 hover:text-[#F0CF90]">${label}</a>`;
    },
  },
});

interface MarkdownViewProps {
  content: string;
  className?: string;
}

export const MarkdownView: React.FC<MarkdownViewProps> = ({ content, className = '' }) => {
  const html = useMemo(() => {
    const cleaned = content
      .replace(/```parliament_control[\s\S]*?```/g, '')
      .replace(/```parliament_vote[\s\S]*?```/g, '')
      .trim();
    return safeMarked.parse(cleaned || content) as string;
  }, [content]);

  return (
    <div
      className={`markdown-body ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
