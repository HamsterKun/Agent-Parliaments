import { z } from 'zod';

export const ModeratorActionSchema = z.enum([
  'CONTINUE',
  'CALL_VOTE',
  'ASK_USER',
  'FINALIZE',
]);

export type ModeratorAction = z.infer<typeof ModeratorActionSchema>;

export const ModeratorNextSpeakerSchema = z.object({
  memberId: z.string().min(1),
  focusPrompt: z.string().min(1),
});

export const ModeratorDecisionSchema = z.object({
  action: ModeratorActionSchema,
  summary: z.string().min(1),
  nextSpeakers: z.array(ModeratorNextSpeakerSchema).default([]),
  deliverableMarkdown: z.string().optional(),
  questionForUser: z.string().optional(),
  finalReason: z.string().optional(),
});

export type ModeratorDecision = z.infer<typeof ModeratorDecisionSchema>;

export const MemberVotePayloadSchema = z.object({
  verdict: z.enum(['approve', 'request_changes', 'abstain']),
  summary: z.string().min(1),
  blockingObjections: z.array(z.string()).default([]),
});

export type MemberVotePayload = z.infer<typeof MemberVotePayloadSchema>;

/** One member's turn on an open floor: pass, or speak and optionally rewrite the input and/or the shared memo. */
export const FloorTurnSchema = z.object({
  speak: z.boolean(),
  input: z.string().optional(),
  memo: z.string().optional(),
});

export type FloorTurn = z.infer<typeof FloorTurnSchema>;

export const CONTROL_BLOCK_FENCE = 'parliament_control';
export const FLOOR_BLOCK_FENCE = 'parliament_floor';
export const VOTE_BLOCK_FENCE = 'parliament_vote';
