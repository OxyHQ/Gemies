import type { ComposedView } from "@oxy.so/bloom-language";
export interface GemieCatalogueActionProps {
  readonly label: string;
  readonly onOpen: () => void;
}
/** A Bloom view: a node factory, not a JSX component. Use it in a chain (`VStack(GemieCatalogueAction())`), or from TSX as `toElement(GemieCatalogueAction())`. */
export declare const GemieCatalogueAction: (props: GemieCatalogueActionProps) => ComposedView;
