import { toElement } from '@oxy.so/bloom-language/core';
import { GroupWelcome } from './GroupWelcomeCompat.generated';
import type { GroupWelcomeProps } from './GroupWelcomeSurface.types';

export function GroupWelcomeFallback(props: GroupWelcomeProps) {
  return toElement(GroupWelcome(props));
}
