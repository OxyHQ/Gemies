import type { CallControlsProps } from '@oxy.so/bloom/call-ui';

export interface GemieCallBodyProps {
  answered: boolean;
  reconnecting: boolean;
  duration: string;
  callingLabel: string;
  reconnectingLabel: string;
  notice: string;
  controls: CallControlsProps;
}
