import { CONTROL_BLOCK_FENCE, FLOOR_BLOCK_FENCE, VOTE_BLOCK_FENCE } from './protocol';

const MODERATOR_ACTIONS = ['CONTINUE', 'CALL_VOTE', 'ASK_USER', 'FINALIZE'];
const VERDICTS = ['approve', 'request_changes', 'abstain'];
const FENCES = [VOTE_BLOCK_FENCE, CONTROL_BLOCK_FENCE, FLOOR_BLOCK_FENCE].join('|');

/** Protocol names a model sometimes echoes from its instructions ("fenced `parliament_vote` block:") */
const PROTOCOL_MENTION = new RegExp(FENCES, 'i');

function isProtocolJson(candidate: string): boolean {
  try {
    const parsed = JSON.parse(candidate.trim()) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const isVote = typeof parsed.verdict === 'string' && VERDICTS.includes(parsed.verdict);
    const isControl = typeof parsed.action === 'string' && MODERATOR_ACTIONS.includes(parsed.action);
    const isFloor = typeof parsed.speak === 'boolean';
    return isVote || isControl || isFloor;
  } catch {
    return false;
  }
}

/** Drop prose lines (outside code fences) that only exist to introduce a protocol block. */
function dropProtocolMentions(text: string): string {
  let inFence = false;
  return text
    .split(/\r?\n/)
    .filter((line) => {
      if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
      return inFence || !PROTOCOL_MENTION.test(line);
    })
    .join('\n');
}

/** Once the block is gone, a heading or "as follows:" line left at the very end introduces nothing. */
function dropDanglingTail(text: string): string {
  const lines = text.trimEnd().split('\n');
  while (lines.length) {
    const last = lines[lines.length - 1].trim();
    const dangling =
      last === '' ||
      /^#{1,6}\s/.test(last) ||
      /^(-{3,}|\*{3,}|_{3,})$/.test(last) ||
      (last.length <= 40 && /[:：]$/.test(last));
    if (!dangling) break;
    lines.pop();
  }
  return lines.join('\n');
}

/**
 * Strip the machine-readable vote / control payloads from an agent's message so only its prose is shown.
 * Returns '' when the message was nothing but protocol.
 */
export function stripProtocolBlocks(raw: string): string {
  // 1. Explicit protocol fenced blocks (vote / control / open-floor turn)
  let cleaned = raw
    // The closing fence is a line of its own: a JSON string may itself contain ``` (e.g. a rewritten draft), and a
    // block sent again after one left open starts with ```parliament_… rather than closing it.
    .replace(new RegExp(`\`\`\`(?:${FENCES})[\\s\\S]*?(?:\\n[ \\t]*\`\`\`[ \\t]*(?=\\r?\\n|$)|$)`, 'gi'), '')
    // 2. ```json or plain ``` fenced blocks whose payload is a protocol vote/control JSON
    .replace(/```(?:json)?\s*\n([\s\S]*?)```/gi, (match, inner: string) => (isProtocolJson(inner) ? '' : match))
    .trim();

  // 3. Bare/trailing single-object JSON if it is a protocol vote/control payload
  if (cleaned.endsWith('}')) {
    if (cleaned.startsWith('{') && isProtocolJson(cleaned)) return '';
    const lastOpen = cleaned.lastIndexOf('\n{');
    if (lastOpen >= 0 && isProtocolJson(cleaned.slice(lastOpen).trim())) {
      cleaned = cleaned.slice(0, lastOpen).trim();
    }
  }

  // 4. Lead-in lines that name the protocol, and headings left with nothing under them
  return dropDanglingTail(dropProtocolMentions(cleaned)).trim();
}
