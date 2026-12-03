import { useSurfaceFill } from '@oxy.so/bloom/styles';
import { useColorTokens, useTheme } from '@oxy.so/bloom/theme';
import { useCallback, useMemo, useState } from 'react';
import {
  NativeModules,
  requireNativeComponent,
  useWindowDimensions,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';
import { useTranslation } from '@/shared/i18n/use-translation';
import type { Skill } from '@/features/skills/runtime/use-skills';
import { ShelfListFallback, type ShelvesProps } from './catalogue-shelf-fallback';
import { formatCoverDate } from './skill-cover-date';
import {
  computeCellColor,
  generateGrid,
  generatePalette,
  GRID_SIZE,
  hashSeed,
} from './skill-cover-palette';

interface Book {
  id: string;
  title: string;
  author: string;
  date: string;
  texture: string;
  installed: boolean;
  actionLabel: string;
}
interface Intent {
  action: 'open' | 'install' | 'more' | 'measure';
  height?: number;
  id: string;
}
interface NativeProps extends ViewProps {
  sections: { key: string; title: string; books: Book[]; paginated: boolean }[];
  dark: boolean;
  themeColors: string;
  onShelfAction(event: NativeSyntheticEvent<Intent>): void;
}
let registered: ReturnType<typeof requireNativeComponent<NativeProps>> | undefined;
const artwork = [new WeakMap<Skill, string>(), new WeakMap<Skill, string>()] as const;
function texture(skill: Skill, dark: boolean) {
  const cache = artwork[dark ? 1 : 0];
  const existing = cache.get(skill);
  if (existing) return existing;
  const hash = hashSeed(skill.name);
  const palette = generatePalette(hash, skill.color ?? undefined);
  const grid = generateGrid(hash, Math.ceil(GRID_SIZE * 1.5), GRID_SIZE);
  const packed = grid.map((cell) => computeCellColor(0, cell, palette, !dark).slice(1)).join('');
  cache.set(skill, packed);
  return packed;
}

export function Shelves(props: ShelvesProps) {
  if (!props.groups.length) return null;
  if (NativeModules.GemiesBloom?.catalogueShelfVersion !== 2)
    return <ShelfListFallback {...props} />;
  registered ??= requireNativeComponent<NativeProps>('GemiesSkillCatalogue');
  return <CompiledShelf {...props} NativeShelf={registered} />;
}

function CompiledShelf({
  NativeShelf,
  groups,
  installedIds,
  onPressSkill,
  onInstall,
  onEndReached,
}: ShelvesProps & { NativeShelf: NonNullable<typeof registered> }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const tokens = useColorTokens();
  const backing = useSurfaceFill();
  const themeColors = useMemo(() => JSON.stringify({ ...tokens, backing }), [tokens, backing]);
  const sections = useMemo(
    () =>
      groups.map(({ key, title, skills, paginated }) => ({
        key,
        title,
        paginated,
        books: skills.map((skill) => {
          const installed = installedIds.has(skill._id);
          return {
            id: skill._id,
            title: skill.displayName,
            author: skill.publisher ?? '',
            date: formatCoverDate(skill.updatedAt),
            texture: texture(skill, isDark),
            installed,
            actionLabel: t(
              installed ? 'pages.skills.installedSkill' : 'pages.skills.installSkill',
              {
                name: skill.displayName,
              },
            ),
          };
        }),
      })),
    [groups, installedIds, isDark, t],
  );
  const handle = useCallback(
    ({ nativeEvent }: NativeSyntheticEvent<Intent>) => {
      if (nativeEvent.action === 'measure') {
        if (nativeEvent.height && Number.isFinite(nativeEvent.height))
          setMeasuredHeight(nativeEvent.height);
        return;
      }
      if (nativeEvent.action === 'more') return onEndReached?.();
      const skill = groups
        .flatMap((group) => group.skills)
        .find((candidate) => candidate._id === nativeEvent.id);
      if (!skill) return;
      if (nativeEvent.action === 'open') onPressSkill(skill.name);
      if (nativeEvent.action === 'install' && !installedIds.has(skill._id)) onInstall(skill._id);
    },
    [groups, installedIds, onEndReached, onPressSkill, onInstall],
  );
  return (
    <NativeShelf
      sections={sections}
      dark={isDark}
      themeColors={themeColors}
      onShelfAction={handle}
      style={{
        width: '100%',
        height:
          measuredHeight ||
          (207 + Math.ceil(22 * fontScale)) * groups.length + 20 * (groups.length - 1),
      }}
    />
  );
}
