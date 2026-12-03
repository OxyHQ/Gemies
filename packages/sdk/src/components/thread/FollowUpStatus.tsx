import { RiTimeLine } from '@oxy.so/bloom/icons/RiTimeLine';
import { Muted } from '@oxy.so/bloom/typography';
import { StyleSheet, View } from 'react-native';
import { useLabels } from '../../lib/labels';

/**
 * Where something the person wrote is, when it is not in the thread being answered yet:
 *
 *  - `queued`: the first message of a conversation just created, waiting for the thread to send it;
 *  - `steering`: a reply to the waiting agent on its way into the turn that is running.
 */
export type FollowUpState = 'queued' | 'steering';

/** One line above the composer, said while it is true and gone with it. */
export function FollowUpStatus({ state, agent }: { state: FollowUpState; agent: string }) {
  const { t } = useLabels();
  return (
    <View style={styles.row} accessibilityLiveRegion="polite" aria-live="polite">
      <RiTimeLine size="sm" />
      <Muted>
        {state === 'queued' ? t('chat.followUp.queued') : t('chat.followUp.steering', { agent })}
      </Muted>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
});
