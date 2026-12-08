import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { AttachmentKind, AttachmentStageInput, ChatAttachment } from '../../shared/types';

const MAX_IMAGE_PREVIEW_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_READ_BYTES = 8 * 1024 * 1024;
const MAX_EXTRACTED_CHARS = 32_000;

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.avif']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v', '.wmv']);

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.m4v': 'video/x-m4v',
  '.wmv': 'video/x-ms-wmv',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.json': 'application/json',
  '.jsonl': 'application/x-ndjson',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.xml': 'application/xml',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
  '.toml': 'application/toml',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.cjs': 'text/javascript',
  '.ts': 'text/typescript',
  '.tsx': 'text/tsx',
  '.jsx': 'text/jsx',
  '.py': 'text/x-python',
  '.css': 'text/css',
  '.sql': 'application/sql',
  '.log': 'text/plain',
};

export const ATTACHMENT_DIALOG_FILTERS = [
  {
    name: '全部支持的文件 (图片 / 视频 / 文档)',
    extensions: [
      'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg',
      'mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v',
      'docx', 'pptx', 'xlsx', 'pdf', 'md', 'markdown', 'html', 'htm', 'json', 'jsonl',
      'txt', 'csv', 'tsv', 'xml', 'yaml', 'yml', 'toml', 'log',
      'ts', 'tsx', 'js', 'jsx', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'css', 'sql',
    ],
  },
  { name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'] },
  { name: '视频', extensions: ['mp4', 'mov', 'webm', 'mkv', 'avi', 'm4v'] },
  {
    name: '文档与代码',
    extensions: [
      'docx', 'pptx', 'xlsx', 'pdf', 'md', 'markdown', 'html', 'htm', 'json', 'jsonl',
      'txt', 'csv', 'tsv', 'xml', 'yaml', 'yml', 'toml', 'log',
    ],
  },
  { name: '所有文件', extensions: ['*'] },
];

export function detectAttachmentMeta(
  fileName: string,
  hintMime?: string,
): { kind: AttachmentKind; mimeType: string } {
  const ext = path.extname(fileName).toLowerCase();
  const normalizedHint = hintMime?.trim().toLowerCase() ?? '';
  const mimeType = MIME_BY_EXT[ext] || normalizedHint || 'application/octet-stream';

  if (IMAGE_EXTS.has(ext) || mimeType.startsWith('image/')) {
    return { kind: 'image', mimeType: mimeType.startsWith('image/') ? mimeType : 'image/png' };
  }
  if (VIDEO_EXTS.has(ext) || mimeType.startsWith('video/')) {
    return { kind: 'video', mimeType: mimeType.startsWith('video/') ? mimeType : 'video/mp4' };
  }
  return { kind: 'document', mimeType };
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Lightweight zero-dependency ZIP central-directory reader for OOXML (.docx/.pptx/.xlsx).
 */
export function readZipEntries(buffer: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // Locate End of Central Directory signature (0x06054b50)
  const minEocd = Math.max(0, buffer.length - 65_557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minEocd; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return entries;

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16);
  let cursor = centralDirOffset;

  for (let idx = 0; idx < totalEntries && cursor + 46 <= buffer.length; idx++) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    cursor += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/') || localHeaderOffset + 30 > buffer.length) continue;
    if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
    const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) continue;

    const raw = buffer.subarray(dataStart, dataEnd);
    try {
      if (method === 0) {
        entries.set(name, Buffer.from(raw));
      } else if (method === 8) {
        entries.set(name, inflateRawSync(raw));
      }
    } catch {
      // Skip malformed entry
    }
  }
  return entries;
}

function extractXmlParagraphs(xml: string, paragraphTag: string, textTag: string): string {
  const normalized = xml
    .replace(new RegExp(`<${paragraphTag}[^>]*>`, 'g'), '')
    .replace(new RegExp(`</${paragraphTag}>`, 'g'), '\n')
    .replace(/<w:tab\s*\/>/g, '\t')
    .replace(/<(?:w|a):br\s*\/>/g, '\n');

  const lines: string[] = [];
  for (const rawLine of normalized.split('\n')) {
    const parts: string[] = [];
    const re = new RegExp(`<${textTag}[^>]*>([\\s\\S]*?)</${textTag}>`, 'g');
    let match: RegExpExecArray | null;
    while ((match = re.exec(rawLine)) !== null) {
      parts.push(decodeXmlEntities(match[1]));
    }
    const line = parts.join('').trim();
    if (line) lines.push(line);
  }
  return lines.join('\n');
}

export function extractDocxText(buffer: Buffer): string {
  const entries = readZipEntries(buffer);
  const docXml = entries.get('word/document.xml')?.toString('utf8');
  if (!docXml) return '';
  return extractXmlParagraphs(docXml, 'w:p', 'w:t');
}

export function extractPptxText(buffer: Buffer): string {
  const entries = readZipEntries(buffer);
  const slides: Array<{ index: number; xml: string }> = [];
  for (const [name, content] of entries.entries()) {
    const match = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name);
    if (match) {
      slides.push({ index: Number(match[1]), xml: content.toString('utf8') });
    }
  }
  slides.sort((a, b) => a.index - b.index);

  const sections: string[] = [];
  for (const slide of slides) {
    const body = extractXmlParagraphs(slide.xml, 'a:p', 'a:t');
    const notesXml = entries.get(`ppt/notesSlides/notesSlide${slide.index}.xml`)?.toString('utf8');
    const notes = notesXml ? extractXmlParagraphs(notesXml, 'a:p', 'a:t') : '';
    const combined = [body, notes ? `[备注]\n${notes}` : ''].filter(Boolean).join('\n');
    if (combined) {
      sections.push(`--- Slide ${slide.index} ---\n${combined}`);
    }
  }
  return sections.join('\n\n');
}

export function extractXlsxText(buffer: Buffer): string {
  const entries = readZipEntries(buffer);
  const sharedStrings: string[] = [];
  const sharedXml = entries.get('xl/sharedStrings.xml')?.toString('utf8');
  if (sharedXml) {
    for (const si of sharedXml.match(/<si[\s\S]*?<\/si>/g) ?? []) {
      const texts = [...si.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXmlEntities(m[1]));
      sharedStrings.push(texts.join(''));
    }
  }

  const sheets: Array<{ index: number; xml: string }> = [];
  for (const [name, content] of entries.entries()) {
    const match = /^xl\/worksheets\/sheet(\d+)\.xml$/i.exec(name);
    if (match) {
      sheets.push({ index: Number(match[1]), xml: content.toString('utf8') });
    }
  }
  sheets.sort((a, b) => a.index - b.index);

  const output: string[] = [];
  for (const sheet of sheets) {
    const rows: string[] = [];
    for (const rowXml of sheet.xml.match(/<row[\s\S]*?<\/row>/g) ?? []) {
      const cells: string[] = [];
      for (const cellXml of rowXml.match(/<c\b[\s\S]*?<\/c>/g) ?? []) {
        const typeMatch = /\bt="([^"]+)"/.exec(cellXml);
        const type = typeMatch?.[1];
        if (type === 's') {
          const val = /<v>(\d+)<\/v>/.exec(cellXml)?.[1];
          cells.push(val !== undefined ? (sharedStrings[Number(val)] ?? '') : '');
        } else if (type === 'inlineStr') {
          const inline = [...cellXml.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)]
            .map((m) => decodeXmlEntities(m[1]))
            .join('');
          cells.push(inline);
        } else {
          const val = /<v>([\s\S]*?)<\/v>/.exec(cellXml)?.[1];
          cells.push(val ? decodeXmlEntities(val) : '');
        }
      }
      const line = cells.join('\t').trim();
      if (line) rows.push(line);
    }
    if (rows.length) {
      output.push(`--- Sheet ${sheet.index} ---\n${rows.join('\n')}`);
    }
  }
  return output.join('\n\n');
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  try {
    const unpdf = await import('unpdf');
    const result = await unpdf.extractText(new Uint8Array(buffer), { mergePages: true });
    const text = Array.isArray(result.text) ? result.text.join('\n') : result.text;
    return (text ?? '').trim();
  } catch {
    return '';
  }
}

function isProbablyText(buffer: Buffer): boolean {
  const sampleLen = Math.min(buffer.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buffer[i] === 0) return false;
  }
  return true;
}

function capExtractedText(raw: string): { extractedText?: string; truncated?: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.length <= MAX_EXTRACTED_CHARS) {
    return { extractedText: trimmed };
  }
  return {
    extractedText: `${trimmed.slice(0, MAX_EXTRACTED_CHARS)}\n\n...[内容已截断，完整文件请查阅本地路径]`,
    truncated: true,
  };
}

export async function extractDocumentTextFromBuffer(
  fileName: string,
  buffer: Buffer,
): Promise<{ extractedText?: string; truncated?: boolean }> {
  const ext = path.extname(fileName).toLowerCase();
  try {
    if (ext === '.docx') return capExtractedText(extractDocxText(buffer));
    if (ext === '.pptx') return capExtractedText(extractPptxText(buffer));
    if (ext === '.xlsx') return capExtractedText(extractXlsxText(buffer));
    if (ext === '.pdf') return capExtractedText(await extractPdfText(buffer));
    if (buffer.length <= MAX_TEXT_READ_BYTES && isProbablyText(buffer)) {
      return capExtractedText(buffer.toString('utf8'));
    }
  } catch {
    // Graceful fallback: attachment remains attached by path
  }
  return {};
}

export class AttachmentManager {
  private readonly attachmentsDir: string;

  constructor(baseDir: string) {
    this.attachmentsDir = path.join(path.resolve(baseDir), 'attachments');
    fs.mkdirSync(this.attachmentsDir, { recursive: true });
  }

  async stageMany(inputs: AttachmentStageInput[]): Promise<ChatAttachment[]> {
    const results: ChatAttachment[] = [];
    for (const input of inputs) {
      const staged = await this.stageOne(input);
      if (staged) results.push(staged);
    }
    return results;
  }

  async stageOne(input: AttachmentStageInput): Promise<ChatAttachment | null> {
    const id = randomUUID();
    let resolvedPath = '';
    let name = '';
    let size = 0;
    let fileBuffer: Buffer | undefined;

    if (input.filePath?.trim()) {
      const candidate = path.resolve(input.filePath.trim());
      if (!fs.existsSync(candidate)) return null;
      const stat = fs.statSync(candidate);
      if (!stat.isFile()) return null;
      resolvedPath = candidate;
      name = input.name?.trim() || path.basename(candidate);
      size = stat.size;
    } else if (input.dataBase64) {
      const cleanedBase64 = input.dataBase64.replace(/^data:[^;]+;base64,/i, '');
      fileBuffer = Buffer.from(cleanedBase64, 'base64');
      size = fileBuffer.length;
      const rawName = input.name?.trim() || `attachment-${id.slice(0, 8)}`;
      const safeName = rawName.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
      resolvedPath = path.join(this.attachmentsDir, `${id.slice(0, 8)}-${safeName}`);
      fs.writeFileSync(resolvedPath, fileBuffer);
      name = rawName;
    } else {
      return null;
    }

    const { kind, mimeType } = detectAttachmentMeta(name, input.mimeType);
    const attachment: ChatAttachment = {
      id,
      name,
      path: resolvedPath,
      mimeType,
      kind,
      size,
    };

    if (kind === 'image' && size <= MAX_IMAGE_PREVIEW_BYTES) {
      const buf = fileBuffer ?? fs.readFileSync(resolvedPath);
      attachment.previewDataUrl = `data:${mimeType};base64,${buf.toString('base64')}`;
    } else if (kind === 'document' && size <= 30 * 1024 * 1024) {
      const buf = fileBuffer ?? fs.readFileSync(resolvedPath);
      const { extractedText, truncated } = await extractDocumentTextFromBuffer(name, buf);
      if (extractedText) {
        attachment.extractedText = extractedText;
        attachment.truncated = truncated;
      }
    }

    return attachment;
  }
}
