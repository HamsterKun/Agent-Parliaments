import React, { useEffect, useRef, useState } from 'react';
import type { ParliamentMessage } from '@shared/types';
import { useT } from '../store/useParliamentStore';

const QUIET_MS = 10_000;

/**
 * Whether a group member seems to have said everything: their text stopped a while ago, but the engine has not reported
 * the end of the turn. Never while the last thing they did was to call a tool or think, since that can take long.
 */
function useWindingDown(message: ParliamentMessage): boolean {
  const active = Boolean(message.streaming && message.phase === 'group_chat' && message.content.trim());
  const text = message.content.length;
  const work = message.toolEvents.length + message.thinking.length;
  const lastWork = useRef(work);
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    const worked = lastWork.current !== work;
    lastWork.current = work;
    setQuiet(false);
    if (!active || worked) return;
    const timer = setTimeout(() => setQuiet(true), QUIET_MS);
    return () => clearTimeout(timer);
  }, [active, text, work]);
  return active && quiet;
}

/** What a member at work is doing: `label`, until all that is left is the engine closing the turn. Key it by message. */
export const SpeakingLabel: React.FC<{ message: ParliamentMessage; label: string }> = ({ message, label }) => {
  const t = useT();
  const windingDown = useWindingDown(message);
  return windingDown ? <span title={t('chat.group.windingDownTitle')}>{t('chat.group.windingDown')}</span> : <span>{label}</span>;
};
