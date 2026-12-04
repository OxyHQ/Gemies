import type { ComponentType } from 'react';

export interface ComposerPowerProps {
  labels: string[];
  selected: number;
  title: string;
  onSelect: (index: number) => void;
}

/** Hosts that don't ship the compiled control retain Bloom's built-in mode menu. */
export function getComposerPowerControl(): ComponentType<ComposerPowerProps> | null {
  return null;
}
