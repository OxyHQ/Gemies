import { AliaNativeIdleCaption } from './AliaNativeIdleCaption';
import type { CaptionProps } from './AliaButtonCaption.shared';
import { AliaNativeVoiceCaption } from './AliaNativeVoiceCaption';

export * from './AliaButtonCaption.shared';
export { AliaNativeCaptionLabel as AliaCaptionLabel } from './AliaNativeVoiceCaption';

export function AliaButtonCaption(props: CaptionProps) {
  return props.voice ? <AliaNativeVoiceCaption {...props} /> : <AliaNativeIdleCaption {...props} />;
}
