import {
  CONTROL_BLOCK_FENCE, FLOOR_BLOCK_FENCE, FloorTurnSchema, MemberVotePayloadSchema, ModeratorDecisionSchema, VOTE_BLOCK_FENCE,
  type FloorTurn,
} from '../../shared/protocol';

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.trim());
  } catch {
    return undefined;
  }
}

function* protocolPayloads(text: string, name: string): Generator<unknown> {
  const candidates: string[] = [];
  const outside: string[] = [];
  let fence: string | undefined;
  let capture = false;
  let block: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const marker = /^[ \t]*(`{3,}|~{3,})[ \t]*(.*?)[ \t]*$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2]) {
        if (capture) candidates.push(block.join('\n'));
        fence = undefined;
      } else if (capture) block.push(line);
    } else if (marker) {
      fence = marker[1];
      capture = marker[2].toLowerCase() === name;
      block = [];
      outside.push('');
    } else outside.push(line);
  }

  if (candidates.length || (fence && capture)) {
    for (const candidate of candidates.reverse()) yield parseJson(candidate);
    return;
  }

  // Bare JSON may appear on its own or as a final object after a prose response.
  const trailing = outside.join('\n').trim();
  if (!trailing.endsWith('}')) return;
  for (const match of trailing.matchAll(/^\s*\{/gm)) {
    const value = parseJson(trailing.slice(match.index));
    if (value !== undefined) {
      yield value;
      return;
    }
  }
}

export function parseModeratorDecision(text: string) {
  for (const payload of protocolPayloads(text, CONTROL_BLOCK_FENCE)) {
    const parsed = ModeratorDecisionSchema.safeParse(payload);
    if (parsed.success) return parsed.data;
  }
  return null;
}

export function parseFloorTurn(text: string): FloorTurn | null {
  for (const payload of protocolPayloads(text, FLOOR_BLOCK_FENCE)) {
    const parsed = FloorTurnSchema.safeParse(payload);
    if (parsed.success) return parsed.data;
  }
  return null;
}

export function parseMemberVote(text: string) {
  for (const payload of protocolPayloads(text, VOTE_BLOCK_FENCE)) {
    const parsed = MemberVotePayloadSchema.safeParse(payload);
    if (parsed.success) return parsed.data;
  }
  return null;
}

/**
 * True once the reply carries a complete, valid protocol block (vote, moderator control or floor turn).
 * Every council turn that ends with a block has said all the app needs once that block is closed.
 */
export function hasCompleteProtocolBlock(text: string): boolean {
  return parseMemberVote(text) !== null || parseModeratorDecision(text) !== null || parseFloorTurn(text) !== null;
}

/** Whether the reply holds the specific block its task asked for */
export function hasProtocolBlock(kind: 'vote' | 'control' | 'floor', text: string): boolean {
  if (kind === 'vote') return parseMemberVote(text) !== null;
  if (kind === 'control') return parseModeratorDecision(text) !== null;
  return parseFloorTurn(text) !== null;
}
