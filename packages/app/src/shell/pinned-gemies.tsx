import { MAX_PINNED_GEMIES } from '@/features/agents/runtime/pinned-gemies-store';
import { AliaLightMark } from '@gemies/sdk';
import {
  AgentAvatar,
  AgentAvatarSelection,
  type AvatarCharacter,
} from '@oxy.so/bloom/agent-avatar';
import { AvatarSelection } from '@oxy.so/bloom/avatar';
import { Button } from '@oxy.so/bloom/button';
import { SidebarSection } from '@oxy.so/bloom/sidebar';
import { Text } from '@oxy.so/bloom/typography';
import { StyleSheet, View } from 'react-native';

const PINNED_AVATAR_SIZE = 48;

export type PinnedGemieItem = {
  id: string;
  name: string;
  selected?: boolean;
  selectionKey?: string;
} & ({ isAlia: true; character?: never } | { isAlia?: false; character: AvatarCharacter });

export function PinnedGemies({
  items,
  onOpen,
  label,
  selection,
}: {
  items: readonly PinnedGemieItem[];
  onOpen: (id: string) => void;
  label: string;
  selection?: {
    selectable: Pick<ReadonlySet<string>, 'has'>;
    selectedKeys: ReadonlySet<string>;
    setChecked: (key: string, checked: boolean) => void;
  };
}) {
  if (items.length === 0) return null;

  return (
    <SidebarSection title={label} testID="pinned-gemies" headingTestID="pinned-gemies-heading">
      <View style={styles.grid}>
        {items
          .slice(0, MAX_PINNED_GEMIES)
          .map(({ id, name, character, isAlia, selected, selectionKey = id }) => {
            const controls = selection?.selectable.has(selectionKey) ? selection : undefined;
            const selecting = Boolean(controls && controls.selectedKeys.size > 0);
            const checked = selecting && Boolean(controls?.selectedKeys.has(selectionKey));
            const active = selecting ? checked : selected;
            return (
              <View key={id} style={styles.cell}>
                <Button
                  accessibilityLabel={name}
                  aria-current={!selecting && selected ? 'page' : undefined}
                  appearance={active ? 'subtle' : 'plain'}
                  material="flat"
                  tone={active ? 'accent' : 'neutral'}
                  title={name}
                  testID={`pinned-gemie-${id}`}
                  pressed={selecting ? checked : undefined}
                  onPressedChange={
                    selecting ? (value) => controls?.setChecked(selectionKey, value) : undefined
                  }
                  onLongPress={controls ? () => controls.setChecked(selectionKey, true) : undefined}
                  onPress={selecting ? undefined : () => onOpen(id)}
                  style={styles.tile}
                >
                  {(foreground) => (
                    <View
                      aria-hidden
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                      pointerEvents="none"
                      style={styles.identity}
                    >
                      {checked && !isAlia ? (
                        <AgentAvatarSelection
                          character={character}
                          size={PINNED_AVATAR_SIZE}
                          checked
                        />
                      ) : checked ? (
                        <AvatarSelection shape="circle" size={PINNED_AVATAR_SIZE} checked />
                      ) : isAlia ? (
                        <AliaLightMark size={PINNED_AVATAR_SIZE} />
                      ) : (
                        <AgentAvatar character={character} size={PINNED_AVATAR_SIZE} />
                      )}
                      <Text
                        variant="caption-1-medium"
                        numberOfLines={1}
                        style={[styles.name, { color: foreground }]}
                      >
                        {name}
                      </Text>
                    </View>
                  )}
                </Button>
              </View>
            );
          })}
      </View>
    </SidebarSection>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 4 },
  cell: { width: '33.333333%', minWidth: 0, paddingHorizontal: 2 },
  tile: { width: '100%', height: 76, padding: 0, borderRadius: 12 },
  identity: { width: '100%', minWidth: 0, alignItems: 'center', gap: 4, paddingHorizontal: 2 },
  name: { maxWidth: '100%', textAlign: 'center' },
});
