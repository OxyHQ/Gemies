import type { ComposedView } from "@oxy.so/bloom-language";
export interface PreferenceChoice {
  readonly value: string;
  readonly label: string;
}
export interface PersonalizationPreference {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly value: string;
  readonly choices: readonly PreferenceChoice[];
}
export interface PersonalizationSettingsProps {
  readonly rows: readonly PersonalizationPreference[];
  readonly onChange: (p0: string, p1: string) => void;
}
/** A Bloom view: a node factory, not a JSX component. Use it in a chain (`VStack(PersonalizationSettings())`), or from TSX as `toElement(PersonalizationSettings())`. */
export declare const PersonalizationSettings: (props: PersonalizationSettingsProps) => ComposedView;
