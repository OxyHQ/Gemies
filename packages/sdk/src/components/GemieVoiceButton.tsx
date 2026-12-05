import { Button } from '@oxy.so/bloom/button';
import { RiPhoneLine } from '@oxy.so/bloom/icons/RiPhoneLine';
import { isGemieCall } from '../lib/alia-gemie';
import { useLabels } from '../lib/labels';
import { VoiceModeIcon } from './VoiceModeIcon';

/** The entry to a Gemie's call or Alia's voice mode, in the top toolbar or the empty composer. */
export function GemieVoiceButton({
  agentId,
  onPress,
  disabled,
  testID,
  placement = 'topToolbar',
}: {
  agentId?: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
  placement?: 'topToolbar' | 'composer';
}) {
  const labels = useLabels();
  const call = isGemieCall(agentId);
  const label = call ? labels.t('voice.call.start') : labels.startVoice;
  const button = (
    <Button
      iconOnly
      {...(placement === 'composer' ? ({ tone: 'action', size: 'md' } as const) : {})}
      leadingIcon={call ? RiPhoneLine : VoiceModeIcon}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    />
  );
  return placement === 'topToolbar' ? (
    <Button.Group accessibilityLabel={label}>{button}</Button.Group>
  ) : (
    button
  );
}
