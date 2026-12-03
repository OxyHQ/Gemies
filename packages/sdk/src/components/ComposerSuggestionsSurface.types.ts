export interface ComposerSuggestionRow {
  id: string;
  before: string;
  match: string;
  after: string;
  selected: boolean;
}

export interface ComposerSuggestionsSurfaceProps {
  rows: readonly ComposerSuggestionRow[];
  onPick: (id: string) => void;
}
