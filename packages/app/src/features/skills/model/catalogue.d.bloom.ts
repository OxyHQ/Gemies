export interface CatalogueEntry {
  readonly _id: string;
  readonly source: string;
}
export interface ShelfIndices {
  readonly official: readonly number[];
  readonly community: readonly number[];
}
export declare function catalogueShelves(entries: readonly CatalogueEntry[], installed: readonly string[]): ShelfIndices;
