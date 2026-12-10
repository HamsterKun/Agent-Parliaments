import React from 'react';

type FileFamily = 'word' | 'pdf' | 'sheet' | 'slides' | 'code' | 'text' | 'image' | 'video' | 'audio' | 'archive' | 'other';

const FAMILY_COLOR: Record<FileFamily, string> = {
  word: '#2563eb',
  pdf: '#e11d48',
  sheet: '#059669',
  slides: '#ea580c',
  code: '#0284c7',
  text: '#52525b',
  image: '#0891b2',
  video: '#7c3aed',
  audio: '#db2777',
  archive: '#ca8a04',
  other: '#71717a',
};

const FAMILY_EXTS: Array<[FileFamily, string[]]> = [
  ['word', ['DOC', 'DOCX', 'ODT', 'RTF', 'PAGES']],
  ['pdf', ['PDF']],
  ['sheet', ['XLS', 'XLSX', 'CSV', 'TSV', 'ODS', 'NUMBERS']],
  ['slides', ['PPT', 'PPTX', 'ODP', 'KEY']],
  ['code', ['JSON', 'JSONL', 'HTML', 'HTM', 'XML', 'YAML', 'YML', 'TOML', 'TS', 'TSX', 'JS', 'JSX', 'MJS', 'CJS', 'PY', 'GO', 'RS', 'JAVA', 'KT', 'C', 'CPP', 'H', 'CS', 'RB', 'PHP', 'SH', 'PS1', 'SQL', 'CSS', 'SCSS', 'VUE', 'SVELTE']],
  ['text', ['TXT', 'MD', 'MARKDOWN', 'LOG', 'INI', 'CFG']],
  ['image', ['PNG', 'JPG', 'JPEG', 'GIF', 'WEBP', 'BMP', 'SVG', 'HEIC', 'ICO', 'TIF', 'TIFF']],
  ['video', ['MP4', 'MOV', 'MKV', 'AVI', 'WEBM', 'M4V']],
  ['audio', ['MP3', 'WAV', 'FLAC', 'M4A', 'OGG', 'AAC']],
  ['archive', ['ZIP', 'RAR', '7Z', 'TAR', 'GZ', 'TGZ']],
];

export function fileFamily(ext: string, kind?: string): FileFamily {
  const upper = ext.toUpperCase();
  const match = FAMILY_EXTS.find(([, exts]) => exts.includes(upper));
  if (match) return match[0];
  if (kind === 'image') return 'image';
  if (kind === 'video') return 'video';
  return 'other';
}

/**
 * A document glyph for attachment cards: a sheet with a folded corner, tinted by file family, with the
 * extension printed on a solid label, in the spirit of Office / Finder file icons.
 */
export const FileTypeIcon: React.FC<{ ext: string; kind?: string; className?: string }> = ({ ext, kind, className }) => {
  const color = FAMILY_COLOR[fileFamily(ext, kind)];
  const label = (ext || 'FILE').toUpperCase().slice(0, 4);
  const fontSize = label.length >= 4 ? 5.6 : 6.4;
  return (
    <svg viewBox="0 0 28 34" className={className} aria-hidden="true">
      {/* sheet */}
      <path
        d="M6 1.5h11.2c.66 0 1.3.26 1.77.73l6.3 6.3c.47.47.73 1.1.73 1.77V29.5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-25a3 3 0 0 1 3-3Z"
        fill="#fff"
      />
      <path
        d="M6 1.5h11.2c.66 0 1.3.26 1.77.73l6.3 6.3c.47.47.73 1.1.73 1.77V29.5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-25a3 3 0 0 1 3-3Z"
        fill={color}
        fillOpacity={0.07}
        stroke={color}
        strokeOpacity={0.32}
      />
      {/* folded corner */}
      <path d="M18 1.9V7a2.5 2.5 0 0 0 2.5 2.5h5.1" fill={color} fillOpacity={0.16} stroke={color} strokeOpacity={0.32} strokeLinejoin="round" />
      {/* a few text lines */}
      <rect x="7" y="9" width="7.5" height="1.6" rx=".8" fill={color} fillOpacity={0.28} />
      <rect x="7" y="12.6" width="12.5" height="1.6" rx=".8" fill={color} fillOpacity={0.2} />
      {/* extension label */}
      <rect x="1" y="18.5" width="21.5" height="9.5" rx="2.6" fill={color} />
      <text
        x="11.75"
        y="25.35"
        textAnchor="middle"
        fontSize={fontSize}
        fontWeight={700}
        fill="#fff"
        style={{ fontFamily: 'var(--font-sans)', letterSpacing: '0.02em' }}
      >
        {label}
      </text>
    </svg>
  );
};
