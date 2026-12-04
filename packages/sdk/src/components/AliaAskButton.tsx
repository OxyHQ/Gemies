import { AliaLightTrigger, type AliaTriggerProps } from './AliaLight';
import { useAskGemie } from './GemieAskCore';

export type AliaAskButtonProps = Omit<AliaTriggerProps, 'onPress' | 'voiceActivity'> &
  ({ onPress?: undefined } | Pick<AliaTriggerProps, 'onPress' | 'voiceActivity'>);

/** One Bloom button. Its provider supplies the current Alia session to every host surface. */
export function AliaAskButton(props: AliaAskButtonProps) {
  if (props.onPress) return <AliaLightTrigger {...props} />;
  return <ProviderButton {...props} />;
}

function ProviderButton(props: Extract<AliaAskButtonProps, { onPress?: undefined }>) {
  const { ask, openDraft, aliaVoice, contextPrompts, userCaptionLabel } = useAskGemie();
  return (
    <AliaLightTrigger
      {...props}
      contextPrompts={props.contextPrompts ?? contextPrompts}
      userCaptionLabel={props.userCaptionLabel ?? userCaptionLabel}
      voiceActivity={
        aliaVoice
          ? {
              level: aliaVoice.waveAmplitude,
              speaking: aliaVoice.agentState === 'speaking',
              speaker: aliaVoice.speaker,
              caption: aliaVoice.caption,
            }
          : undefined
      }
      onPress={(origin, suggestion) => {
        if (suggestion) openDraft(suggestion.draft ?? suggestion.text, origin);
        else ask(undefined, undefined, origin);
      }}
    />
  );
}
