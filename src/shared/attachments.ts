const IMAGE_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.svg', '.avif',
]);

const VIDEO_EXTENSIONS = new Set([
  '.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v', '.wmv',
]);

const DOCUMENT_EXTENSIONS = new Set([
  '.docx', '.pptx', '.xlsx', '.pdf',
  '.md', '.markdown', '.html', '.htm', '.json', '.jsonl',
  '.txt', '.csv', '.tsv', '.xml', '.yaml', '.yml', '.toml', '.ini', '.log', '.rtf',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.rs', '.java', '.kt',
  '.c', '.cpp', '.h', '.hpp', '.cs', '.css', '.scss', '.sql', '.sh', '.bat', '.ps1',
]);

const SUPPORTED_EXACT_MIMES = new Set([
  'application/pdf',
  'application/json',
  'application/x-ndjson',
  'application/xml',
  'application/yaml',
  'application/x-yaml',
  'application/toml',
  'application/sql',
  'application/rtf',
  'application/javascript',
  'application/typescript',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

function getExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx >= 0 ? fileName.slice(idx).toLowerCase() : '';
}

export function isSupportedAttachmentFile(fileName: string, mimeType?: string): boolean {
  const ext = getExtension(fileName.trim());
  if (ext) {
    if (IMAGE_EXTENSIONS.has(ext) || VIDEO_EXTENSIONS.has(ext) || DOCUMENT_EXTENSIONS.has(ext)) {
      return true;
    }
    return false;
  }
  const mime = mimeType?.trim().toLowerCase() ?? '';
  if (!mime) return false;
  return (
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime.startsWith('text/') ||
    SUPPORTED_EXACT_MIMES.has(mime)
  );
}

/**
 * Used during dragenter/dragover where Chromium exposes item.type (MIME) but often not filename.
 * Returns false only when we can confidently tell a dragged item is unsupported (e.g. audio/*, .exe, .zip).
 */
export function isDragMimeLikelySupported(mimeType: string): boolean {
  const mime = mimeType.trim().toLowerCase();
  if (!mime) return true; // Windows often leaves MIME empty for .md/.ts/.json during dragover
  if (
    mime.startsWith('image/') ||
    mime.startsWith('video/') ||
    mime.startsWith('text/') ||
    SUPPORTED_EXACT_MIMES.has(mime)
  ) {
    return true;
  }
  return false;
}
