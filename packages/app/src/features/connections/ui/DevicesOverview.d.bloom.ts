import type { Child, ComposedView } from "@oxy.so/bloom-language";
import type { ReactElement } from "react";
export interface PhoneRow {
  readonly id: string;
  readonly name: string;
  readonly os: string;
}
export interface DevicesOverviewProps {
  readonly thisDevice: string;
  readonly paired: string;
  readonly isNative: boolean;
  readonly localPhone: PhoneRow | undefined | null;
  readonly localLoading: boolean;
  readonly connectLabel: string;
  readonly connectDescription: string;
  readonly connectDisabled: boolean;
  readonly otherDevices: readonly PhoneRow[];
  readonly loading: boolean;
  readonly loadFailed: boolean;
  readonly loadFailedLabel: string;
  readonly retryLabel: string;
  readonly emptyLabel: string;
  readonly emptyDescription: string;
  readonly icon: Child | ReactElement;
  readonly placeholder: Child | ReactElement;
  readonly feedback: (Child | ReactElement) | undefined | null;
  readonly onOpen: (p0: string) => void;
  readonly onConnect: () => void;
  readonly onRetry: () => void;
}
/** A Bloom view: a node factory, not a JSX component. Use it in a chain (`VStack(DevicesOverview())`), or from TSX as `toElement(DevicesOverview())`. */
export declare const DevicesOverview: (props: DevicesOverviewProps) => ComposedView;
