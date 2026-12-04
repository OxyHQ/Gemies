import { AgentAvatar } from '@oxy.so/bloom/agent-avatar';
import { Checkbox } from '@oxy.so/bloom/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@oxy.so/bloom/dropdown-menu';
import { useColorTokens } from '@oxy.so/bloom/theme';
import * as Typography from '@oxy.so/bloom/typography';
import { $react } from '@oxy.so/bloom-language/dom';
import { createContext, useContext, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useLabels } from '../../lib/labels';
import { agentCharacterOf } from '../../lib/participants';
import { ExchangeActionsButton, ExchangeBubble } from './ExchangeDOM.generated';
import type { ExchangeRowSurfaceProps } from './ExchangeRowSurface';

interface SlotProps extends ExchangeRowSurfaceProps {
  actionsLabel: string;
  previewLabel: string;
  open: boolean;
  setOpen(open: boolean): void;
  ink: string;
}

const { Text, LineFitProvider } = Typography;
const SlotContext = createContext<SlotProps | null>(null);

function useSlot() {
  const slot = useContext(SlotContext);
  if (!slot) throw new Error('Exchange row slot invoked outside its message');
  return slot;
}

function FittedText() {
  const { row, maxBubbleWidth, ink } = useSlot();
  return (
    <LineFitProvider width={Math.max(1, maxBubbleWidth - 24)}>
      <Text variant="body-regular" fitLines style={{ color: ink }}>
        {row.text}
      </Text>
    </LineFitProvider>
  );
}
function Portrait() {
  const { agent } = useSlot();
  return agent ? <AgentAvatar character={agentCharacterOf(agent)} size={24} portrait /> : null;
}
function Check() {
  const { selected, previewLabel, onSelect } = useSlot();
  return (
    <Checkbox checked={selected} onCheckedChange={onSelect} accessibilityLabel={previewLabel} />
  );
}
function MenuAnchor() {
  const { actionsLabel, setOpen, open } = useSlot();
  // The pressable is the generated Bloom button. The non-interactive outer view gives
  // the portable menu its exact anchor rect without nesting another keyboard stop.
  return (
    <DropdownMenuTrigger asChild label={actionsLabel}>
      <View accessible={false} accessibilityRole="none" tabIndex={-1}>
        <ExchangeActionsButton label={actionsLabel} onOpen={() => setOpen(!open)} />
      </View>
    </DropdownMenuTrigger>
  );
}
const fittedText = () => $react(FittedText, () => ({}));
const avatar = () => $react(Portrait, () => ({}));
const selectionControl = () => $react(Check, () => ({}));
const actionsControl = () => $react(MenuAnchor, () => ({}));
const noop = () => {};

function CompiledExchangeRow(props: ExchangeRowSurfaceProps) {
  const { row, agent, onAuthor, onSelect, onCopy } = props;
  const { t } = useLabels();
  const colors = useColorTokens();
  const [open, setOpen] = useState(false);
  const actionsLabel = t('chat.moreActions');
  const ink = row.mine ? colors.primaryForeground : colors.foreground;
  const slot = useMemo(
    () => ({
      ...props,
      actionsLabel,
      previewLabel: t('chat.selectMessagePreview', { text: row.text.slice(0, 120) }),
      open,
      setOpen,
      ink,
    }),
    [props, actionsLabel, row.text, open, ink, t],
  );
  const style = {
    width: '100%',
    maxWidth: 768,
    marginInline: 'auto',
    color: colors.foreground,
    '--primary': colors.primary,
    '--popover': colors.popover,
    '--foreground': colors.foreground,
    '--muted-foreground': colors.mutedForeground,
  };
  return (
    <div style={style} data-testid="gemie-exchange-bubble">
      <SlotContext.Provider value={slot}>
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <ExchangeBubble
            row={row}
            selecting={props.selecting}
            maxBubbleWidth={props.maxBubbleWidth}
            authorEnabled={!!agent && !!onAuthor}
            fittedText={fittedText}
            avatar={avatar}
            selectionControl={selectionControl}
            actionsControl={actionsControl}
            onAuthor={() => {
              if (agent && onAuthor) onAuthor({ id: agent.id, handle: agent.handle });
            }}
            onSelect={onSelect}
            onQuote={noop}
            onActions={() => setOpen(true)}
          />
          <DropdownMenuContent nativeFallback="anchored">
            {onCopy && <DropdownMenuItem onPress={onCopy}>{t('chat.copy')}</DropdownMenuItem>}
            <DropdownMenuItem onPress={onSelect}>{t('chat.selectMessage')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SlotContext.Provider>
    </div>
  );
}

// A host pinned to an older Bloom keeps its full read-only thread and fitted paragraphs.
export const ExchangeRow =
  typeof Typography.LineFitProvider === 'function' ? CompiledExchangeRow : undefined;
