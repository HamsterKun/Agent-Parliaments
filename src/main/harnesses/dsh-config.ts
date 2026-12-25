import fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { DEFAULT_SCHEMA, Type, load } from 'js-yaml';
import { asRecord } from './codex-adapter';

export const dshHomeDir = () => process.env.DSH_HOME || path.join(homedir(), '.dsh');

// Cordis expressions must round-trip as tagged strings; only DSH interprets them.
class DshExpression {
  constructor(readonly source: string) {}
}

export const dshSchema = DEFAULT_SCHEMA.extend(new Type('tag:yaml.org,2002:js', {
  kind: 'scalar',
  instanceOf: DshExpression,
  construct: (source: string) => new DshExpression(source),
  represent: expression => (expression as DshExpression).source,
}));

/** The top-level `- id: <id>` entry of a Cordis patch file, as text */
export function extractDshEntryBlock(yamlContent: string, id: string): string | undefined {
  const lines = yamlContent.split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^-\s+id\s*:\s*['"]?([\w-]+)['"]?\s*$/.exec(lines[i])?.[1] === id) {
      start = i;
      break;
    }
  }
  if (start < 0) return undefined;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^-\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  const block = lines.slice(start, end).join('\n').trim();
  return block || undefined;
}

/** The config an entry has in a patch file; empty when the file or the entry is missing or unreadable */
export function readDshEntryConfig(file: string, id: string): Record<string, unknown> {
  try {
    const block = extractDshEntryBlock(fs.readFileSync(file, 'utf8'), id);
    const entries: unknown = block ? load(block, { schema: dshSchema }) : undefined;
    return asRecord(asRecord(Array.isArray(entries) ? entries[0] : undefined).config);
  } catch {
    return {};
  }
}
