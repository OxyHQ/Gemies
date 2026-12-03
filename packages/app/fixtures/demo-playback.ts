import type { GemieAttachment } from '@gemies/sdk';
import type { Message } from '@gemies/sdk/model';
import { isChatMessageMedia } from '../../sdk/src/runtime/message-media';
import { demoLinkPreview } from './demo-link-preview';
import {
  type DemoAuthor,
  type DemoLine,
  examplePrompt,
  meetupScript,
  openingLine,
  replyToDemoMessage,
} from './demo-script';

export interface DemoMessage extends Message {
  linkPreview?: ReturnType<typeof demoLinkPreview>;
  localFiles?: readonly GemieAttachment[];
}

type Turn = { id: string; author: DemoAuthor; line: DemoLine };
type Outgoing = Pick<DemoMessage, 'content' | 'localFiles' | 'linkPreview' | 'replyTo'>;

export class DemoPlayback {
  private snapshot: { messages: DemoMessage[]; busy: boolean };
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private deadline = 0;
  private remaining?: number;
  private active?: Turn & { index: number };
  private pending: Turn[] = [];
  private readonly script: ReturnType<typeof meetupScript>;
  private nextScene = 0;
  private view?: symbol;
  private turn = 0;

  constructor(
    messages: DemoMessage[],
    private readonly author: DemoAuthor,
    private readonly allowFollowUp: boolean,
    group?: readonly DemoAuthor[],
  ) {
    this.snapshot = { messages, busy: false };
    this.script = allowFollowUp ? meetupScript(author, group) : [];
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  setMessages = (change: (messages: DemoMessage[]) => DemoMessage[]) => {
    this.snapshot = { messages: change(this.snapshot.messages), busy: !!this.active };
    for (const listener of this.listeners) listener();
  };

  activate = () => {
    const view = Symbol();
    this.view = view;
    if (this.turn === 0) this.enqueue({ content: examplePrompt }, openingLine);
    else this.schedule();
    return () => {
      if (this.view !== view) return;
      this.view = undefined;
      if (this.timer !== undefined) this.remaining = Math.max(0, this.deadline - Date.now());
      this.clearTimer();
    };
  };

  send = (outgoing: Outgoing): boolean => {
    if (this.active && !this.allowFollowUp) return false;
    this.enqueue(outgoing, this.allowFollowUp ? replyToDemoMessage(outgoing.content) : openingLine);
    return true;
  };

  stop = () => this.finish('cancelled');

  voteOnPoll = (messageId: string, choice: string | null) => {
    this.setMessages((messages) =>
      messages.map((message) => {
        if (message.id !== messageId || !Array.isArray(message.content)) return message;
        return {
          ...message,
          content: message.content.map((part) => {
            if (!isChatMessageMedia(part) || part.type !== 'poll') return part;
            if (choice !== null && !part.options.some((option) => option.id === choice))
              return part;
            return {
              ...part,
              options: part.options.map((option) => {
                const selected = option.id === choice;
                return {
                  ...option,
                  selected,
                  votes: Math.max(
                    0,
                    (option.votes ?? 0) + Number(selected) - Number(option.selected === true),
                  ),
                };
              }),
            };
          }),
        };
      }),
    );
  };

  private enqueue(outgoing: Outgoing, line: DemoLine) {
    const turn = ++this.turn;
    const user: DemoMessage = {
      ...outgoing,
      id: `demo-user-${turn}`,
      role: 'user',
      createdAt: new Date().toISOString(),
    };
    this.setMessages((messages) => [...messages, user]);
    const reply = { id: `demo-gemie-${turn}`, author: this.author, line };
    if (this.active) this.pending.push(reply);
    else {
      // A real question takes the next speaking slot, including during a scripted pause.
      this.clearTimer();
      this.remaining = undefined;
      this.begin(reply);
    }
  }

  private begin(turn: Turn) {
    this.active = { ...turn, index: 0 };
    const reply: DemoMessage = {
      id: turn.id,
      role: 'assistant',
      content: '',
      agentInfo: turn.author,
      createdAt: new Date().toISOString(),
      isStreaming: true,
    };
    this.setMessages((messages) => [...messages, reply]);
    this.schedule();
  }

  private clearTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule() {
    if (!this.view || this.timer !== undefined) return;
    const active = this.active;
    const chunk = active?.line.chunks[active.index];
    const scene = this.script[this.nextScene];
    const delay = this.remaining ?? chunk?.delay ?? scene?.pause;
    if (delay === undefined) return;
    this.remaining = undefined;
    this.deadline = Date.now() + delay;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (active && chunk) {
        active.index++;
        this.setMessages((messages) =>
          messages.map((m) =>
            m.id === active.id ? { ...m, content: String(m.content) + chunk.text } : m,
          ),
        );
        if (active.index === active.line.chunks.length) this.finish('completed');
        else this.schedule();
      } else if (scene) {
        this.nextScene++;
        if ('card' in scene) {
          const delivered: DemoMessage = {
            id: scene.id,
            role: 'assistant',
            agentInfo: scene.author,
            content: [scene.card],
            createdAt: new Date().toISOString(),
          };
          this.setMessages((messages) => [...messages, delivered]);
          this.schedule();
        } else {
          this.begin({ id: scene.id, author: scene.author, line: scene });
        }
      }
    }, delay);
  }

  private finish(outcome: 'completed' | 'cancelled') {
    const turn = this.active;
    if (!turn) return;
    this.clearTimer();
    this.remaining = undefined;
    this.active = undefined;
    this.setMessages((messages) =>
      messages.flatMap((message) => {
        if (message.id !== turn.id) return [message];
        if (!message.content) return [];
        const preview =
          outcome === 'completed' && turn.line.previewUrl
            ? demoLinkPreview(turn.line.previewUrl)
            : undefined;
        return [
          {
            ...message,
            isStreaming: false,
            turnOutcome: outcome,
            ...(preview ? { linkPreview: preview } : {}),
          },
        ];
      }),
    );
    const next = this.pending.shift();
    if (next) this.begin(next);
    else this.schedule();
  }
}
