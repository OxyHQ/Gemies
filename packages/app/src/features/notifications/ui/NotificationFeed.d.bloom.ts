import type { NotificationFeedRow } from "../model/notification-feed";
import type { Child, ComposedView } from "@oxy.so/bloom-language";
import type { ReactElement } from "react";
export interface NotificationFeedProps {
  readonly rows: readonly NotificationFeedRow[];
  readonly identity: string;
  readonly renderRow: (p0: NotificationFeedRow) => Child | ReactElement;
  readonly header: Child | ReactElement;
  readonly empty: Child | ReactElement;
  readonly footer: Child | ReactElement;
  readonly refreshing: boolean;
  readonly onRefresh: () => void;
  readonly onEnd: () => void;
}
/** A Bloom view: a node factory, not a JSX component. Use it in a chain (`VStack(NotificationFeed())`), or from TSX as `toElement(NotificationFeed())`. */
export declare const NotificationFeed: (props: NotificationFeedProps) => ComposedView;
export interface NotificationRowProps {
  readonly label: string;
  readonly summary: string;
  readonly title: Child | ReactElement;
  readonly leading: Child | ReactElement;
  readonly trailing: Child | ReactElement;
  readonly interactive: boolean;
  readonly onOpen: (() => void) | undefined | null;
}
/** A Bloom view: a node factory, not a JSX component. Use it in a chain (`VStack(NotificationRow())`), or from TSX as `toElement(NotificationRow())`. */
export declare const NotificationRow: (props: NotificationRowProps) => ComposedView;
