import type { VoiceSessionProps } from '../../types';

/** Mount the dialling UI in the tap's render. A chat that never calls need not load the session. */
export function GemieVoiceCall(props: VoiceSessionProps) {
  const { VoiceSession } = require('./VoiceSession') as typeof import('./VoiceSession');
  return <VoiceSession {...props} />;
}
