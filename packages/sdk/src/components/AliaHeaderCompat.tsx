import { toElement } from '@oxy.so/bloom-language/core';
import { AliaSheetHeader as header } from './AliaSheetHeaderView.generated';
import { AliaSheetHeaderActions as actions } from './AliaSheetHeaderActionsView.generated';

export type AliaHeaderProps = Parameters<typeof actions>[0];

export function AliaHeaderSurface(props: AliaHeaderProps) {
  return toElement(header({ actions: () => actions(props) }));
}
