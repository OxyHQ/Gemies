import type { Child, ComposedView } from "@oxy.so/bloom-language";
import type { ReactElement } from "react";
export interface DevicePermissionRow {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly enabled: boolean;
}
export interface DeviceInfoRow {
  readonly label: string;
  readonly value: string;
}
export interface AgentGrantRow {
  readonly id: string;
  readonly label: string;
  readonly avatar: Child | ReactElement;
  readonly enabled: boolean;
}
export interface DeviceDetailsProps {
  readonly name: string;
  readonly info: readonly DeviceInfoRow[];
  readonly permissionsTitle: string;
  readonly permissions: readonly DevicePermissionRow[];
  readonly agentsTitle: string;
  readonly agents: readonly AgentGrantRow[];
  readonly noAgents: string;
  readonly editable: boolean;
  readonly back: Child | ReactElement;
  readonly note: Child | ReactElement;
  readonly feedback: (Child | ReactElement) | undefined | null;
  readonly disconnectLabel: string;
  readonly busy: boolean;
  readonly onPermission: (p0: string, p1: boolean) => void;
  readonly onAgent: (p0: string, p1: boolean) => void;
  readonly onDisconnect: () => void;
}
/** A Bloom view: a node factory, not a JSX component. Use it in a chain (`VStack(DeviceDetails())`), or from TSX as `toElement(DeviceDetails())`. */
export declare const DeviceDetails: (props: DeviceDetailsProps) => ComposedView;
