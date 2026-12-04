import { memo } from 'react';
import { AliaLightMark } from './AliaLightMark';

export { ALIA_AVATAR } from '../lib/alia-character';

export type GemieAvatarState = 'idle' | 'thinking' | 'working' | 'writing';

export interface GemieAvatarProps {
  /** Width and height in px. */
  size: number;
  /** @deprecated Activity is displayed separately from the mark. */
  state?: GemieAvatarState;
  /** @deprecated The light mark is decorative. */
  interactive?: boolean;
  /** @deprecated The light mark does not have character reactions. */
  reactionKey?: number;
  /** @deprecated The inline light mark is always still. */
  portrait?: boolean;
}

/** @deprecated Use AliaLightMark for Alia's visual identity. */
export const GemieAvatar = memo(function GemieAvatar({ size }: GemieAvatarProps) {
  return <AliaLightMark size={size} />;
});
