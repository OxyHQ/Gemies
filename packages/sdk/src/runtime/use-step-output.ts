import { useCallback, useEffect, useState } from 'react';
import { stepOutputTopic } from '../realtime/contract';
import { useRealtimeTopic } from '../realtime/react';
import type { RealtimeFrame } from '../realtime/contract';
import type { StepOutput } from './thread/agent-work';

/**
 * What a running command has printed, live, while a person has its step open.
 *
 * The step's topic is followed ONLY while `enabled`: a collapsed step costs the connection nothing
 * (its status arrives with the turn's own stream), and collapsing a step releases its topic. Each
 * frame is the tail of the output so far, whole, so the latest frame is the whole truth and a
 * missed one costs nothing. `null` until the first frame (a command that has printed nothing yet,
 * or one the server did not let this person follow): the step then shows what was stored, if any.
 *
 * @param conversationId - The conversation the step is in; `null` for one not created yet.
 * @param toolCallId - The step's call id.
 * @param enabled - The step is open and still running.
 */
export function useStepOutput(
  conversationId: string | null | undefined,
  toolCallId: string,
  enabled: boolean,
): StepOutput | null {
  const topic = enabled && conversationId ? stepOutputTopic(conversationId, toolCallId) : null;
  const [live, setLive] = useState<StepOutput | null>(null);

  // A different step, or the same one reopened, starts from nothing: the next frame is whole.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `topic` is the reset key.
  useEffect(() => setLive(null), [topic]);

  const onFrame = useCallback(
    (frame: RealtimeFrame) => {
      const data = frame.data as Partial<RealtimeFrame<'step.output'>['data']> | undefined;
      if (data?.toolCallId !== toolCallId || typeof data.text !== 'string') return;
      setLive({ text: data.text, truncated: data.truncated === true });
    },
    [toolCallId],
  );
  useRealtimeTopic(topic, onFrame, 'step.output');
  return live;
}
