export interface SelectedBubble {
  messageId: string;
  index: number;
  text: string;
}

export declare function orderedSelection(
  bubbles: readonly SelectedBubble[],
  positionOf: (id: string) => number | undefined,
): readonly SelectedBubble[];
