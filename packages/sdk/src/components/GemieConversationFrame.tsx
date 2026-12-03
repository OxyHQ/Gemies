import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { CallPane } from './voice/CallPresentation';
import { CallBackdropContext } from './voice/call-backdrop-context';
import { InertWhen } from './InertWhen';

interface GemieConversationFrameProps {
  background?: ReactNode;
  readOnlyContent?: ReactNode;
  children: ReactNode;
}

/** The interactive chat and the exchange it opens share one persistent backdrop. */
export function GemieConversationFrame({
  background,
  readOnlyContent,
  children,
}: GemieConversationFrameProps) {
  const reading = readOnlyContent != null && readOnlyContent !== false;
  const [callBackdrop, setCallBackdrop] = useState<ReactNode>(null);
  const backdrop = callBackdrop ?? background;
  return (
    <View style={styles.frame}>
      <CallBackdropContext.Provider value={setCallBackdrop}>
        <CallPane>
          {backdrop == null ? null : (
            <View
              aria-hidden
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              pointerEvents="none"
              style={styles.background}
              testID={callBackdrop == null ? undefined : 'gemie-minimised-call-backdrop'}
            >
              {backdrop}
            </View>
          )}
          <InertWhen inert={reading}>
            <View
              testID="gemie-conversation-foreground"
              pointerEvents={reading ? 'none' : undefined}
              style={[styles.frame, reading && styles.hidden]}
            >
              {children}
            </View>
          </InertWhen>
          {reading ? <View style={styles.readOnly}>{readOnlyContent}</View> : null}
        </CallPane>
      </CallBackdropContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, minHeight: 0, position: 'relative' },
  background: { position: 'absolute', inset: 0, overflow: 'hidden' },
  hidden: { opacity: 0 },
  readOnly: { position: 'absolute', inset: 0, zIndex: 20 },
});
