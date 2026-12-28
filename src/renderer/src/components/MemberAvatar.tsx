import React from 'react';
import { builtinAvatar, isUploadedAvatar, type BuiltinAvatar } from '@shared/avatars';
import type { MemberConfig } from '@shared/types';
import youngLady from '../assets/avatars/young-lady.webp';
import bigFish from '../assets/avatars/big-fish.webp';
import veryCat from '../assets/avatars/very-cat.webp';
import dragonMaid from '../assets/avatars/dragon-maid.webp';
import { BOX_SIZE, HarnessLogo, type HarnessLogoProps } from './HarnessLogo';

/** The pictures are cut out, so each brings the color it stands on */
const BUILTIN: Record<BuiltinAvatar, { src: string; background: string }> = {
  'young-lady': { src: youngLady, background: '#FFEBDD' },
  'big-fish': { src: bigFish, background: '#DEEBFF' },
  'very-cat': { src: veryCat, background: '#F1E6FF' },
  'dragon-maid': { src: dragonMaid, background: '#CFC9E6' },
};

interface MemberAvatarProps extends HarnessLogoProps {
  avatar: MemberConfig['avatar'];
}

/** A member's picture in this chat: the one the user chose, or else the logo of their engine */
export const MemberAvatar: React.FC<MemberAvatarProps> = ({ avatar, harnessId, size = 'md', className = '' }) => {
  const builtin = builtinAvatar(avatar);
  const src = builtin ? BUILTIN[builtin].src : isUploadedAvatar(avatar) ? avatar : undefined;
  if (!src) return <HarnessLogo harnessId={harnessId} size={size} className={className} />;
  return (
    <span className={`inline-flex shrink-0 select-none overflow-hidden border border-zinc-950/[0.08] bg-white ${BOX_SIZE[size]} ${className}`}
      style={builtin && { backgroundColor: BUILTIN[builtin].background }}>
      <img src={src} alt="" draggable={false} className="h-full w-full object-cover" />
    </span>
  );
};
