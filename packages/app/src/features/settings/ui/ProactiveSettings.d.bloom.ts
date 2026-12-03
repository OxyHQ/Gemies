import type { Child, ComposedView } from "@oxy.so/bloom-language";
import type { ReactElement } from "react";
export interface ProactiveSettingsProps {
  readonly loading: boolean;
  readonly unavailable: boolean;
  readonly placeholder: Child | ReactElement;
  readonly errorLabel: string;
  readonly sectionTitle: string;
  readonly alertLabel: string;
  readonly alertDescription: string;
  readonly limitsLabel: string;
  readonly limitsDescription: string;
  readonly enabled: boolean;
  readonly onChange: (p0: boolean) => void;
}
/** A Bloom view: a node factory, not a JSX component. Use it in a chain (`VStack(ProactiveSettings())`), or from TSX as `toElement(ProactiveSettings())`. */
export declare const ProactiveSettings: (props: ProactiveSettingsProps) => ComposedView;
