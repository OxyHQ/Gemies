import { $react } from '@oxy.so/bloom-language/dom';
import { CallControls, type CallControlsProps } from '@oxy.so/bloom/call-ui';
import { createContext, useContext } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { CallStage } from './CallStageDOM.generated';
import type { GemieCallBodyProps } from './call-body-props';

const Controls = createContext<CallControlsProps | null>(null);

function Actions() {
  const controls = useContext(Controls);
  return (
    controls && (
      <View style={styles.actions}>
        <CallControls {...controls} size="xl" surface="app" testID="gemie-call-screen-controls" />
      </View>
    )
  );
}

const actionSlot = () => $react(Actions, () => ({}));

function CompiledCallBody({ controls, ...state }: GemieCallBodyProps) {
  const { height } = useWindowDimensions();
  return (
    <Controls.Provider value={controls}>
      <CallStage {...state} short={height < 520} controls={actionSlot} />
    </Controls.Provider>
  );
}

const styles = StyleSheet.create({
  actions: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 422,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
});

export function getCallBody() {
  return CompiledCallBody;
}
