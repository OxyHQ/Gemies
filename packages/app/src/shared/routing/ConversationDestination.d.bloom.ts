export interface ConversationAddress {
  readonly kind?: string | undefined;
  readonly memberAgentIds?: (readonly string[]) | undefined;
}
export type ConversationDestination = "direct" | "group" | "exchange" | "loading";
export declare const ConversationDestination: { readonly direct: "direct"; readonly group: "group"; readonly exchange: "exchange"; readonly loading: "loading" };
export declare function conversationDestination(conversation: ConversationAddress | undefined | null, waitForRecord?: boolean): ConversationDestination;
export interface SidebarConversationRecord {
  readonly id: string;
  readonly address: ConversationAddress;
  readonly inSpace: boolean;
  readonly updatedAt: number;
}
export interface SidebarConversations {
  readonly chats: readonly number[];
  readonly groups: readonly number[];
  readonly rooms: readonly number[];
}
export declare function indexSidebarConversations(rows: readonly SidebarConversationRecord[], roomIDs: readonly string[]): SidebarConversations;
export type ChatLink = "handle" | "agent" | "saved" | "publicProfile" | "editHandle" | "editAgent";
export declare const ChatLink: { readonly handle: "handle"; readonly agent: "agent"; readonly saved: "saved"; readonly publicProfile: "publicProfile"; readonly editHandle: "editHandle"; readonly editAgent: "editAgent" };
export declare function chatLinkPath(link: ChatLink, segment: string): string;
export type ChatPathKind = "home" | "handle" | "agent" | "conversation" | "other";
export declare const ChatPathKind: { readonly home: "home"; readonly handle: "handle"; readonly agent: "agent"; readonly conversation: "conversation"; readonly other: "other" };
export interface ChatPath {
  readonly kind: ChatPathKind;
  readonly segment: string;
  readonly primaryItem: string | undefined;
}
export declare function readChatPath(pathname: string): ChatPath;
