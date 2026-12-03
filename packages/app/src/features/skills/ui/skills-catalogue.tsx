import { Shelves } from './catalogue-shelf';
import { catalogueShelves } from '../model/catalogue.bloom';
import { BOOK_WIDTH, type ShelvesProps } from './catalogue-shelf-fallback';
import type { ComponentType } from 'react';
import {
  useInstallSkill,
  useInstalledSkills,
  useSkillCataloguePages,
  type InstalledSkill,
  type Skill,
} from '@/features/skills/runtime/use-skills';
import { useTranslation } from '@/shared/i18n/use-translation';
import { EmptyState } from '@/shared/ui/empty-state';
import { Button } from '@oxy.so/bloom/button';

import { RiAddLine } from '@oxy.so/bloom/icons/RiAddLine';
import { RiDownloadLine } from '@oxy.so/bloom/icons/RiDownloadLine';
import { Search } from '@oxy.so/bloom/search';
import * as Skeleton from '@oxy.so/bloom/skeleton';
import { Muted } from '@oxy.so/bloom/typography';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View, StyleSheet } from 'react-native';

/**
 * The Skills catalogue.
 *
 * Two questions, kept apart because they are different: what EXISTS (the
 * catalogue, which anybody can browse) and what this account has INSTALLED,
 * which is the only thing the model can reach.
 *
 * The catalogue loads a page at a time. Each native or web shelf renders the
 * visible books and a short prefetch window. Installed books move to their own
 * shelf. Only the detail page opts into an animated cover.
 */

/** Typing pauses this long before a keystroke becomes a request. */
const SEARCH_DEBOUNCE_MS = 250;

/**
 * The server's `query` filter, applied locally to the installed shelf: an
 * `ilike` on name, display name and description. The installed list is not
 * searched server-side, and a shelf that ignored the search box while the
 * others obeyed it would look like results.
 */
function matchesQuery(skill: Skill, query: string): boolean {
  if (!query) return true;
  const needle = query.toLowerCase();
  return (
    skill.name.toLowerCase().includes(needle) ||
    skill.displayName.toLowerCase().includes(needle) ||
    skill.description.toLowerCase().includes(needle)
  );
}

export interface SkillsCatalogueProps {
  ShelvesView?: ComponentType<ShelvesProps>;
  /** Opens one skill's page, by its name. */
  onOpenSkill: (name: string) => void;
  /** Imports a skill from a file or a URL. */
  onImport: () => void;
  /** Creates a skill of the account's own. */
  onCreate: () => void;
}

/**
 * The Skills catalogue, as the settings dialog's Skills page: the account's import and create
 * actions on top, then the shelves. Where a press leads (a skill's page, import, create) is the
 * host's; the page itself is the same wherever it is drawn.
 */
export function SkillsCatalogue({
  onOpenSkill,
  onImport,
  onCreate,
  ShelvesView = Shelves,
}: SkillsCatalogueProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  /** What the catalogue is actually asked for: `search`, once typing has paused. */
  const [query, setQuery] = useState('');

  // Clearing the box answers at once; typing waits. A request per keystroke is
  // a page of covers per keystroke.
  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === '') {
      setQuery('');
      return;
    }
    const timer = setTimeout(() => setQuery(trimmed), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const catalogue = useSkillCataloguePages(query ? { query } : {});
  const installed = useInstalledSkills();
  const install = useInstallSkill();

  const installedIds = useMemo(
    () => new Set((installed.data ?? []).map((skill: InstalledSkill) => skill._id)),
    [installed.data],
  );

  const skills = useMemo(() => catalogue.data?.pages.flat() ?? [], [catalogue.data]);
  // An installed skill lives on the Installed shelf and nowhere else on this
  // screen: the same book twice is twice the covers for no information.
  const { official, community } = useMemo(() => {
    const indices = catalogueShelves(skills, [...installedIds]);
    return {
      official: indices.official.map((at) => skills[at]!),
      community: indices.community.map((at) => skills[at]!),
    };
  }, [skills, installedIds]);
  const installedShelf = useMemo(
    () => (installed.data ?? []).filter((skill) => matchesQuery(skill, query)),
    [installed.data, query],
  );

  const openSkill = useCallback((name: string) => onOpenSkill(name), [onOpenSkill]);
  const installSkill = useCallback((id: string) => install.mutate(id), [install]);
  const loadMore = useCallback(() => {
    if (catalogue.hasNextPage && !catalogue.isFetchingNextPage) void catalogue.fetchNextPage();
  }, [catalogue]);

  const groups = useMemo(
    () =>
      [
        {
          key: 'installed',
          title: t('skills.installed'),
          skills: installedShelf,
          paginated: false,
        },
        { key: 'official', title: t('skills.official'), skills: official, paginated: true },
        { key: 'community', title: t('skills.community'), skills: community, paginated: true },
      ].filter((group) => group.skills.length > 0),
    [t, installedShelf, official, community],
  );
  const nothingToShow = !groups.length;

  return (
    <>
      <View style={styles.actions}>
        <Button.Group accessibilityLabel={t('skills.import')}>
          <Button leadingIcon={RiDownloadLine} onPress={onImport}>
            {t('skills.import')}
          </Button>
        </Button.Group>
        <Button tone="action" size="md" leadingIcon={RiAddLine} onPress={onCreate}>
          {t('common.create')}
        </Button>
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={
              catalogue.isFetching && !catalogue.isLoading && !catalogue.isFetchingNextPage
            }
            onRefresh={() => {
              void catalogue.refetch();
              void installed.refetch();
            }}
          />
        }
      >
        <View style={styles.search}>
          <Muted>{t('skills.subtitle')}</Muted>
          <Search
            label={t('skills.searchPlaceholder')}
            value={search}
            onChangeText={setSearch}
            onClearText={() => setSearch('')}
          />
        </View>

        {catalogue.isLoading ? (
          <View style={styles.shelves}>
            <View style={styles.shelf}>
              <View style={styles.loadingTitle}>
                <Skeleton.Text />
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.loadingShelf}
              >
                {Array.from({ length: 4 }).map((_, index) => (
                  <Skeleton.Box key={index} width={BOOK_WIDTH} height={BOOK_WIDTH * 1.5} />
                ))}
              </ScrollView>
            </View>
          </View>
        ) : (
          <View style={styles.shelves}>
            <ShelvesView
              groups={groups}
              installedIds={installedIds}
              onPressSkill={openSkill}
              onInstall={installSkill}
              onEndReached={loadMore}
            />

            {/* A failed request is said out loud, with the way back. A blank
              catalogue after a search that errored reads as "no results". */}
            {catalogue.isError ? (
              <EmptyState
                variant="compact"
                title={t('skills.loadFailed')}
                action={{
                  label: t('common.tryAgain'),
                  onPress: () => void catalogue.refetch(),
                }}
              />
            ) : null}

            {/* An empty catalogue is a real state — a fresh database before the
              registry sync has run — and saying so beats a blank screen. */}
            {nothingToShow && !catalogue.isError ? (
              <EmptyState title={query ? t('skills.noResults') : t('skills.empty')} />
            ) : null}

            {/* The shelves ask for more as they are scrolled; this is the same
              request for anybody who would rather press than scroll. */}
            {catalogue.hasNextPage ? (
              <View style={styles.inset}>
                <Button
                  tone="neutral"
                  appearance="subtle"
                  size="sm"
                  loading={catalogue.isFetchingNextPage}
                  disabled={catalogue.isFetchingNextPage}
                  onPress={loadMore}
                >
                  {t('skills.loadMore')}
                </Button>
              </View>
            ) : null}
          </View>
        )}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  shelf: { gap: 8 },
  inset: { paddingHorizontal: 16 },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 16,
  },
  search: { gap: 12, paddingHorizontal: 16, paddingTop: 16 },
  shelves: { gap: 20, paddingTop: 20, paddingBottom: 32 },
  loadingTitle: { marginLeft: 16, width: 120, flexDirection: 'row' },
  loadingShelf: { gap: 10, paddingHorizontal: 16 },
});
