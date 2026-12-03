import { SurfaceLevelProvider, useSurfaceFill } from '@oxy.so/bloom/styles';
import type { ReactNode } from 'react';
import { Modal, View } from 'react-native';

export interface CallPresentationProps {
  name: string;
  onMinimise: () => void;
  children: ReactNode;
}

export function CallModal({ children, onMinimise }: CallPresentationProps) {
  const fill = useSurfaceFill();
  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      backdropColor={fill}
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onMinimise}
    >
      <View style={{ flex: 1, backgroundColor: fill }} testID="gemie-call-window">
        <SurfaceLevelProvider level={1} fill={fill}>
          {children}
        </SurfaceLevelProvider>
      </View>
    </Modal>
  );
}
