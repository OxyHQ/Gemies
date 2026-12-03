import type { ComposedView } from "@oxy.so/bloom-language";
export interface MemorySettingsProps {
  readonly title: string;
  readonly description: string;
  readonly openLabel: string;
  readonly recallLabel: string;
  readonly recallDescription: string;
  readonly enabled: boolean;
  readonly updating: boolean;
  readonly onOpen: () => void;
  readonly onToggle: (p0: boolean) => void;
}
/** A Bloom view: a node factory, not a JSX component. Use it in a chain (`VStack(MemorySettings())`), or from TSX as `toElement(MemorySettings())`. */
export declare const MemorySettings: (props: MemorySettingsProps) => ComposedView;
