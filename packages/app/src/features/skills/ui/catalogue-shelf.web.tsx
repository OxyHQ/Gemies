import { useContext, useEffect, useRef, useState, type ComponentType } from 'react';
import { SkillWebViewsSource } from './skill-web-views-source';
import {
  ShelfFallback,
  ShelfListFallback,
  type ShelfProps,
  type ShelvesProps,
} from './catalogue-shelf-fallback';

function Shelf(props: ShelfProps) {
  return props.skills.length > 0 ? <WebShelf {...props} /> : null;
}

function WebShelf(props: ShelfProps) {
  const load = useContext(SkillWebViewsSource);
  const engaged = useRef(false);
  const [Surface, setSurface] = useState<ComponentType<ShelfProps>>(() => ShelfFallback);
  useEffect(() => {
    if (!load) return;
    let live = true;
    void load().then(
      ({ CatalogueShelfDOM }) => {
        // Retain a shelf that someone already scrolled or focused while the shared chunk loaded.
        if (live && !engaged.current) setSurface(() => CatalogueShelfDOM);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [load]);
  const keepViewport = () => {
    engaged.current = true;
  };
  return (
    <div
      style={{ width: '100%' }}
      onPointerDownCapture={keepViewport}
      onFocusCapture={keepViewport}
      onWheelCapture={keepViewport}
    >
      <Surface {...props} />
    </div>
  );
}

export function Shelves(props: ShelvesProps) {
  return <ShelfListFallback {...props} Row={Shelf} />;
}
