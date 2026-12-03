import { m$onLongPress } from '@oxy.so/bloom-language/dom';
import { $reactView } from '@oxy.so/bloom-language/dom/react';
import { resolveMessageMediaPaint, useMessageMediaHold } from '@oxy.so/bloom/message-media';
import { useTheme } from '@oxy.so/bloom/theme';
import { useMemo } from 'react';
import { ChatPoll as PollSurface, ChatPollChoice } from './ChatPollDOM.generated';
import { ChatPollFallback, type ChatPollCardProps } from './ChatPollFallback';
import { ballot } from './chat-poll-presentation';

const Poll = $reactView(PollSurface);

function meter(percent: number, rail: string, accent: string) {
  const track = document.createElement('div');
  track.setAttribute('aria-hidden', 'true');
  Object.assign(track.style, {
    height: '4px',
    width: '100%',
    background: rail,
    borderRadius: '999px',
  });
  const fill = track.appendChild(document.createElement('div'));
  Object.assign(fill.style, {
    height: '100%',
    width: percent + '%',
    background: accent,
    borderRadius: 'inherit',
  });
  return track;
}

function choiceKeys(event: KeyboardEvent) {
  const move = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End'].indexOf(
    event.key,
  );
  if (move < 0) return;
  const current = event.currentTarget as HTMLButtonElement;
  const group = current.closest('[data-testid="gemie-poll"]');
  if (!group) return;
  const rows = Array.from(
    group.querySelectorAll<HTMLButtonElement>('button[role="radio"]:enabled'),
  );
  const step = move < 2 ? 1 : -1;
  const index =
    move === 4
      ? 0
      : move === 5
        ? rows.length - 1
        : (rows.indexOf(current) + step + rows.length) % rows.length;
  if (rows[index]) {
    event.preventDefault();
    rows[index].focus();
  }
}

function CompiledBallot(props: ChatPollCardProps) {
  const onHold = useMessageMediaHold();
  const theme = useTheme();
  const paint = useMemo(
    () => resolveMessageMediaPaint(theme, props.tone, props.onColor),
    [theme, props.tone, props.onColor],
  );
  const poll = ballot(props);
  const options = new Map(poll.options.map((option) => [option.id, option]));
  const control = (label: string, click: () => void) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.disabled = props.busy;
    Object.assign(button.style, {
      width: '100%',
      display: 'block',
      textAlign: 'start',
      color: 'inherit',
      font: 'inherit',
      border: '0',
      padding: '0',
      background: 'transparent',
      borderRadius: '10px',
      cursor: props.busy ? 'default' : 'pointer',
    });
    button.addEventListener('click', click);
    return m$onLongPress(button, onHold) as HTMLButtonElement;
  };
  return (
    <div
      style={{ width: 260, maxWidth: '100%' }}
      role="group"
      aria-label={poll.question}
      aria-busy={props.busy}
      data-testid="gemie-poll"
    >
      <Poll
        question={poll.question}
        hint={poll.hint}
        footer={poll.footer}
        optionIds={poll.options.map((option) => option.id)}
        textColor={paint.text}
        mutedColor={paint.textMuted}
        hasAction={Boolean(poll.undoLabel)}
        choice={(id) => {
          const option = options.get(id)!;
          let row: HTMLElement;
          if (poll.results) {
            row = document.createElement('div');
            row.setAttribute('role', 'progressbar');
            row.setAttribute('aria-label', option.label + ', ' + option.percent + '%');
            row.setAttribute('aria-valuemin', '0');
            row.setAttribute('aria-valuemax', '100');
            row.setAttribute('aria-valuenow', String(option.percent));
            row.setAttribute('aria-valuetext', option.percent + '%');
          } else {
            row = control(option.label, () => {
              void props.onVote?.(id);
            });
            row.setAttribute('role', 'radio');
            row.setAttribute('aria-checked', String(option.selected));
            row.addEventListener('keydown', choiceKeys);
            row.addEventListener('pointerenter', () => {
              if (!props.busy) row.style.backgroundColor = paint.wash;
            });
            row.addEventListener('pointerleave', () => {
              row.style.backgroundColor = 'transparent';
            });
          }
          row.dataset.testid = 'gemie-poll-option-' + id;
          row.appendChild(
            ChatPollChoice({
              label: option.label,
              percentage: poll.results ? option.percent + '%' : '',
              textColor: paint.text,
              mutedColor: paint.textMuted,
              selected: option.selected,
              rail: paint.rail,
              accent: paint.accent,
              onAccent: paint.onAccent,
              meter: () => meter(option.percent, paint.rail, paint.accent),
            }),
          );
          return row;
        }}
        action={() => {
          const button = control(poll.undoLabel, () => {
            void props.onVote?.(null);
          });
          button.dataset.testid = 'gemie-poll-action';
          button.textContent = poll.undoLabel;
          Object.assign(button.style, {
            paddingBlock: '7px',
            textAlign: 'center',
            fontSize: '13px',
            fontWeight: '500',
            lineHeight: '18px',
            borderRadius: '999px',
            background: paint.wash,
            color: paint.accent,
          });
          return button;
        }}
      />
    </div>
  );
}

export function ChatPoll(props: ChatPollCardProps) {
  return typeof useMessageMediaHold === 'function' && typeof m$onLongPress === 'function' ? (
    <CompiledBallot {...props} />
  ) : (
    <ChatPollFallback {...props} />
  );
}
