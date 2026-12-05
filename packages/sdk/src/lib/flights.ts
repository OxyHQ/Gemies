import { createContext, useContext } from 'react';
import type { AvatarFlights, AvatarFlightSpec } from '@oxy.so/bloom/avatar-flight';

import type { GemieParticipant } from './participants';

/**
 * Where the conversation's avatars are: the lead's, large in the greeting; everybody's, small in
 * the top toolbar's participants; and a consulted agent's, beside the reply it is writing.
 */
export const ANCHORS = {
  welcome: 'lead:welcome',
  profile: 'participants',
  reply: (agentId: string) => `reply:${agentId}`,
} as const;

/** The greeting's avatar flies up into the top toolbar's participants as the conversation begins. */
export function leadToProfile(lead: GemieParticipant): AvatarFlightSpec {
  return {
    key: 'lead',
    character: lead.character,
    from: ANCHORS.welcome,
    to: ANCHORS.profile,
    duration: 800,
  };
}

const FlightsContext = createContext<AvatarFlights | null>(null);

/** The chat's avatar flights, for the greeting, the thread and the top toolbar that share them. */
export const GemieFlightsProvider = FlightsContext.Provider;

/** `null` outside a chat: the greeting, the replies and the top toolbar then draw their avatars without flying. */
export const useGemieFlights = () => useContext(FlightsContext);
