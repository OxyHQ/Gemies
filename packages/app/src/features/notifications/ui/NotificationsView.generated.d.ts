import type { ComposedView } from '@oxy.so/bloom-language';

export interface NotificationTab {
  readonly id: string;
  readonly label: string;
  readonly count: number;
}

/** A time bucket's header (`header` set), or a notification. */
export interface NotificationViewRow {
  readonly id: string;
  readonly header?: string;
  readonly kind: string;
  readonly priority: string;
  readonly title: string;
  readonly body: string;
  readonly time: string;
  readonly unread: boolean;
  readonly openable: boolean;
  readonly dismissLabel: string;
}

export declare function NotificationsFeed(props: {
  tabs: readonly NotificationTab[];
  active: string;
  rows: readonly NotificationViewRow[];
  empty: { readonly title: string; readonly subtitle: string };
  paging: { readonly state: 'idle' | 'loading' | 'more' | 'retry'; readonly label: string; readonly failed: string };
  refreshing: boolean;
  onTab: (id: string) => void;
  onOpen: (id: string) => void;
  onDismiss: (id: string) => void;
  onRefresh: () => void;
  onMore: () => void;
}): ComposedView;

export declare function NotificationSkeleton(props?: { count?: number }): ComposedView;
