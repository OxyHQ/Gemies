import { toElement } from '@oxy.so/bloom-language/core';
import { AliaSheetTopToolbar as topToolbar } from './AliaSheetTopToolbarView.generated';
import { AliaSheetToolbarActions as actions } from './AliaSheetToolbarActionsView.generated';

export type AliaTopToolbarProps = Parameters<typeof actions>[0];

export function AliaTopToolbarSurface(props: AliaTopToolbarProps) {
  return toElement(topToolbar({ actions: () => actions(props) }));
}
