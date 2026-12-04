import type { BloomIconComponent } from '@oxy.so/bloom/icons';
import { AliaLightMark } from './AliaLightMark';

/** Alia's decorative light mark in a Bloom button's icon slot. */
export const GemieAvatarIcon: BloomIconComponent = ({ width, height }) => (
  <AliaLightMark size={width ?? height ?? 20} />
);
