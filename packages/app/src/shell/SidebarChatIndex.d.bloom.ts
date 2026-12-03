export interface SidebarChatRecord {
  readonly id: string;
  readonly agent: boolean;
  readonly recency: number;
}
export interface SidebarChatLayout {
  readonly flat: readonly number[];
  readonly projects: readonly (readonly number[])[];
  readonly folders: readonly (readonly number[])[];
  readonly pinned: readonly number[];
  readonly favorites: readonly number[];
  readonly history: readonly number[];
}
export declare function indexSidebarChats(chats: readonly SidebarChatRecord[], projects: readonly (readonly string[])[], folders: readonly (readonly string[])[], pinnedIDs: readonly string[], favoriteIDs: readonly string[]): SidebarChatLayout;
