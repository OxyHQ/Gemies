import type { Child, ComposedView } from "@oxy.so/bloom-language";
import type { ReactElement } from "react";
export interface GeneralSettingChoice {
  readonly value: string;
  readonly label: string;
}
export interface GeneralSelectPreference {
  readonly label: string;
  readonly value: string;
  readonly choices: readonly GeneralSettingChoice[];
}
export interface GeneralSettingsProps {
  readonly plan: (Child | ReactElement) | undefined | null;
  readonly limitsLabel: string;
  readonly creditBalance: string | undefined | null;
  readonly manageLimits: string;
  readonly onLimits: () => void;
  readonly appLabel: string;
  readonly languageLabel: string;
  readonly languageDescription: string;
  readonly languages: string;
  readonly onLanguage: () => void;
  readonly appearance: GeneralSelectPreference;
  readonly onAppearance: (p0: string) => void;
  readonly accent: GeneralSelectPreference;
  readonly onAccent: (p0: string) => void;
  readonly hapticsLabel: string;
  readonly hapticsDescription: string | undefined | null;
  readonly hapticsControl: Child | ReactElement;
  readonly logoutLabel: string;
  readonly logoutControl: (Child | ReactElement) | undefined | null;
}
/** A Bloom view: a node factory, not a JSX component. Use it in a chain (`VStack(GeneralSettings())`), or from TSX as `toElement(GeneralSettings())`. */
export declare const GeneralSettings: (props: GeneralSettingsProps) => ComposedView;
