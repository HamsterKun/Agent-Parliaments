import { useState } from 'react';
import { Sparkle, Sparkles } from 'lucide-react';
import type { HarnessId } from '@shared/types';
import { useT } from '../store/useParliamentStore';
import { HARNESS_VISUAL } from '../theme';
import { HarnessLogo } from './HarnessLogo';

export function DockReward({ harnessId }: { harnessId: HarnessId }) {
  const t = useT();
  const [playing, setPlaying] = useState(false);

  return (
    <div className={`dock-reward${playing ? ' dock-reward-active' : ''}`}>
      <div className="dock-reward-logo">
        <HarnessLogo harnessId={harnessId} size="xl" />
      </div>
      <button
        type="button"
        className="dock-reward-trigger"
        aria-label={t('home.iconReward', { name: HARNESS_VISUAL[harnessId].label })}
        onClick={() => setPlaying(true)}
      />
      {playing && (
        <div className="dock-reward-effects" aria-hidden="true">
          <span className="dock-reward-coin" />
          <span className="dock-reward-brick" onAnimationEnd={() => setPlaying(false)}>
            <Sparkle size={14} fill="currentColor" />
          </span>
          <Sparkles size={28} className="dock-reward-sparks" />
        </div>
      )}
    </div>
  );
}
