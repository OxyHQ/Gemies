import type { Child, ComposedView } from "@oxy.so/bloom-language";
import type { ReactElement } from "react";
export interface LocalRuntimeNotice {
  readonly id: string;
  readonly title: string;
  readonly detail: string;
}
export interface LocalModelRow {
  readonly id: string;
  readonly valueField: Child | ReactElement;
}
export interface LocalModelsSettingsProps {
  readonly description: string;
  readonly consentLabel: string;
  readonly consentHint: string;
  readonly enabled: boolean;
  readonly endpointLabel: string;
  readonly endpointHint: string;
  readonly endpointField: Child | ReactElement;
  readonly nameLabel: string;
  readonly nameHint: string;
  readonly nameField: Child | ReactElement;
  readonly status: string;
  readonly testLabel: string;
  readonly testing: boolean;
  readonly notices: readonly LocalRuntimeNotice[];
  readonly modelsTitle: string;
  readonly modelsHint: string;
  readonly models: readonly LocalModelRow[];
  readonly onConsent: (p0: boolean) => void;
  readonly onTest: () => void;
}
/** A Bloom view: a node factory, not a JSX component. Use it in a chain (`VStack(LocalModelsSettings())`), or from TSX as `toElement(LocalModelsSettings())`. */
export declare const LocalModelsSettings: (props: LocalModelsSettingsProps) => ComposedView;
