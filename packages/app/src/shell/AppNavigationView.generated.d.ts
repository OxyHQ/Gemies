import type { ComposedView } from '@oxy.so/bloom-language';

export declare function AppNavigation(props: {
  selected: readonly [string, (destination: string) => void];
  notificationsLabel: string;
}): ComposedView;
