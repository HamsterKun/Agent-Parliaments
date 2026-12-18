import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { FeedbackImage, FeedbackInput } from '../shared/types';
import { t } from '../shared/i18n';

export const FEEDBACK_LIMITS = { text: 5000, images: 4, imageBytes: 4 * 1024 * 1024, logChars: 300_000 } as const;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** The end of the system log (main.log after its last rotation), already stripped of keys and tokens when written */
export async function readLogTail(logsDir: string | undefined, limit: number = FEEDBACK_LIMITS.logChars): Promise<string> {
  if (!logsDir) return '';
  const parts = await Promise.all(['main.1.log', 'main.log'].map(name =>
    readFile(path.join(logsDir, name), 'utf8').catch(() => '')));
  const text = parts.join('');
  return text.length > limit ? text.slice(text.length - limit) : text;
}

/** What the renderer sent, checked before anything leaves the machine */
export function checkFeedback(input: unknown): { text: string; images: FeedbackImage[]; includeLog: boolean } {
  const value = (input && typeof input === 'object' ? input : {}) as Partial<FeedbackInput>;
  const text = typeof value.text === 'string' ? value.text.trim() : '';
  const images = Array.isArray(value.images) ? value.images : [];
  if (text.length > FEEDBACK_LIMITS.text) throw new Error(t('feedback.error.tooLong', { max: FEEDBACK_LIMITS.text }));
  if (images.length > FEEDBACK_LIMITS.images) throw new Error(t('feedback.error.tooManyImages', { max: FEEDBACK_LIMITS.images }));
  for (const image of images) {
    if (!image || !IMAGE_TYPES.has(image.type) || typeof image.data !== 'string') throw new Error(t('feedback.error.imageType'));
    if (Math.floor(image.data.length * 3 / 4) > FEEDBACK_LIMITS.imageBytes) throw new Error(t('feedback.error.imageTooLarge', { mb: 4 }));
  }
  if (!text && !images.length) throw new Error(t('feedback.error.empty'));
  return { text, images: images.map(image => ({ type: image.type, data: image.data })), includeLog: value.includeLog === true };
}

export async function submitFeedback(input: unknown, context: {
  version: string; platform: string; logsDir?: string; send: (payload: object) => Promise<number>;
}): Promise<void> {
  const { text, images, includeLog } = checkFeedback(input);
  const log = includeLog ? await readLogTail(context.logsDir) : '';
  const status = await context.send({
    text, images, version: context.version, platform: context.platform.slice(0, 80), ...(log ? { log } : {}),
  });
  if (status === 204) return;
  if (status === 429) throw new Error(t('feedback.error.busy'));
  if (status === 413 || status === 400) throw new Error(t('feedback.error.rejected'));
  throw new Error(t('feedback.error.network'));
}
