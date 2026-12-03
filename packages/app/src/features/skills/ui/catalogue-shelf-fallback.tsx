import type { ComponentType, PropsWithChildren } from 'react';
import { useCallback } from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { Button } from '@oxy.so/bloom/button';
import { RiCheckLine } from '@oxy.so/bloom/icons/RiCheckLine';
import { RiDownloadLine } from '@oxy.so/bloom/icons/RiDownloadLine';
import { Text } from '@oxy.so/bloom/typography';
import { useTranslation } from '@/shared/i18n/use-translation';
import type { Skill } from '@/features/skills/runtime/use-skills';
import { SkillCover } from './skill-cover';

export const BOOK_WIDTH = 110;
const BOOK_GAP = 10;
const SHELF_DRAW_DISTANCE = (BOOK_WIDTH + BOOK_GAP) * 2;

export type BookProps = {
  skill: Skill;
  installed: boolean;
  onPress: () => void;
  onInstall: () => void;
};
export type FrameProps = PropsWithChildren<{ title: string }>;
export interface ShelfProps {
  title: string;
  skills: Skill[];
  installedIds: Set<string>;
  onPressSkill: (name: string) => void;
  onInstall: (id: string) => void;
  /** Reaching the end of a catalogue shelf asks for the next page. */
  onEndReached?: () => void;
  Book?: ComponentType<BookProps>;
  Frame?: ComponentType<FrameProps>;
}

export interface ShelvesProps
  extends Pick<ShelfProps, 'installedIds' | 'onPressSkill' | 'onInstall' | 'onEndReached'> {
  groups: { key: string; title: string; skills: Skill[]; paginated: boolean }[];
}

export function ShelfListFallback({
  groups,
  onEndReached,
  Row = ShelfFallback,
  ...actions
}: ShelvesProps & { Row?: ComponentType<ShelfProps> }) {
  return groups.map((group) => (
    <Row
      key={group.key}
      title={group.title}
      skills={group.skills}
      {...actions}
      onEndReached={group.paginated ? onEndReached : undefined}
    />
  ));
}

export function BookCover({ skill, onPress }: { skill: Skill; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={skill.displayName} onPress={onPress}>
      <SkillCover
        seed={skill.name}
        width={BOOK_WIDTH}
        color={skill.color ?? undefined}
        title={skill.displayName}
        author={skill.publisher ?? undefined}
        updatedAt={skill.updatedAt}
      />
    </Pressable>
  );
}
export function SkillBookFallback({ skill, installed, onPress, onInstall }: BookProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.book}>
      <BookCover skill={skill} onPress={onPress} />
      <Button
        size="xs"
        tone="neutral"
        appearance={installed ? 'plain' : 'subtle'}
        icon={installed ? RiCheckLine : RiDownloadLine}
        accessibilityLabel={
          installed
            ? t('pages.skills.installedSkill', { name: skill.displayName })
            : t('pages.skills.installSkill', { name: skill.displayName })
        }
        disabled={installed}
        onPress={onInstall}
      />
    </View>
  );
}

function ShelfFrameFallback({ title, children }: FrameProps) {
  return (
    <View style={styles.shelf}>
      <View style={styles.inset}>
        <Text variant="headline-semibold">{title}</Text>
      </View>
      {children}
    </View>
  );
}
export function ShelfFallback({
  title,
  skills,
  installedIds,
  onPressSkill,
  onInstall,
  onEndReached,
  Book = SkillBookFallback,
  Frame = ShelfFrameFallback,
}: ShelfProps) {
  const renderItem = useCallback(
    ({ item }: { item: Skill }) => (
      <View style={styles.stride}>
        <Book
          skill={item}
          installed={installedIds.has(item._id)}
          onPress={() => onPressSkill(item.name)}
          onInstall={() => onInstall(item._id)}
        />
      </View>
    ),
    [Book, installedIds, onPressSkill, onInstall],
  );

  if (skills.length === 0) return null;
  return (
    <Frame title={title}>
      {/* A horizontal list needs its height from outside; the books are all one size. */}
      <View style={styles.shelfList}>
        <FlashList
          horizontal
          data={skills}
          keyExtractor={(skill) => skill._id}
          renderItem={renderItem}
          extraData={installedIds}
          drawDistance={SHELF_DRAW_DISTANCE}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.shelfContent}
          onEndReached={onEndReached}
          onEndReachedThreshold={0.5}
        />
      </View>
    </Frame>
  );
}

const styles = StyleSheet.create({
  stride: { marginRight: BOOK_GAP },
  book: { width: 110, alignItems: 'center', gap: 6 },
  shelf: { gap: 8 },
  inset: { paddingHorizontal: 16 },
  shelfList: { height: 199 },
  shelfContent: { paddingHorizontal: 16 },
});
