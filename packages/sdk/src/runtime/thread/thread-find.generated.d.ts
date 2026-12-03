interface FindMessage {
  readonly id: string;
  readonly role: string;
}
export interface ThreadTurn {
  readonly id: string;
  readonly preview: string;
}
export declare function matchingMessages(
  rows: readonly FindMessage[],
  needle: string,
  searchableText: (index: number) => string,
): readonly string[];
export declare function stepMatch(index: number, delta: number, count: number): number;
export declare function threadTurnPreviews(
  rows: readonly FindMessage[],
  visibleText: (index: number) => string,
): readonly ThreadTurn[];
