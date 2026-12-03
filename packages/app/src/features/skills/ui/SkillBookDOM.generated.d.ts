import type { Node } from '@oxy.so/bloom-language/dom';
import type { ComponentType } from 'react';

export const SkillBook: ComponentType<{
  width: number;
  installed: boolean;
  actionLabel: string;
  cover(): Node;
  onInstall(): void;
}>;
