export declare const initialRows = 40;
export declare const pageRows = 30;
export declare const focusMargin = 5;
export declare const collapseAfter: number;
export interface ThreadHistoryIndex {
  readonly conversationIDs: ReadonlySet<string>;
  readonly seams: ReadonlySet<string>;
  readonly lastConversationID?: string;
}
export declare function indexThreadHistory(
  rows: readonly { id: string; conversationId: string }[],
): ThreadHistoryIndex;
export declare function windowStart(
  ids: readonly string[],
  atTop: boolean,
  pinnedID: string | undefined,
  focus: number,
): number;
export declare function previousPageStart(start: number): number | undefined;
export declare function foldedPageStart(count: number, start: number): number | undefined;
export declare function arrivingMessages(
  previous: readonly string[],
  next: readonly { id: string }[],
): ReadonlySet<string>;

export declare function indexLiveTimeline(
  rows: readonly {
    role: string;
    agentInfo?: { id: string };
    isStreaming?: boolean;
    turnOutcome?: string;
  }[],
  includeAuthor: (id: string) => boolean,
): { excluded: readonly number[]; streaming: readonly number[] };
