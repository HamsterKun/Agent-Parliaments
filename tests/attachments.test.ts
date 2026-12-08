import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isDragMimeLikelySupported, isSupportedAttachmentFile } from '../src/shared/attachments';
import {
  AttachmentManager,
  detectAttachmentMeta,
  extractDocxText,
  extractPptxText,
  extractXlsxText,
} from '../src/main/storage/attachments';
import { collectSessionAttachments, blindDraftPrompt } from '../src/main/orchestrator/prompts';
import type { ParliamentSession } from '../src/shared/types';

/** Build a valid minimal ZIP archive with deflate-compressed entries for OOXML testing. */
function buildZip(entries: Record<string, string>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.from(content, 'utf8');
    const compressed = deflateRawSync(rawBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(rawBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(rawBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, compressed);
    centralParts.push(central);
    offset += local.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(entries).length, 8);
  eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

describe('AttachmentManager and document extractors', () => {
  let dir: string;
  let manager: AttachmentManager;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'parliament-att-'));
    manager = new AttachmentManager(dir);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('classifies images, videos, and document formats accurately', () => {
    expect(detectAttachmentMeta('shot.png')).toEqual({ kind: 'image', mimeType: 'image/png' });
    expect(detectAttachmentMeta('demo.mp4')).toEqual({ kind: 'video', mimeType: 'video/mp4' });
    expect(detectAttachmentMeta('spec.docx').kind).toBe('document');
    expect(detectAttachmentMeta('deck.pptx').kind).toBe('document');
    expect(detectAttachmentMeta('report.pdf')).toEqual({ kind: 'document', mimeType: 'application/pdf' });
    expect(detectAttachmentMeta('notes.md')).toEqual({ kind: 'document', mimeType: 'text/markdown' });
    expect(detectAttachmentMeta('page.html')).toEqual({ kind: 'document', mimeType: 'text/html' });
    expect(detectAttachmentMeta('config.json')).toEqual({ kind: 'document', mimeType: 'application/json' });

    expect(isSupportedAttachmentFile('spec.docx')).toBe(true);
    expect(isSupportedAttachmentFile('pt2-sub.mp3', 'audio/mpeg')).toBe(false);
    expect(isSupportedAttachmentFile('installer.exe')).toBe(false);
    expect(isDragMimeLikelySupported('audio/mpeg')).toBe(false);
    expect(isDragMimeLikelySupported('application/x-msdownload')).toBe(false);
    expect(isDragMimeLikelySupported('image/png')).toBe(true);
    expect(isDragMimeLikelySupported('')).toBe(true);
  });

  it('extracts text from docx, pptx (with notes), and xlsx archives', () => {
    const docx = buildZip({
      'word/document.xml':
        '<w:document><w:body><w:p><w:r><w:t>第一段 &amp; 标题</w:t></w:r></w:p><w:p><w:r><w:t>第二段内容</w:t></w:r></w:p></w:body></w:document>',
    });
    expect(extractDocxText(docx)).toBe('第一段 & 标题\n第二段内容');

    const pptx = buildZip({
      'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>第二页结论</a:t></a:r></a:p></p:sld>',
      'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>封面标题</a:t></a:r></a:p></p:sld>',
      'ppt/notesSlides/notesSlide1.xml': '<p:notes><a:p><a:r><a:t>演讲备注</a:t></a:r></a:p></p:notes>',
    });
    expect(extractPptxText(pptx)).toBe('--- Slide 1 ---\n封面标题\n[备注]\n演讲备注\n\n--- Slide 2 ---\n第二页结论');

    const xlsx = buildZip({
      'xl/sharedStrings.xml': '<sst><si><t>指标</t></si><si><t>QPS</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row><c t="s"><v>0</v></c><c><v>100</v></c></row><row><c t="s"><v>1</v></c><c><v>5000</v></c></row></sheetData></worksheet>',
    });
    expect(extractXlsxText(xlsx)).toBe('--- Sheet 1 ---\n指标\t100\nQPS\t5000');
  });

  it('stages local documents, videos, and pasted base64 images and formats them into prompts', async () => {
    const jsonFile = path.join(dir, 'schema.json');
    writeFileSync(jsonFile, JSON.stringify({ service: 'billing', version: 2 }), 'utf8');
    const videoFile = path.join(dir, 'repro.mp4');
    writeFileSync(videoFile, Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]));
    const fakePng = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');

    const mp3File = path.join(dir, 'pt2-sub.mp3');
    writeFileSync(mp3File, Buffer.from([0x49, 0x44, 0x33, 0x03]));

    const { attachments: staged, unsupported } = await manager.stageMany([
      { filePath: jsonFile },
      { filePath: videoFile },
      { filePath: mp3File },
      { name: 'clipboard.png', mimeType: 'image/png', dataBase64: `data:image/png;base64,${fakePng}` },
    ]);

    expect(unsupported).toEqual(['pt2-sub.mp3']);
    expect(staged).toHaveLength(3);
    expect(staged[0]).toMatchObject({
      name: 'schema.json',
      kind: 'document',
      extractedText: '{"service":"billing","version":2}',
    });
    expect(staged[1]).toMatchObject({ name: 'repro.mp4', kind: 'video' });
    expect(staged[1].extractedText).toBeUndefined();
    expect(staged[2]).toMatchObject({
      name: 'clipboard.png',
      kind: 'image',
      previewDataUrl: expect.stringContaining('data:image/png;base64,'),
    });

    const session: ParliamentSession = {
      id: 's1',
      title: 'Test',
      topic: '审查附件',
      acceptanceCriteria: '',
      workspaceDir: dir,
      maxRounds: 3,
      currentRound: 1,
      phase: 'blind_draft',
      members: [],
      moderatorId: '',
      messages: [
        {
          id: 'm1',
          sessionId: 's1',
          round: 1,
          phase: 'idle',
          senderType: 'user',
          senderName: 'User',
          content: '请结合附件评审',
          thinking: '',
          toolEvents: [],
          attachments: staged,
          createdAt: Date.now(),
        },
      ],
      votes: {},
      deliverable: null,
      deliverableHistory: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    expect(collectSessionAttachments(session)).toHaveLength(3);
    const prompt = blindDraftPrompt(session);
    expect(prompt).toContain('# Attachments');
    expect(prompt).toContain('schema.json');
    expect(prompt).toContain('"service":"billing"');
    expect(prompt).toContain('repro.mp4');
    expect(prompt).toContain('clipboard.png');
  });
});
