import { $react } from '@oxy.so/bloom-language/dom';
import { createContext, useContext, type ReactNode } from 'react';
import { useTranslation } from '@/shared/i18n/use-translation';
import {
  BOOK_WIDTH,
  BookCover,
  ShelfFallback,
  type ShelfProps,
  type BookProps,
  type FrameProps,
} from './catalogue-shelf-fallback';
import { SkillShelf } from './SkillShelfDOM.generated';
import { SkillBook } from './SkillBookDOM.generated';

const ViewportContext = createContext<ReactNode>(null);
function Viewport() {
  return useContext(ViewportContext);
}
const viewport = () => $react(Viewport, () => ({}));

function Frame({ title, children }: FrameProps) {
  return (
    <ViewportContext.Provider value={children}>
      <SkillShelf title={title} viewport={viewport} />
    </ViewportContext.Provider>
  );
}

const CoverContext = createContext<BookProps | null>(null);
function Cover() {
  const props = useContext(CoverContext);
  return props && <BookCover skill={props.skill} onPress={props.onPress} />;
}
const cover = () => $react(Cover, () => ({}));

function Book(props: BookProps) {
  const { t } = useTranslation();
  const { skill, installed, onInstall } = props;
  return (
    <CoverContext.Provider value={props}>
      <SkillBook
        width={BOOK_WIDTH}
        installed={installed}
        cover={cover}
        onInstall={onInstall}
        actionLabel={t(installed ? 'pages.skills.installedSkill' : 'pages.skills.installSkill', {
          name: skill.displayName,
        })}
      />
    </CoverContext.Provider>
  );
}

export function CatalogueShelfDOM(props: ShelfProps) {
  return <ShelfFallback {...props} Frame={Frame} Book={Book} />;
}
