import type { ComposedView } from '@oxy.so/bloom-language';

export declare function AliaSheetToolbarActions(props: {
  readonly inVoice: boolean;
  readonly recentChats: readonly { readonly id: string; readonly title: string }[];
  readonly canStartChat: boolean;
  readonly recentLabel: string;
  readonly newChatLabel: string;
  readonly closeLabel: string;
  readonly minimizeLabel: string;
  readonly onOpen: (id: string) => void;
  readonly onNewChat: () => void;
  readonly onDismiss: () => void;
}): ComposedView;
