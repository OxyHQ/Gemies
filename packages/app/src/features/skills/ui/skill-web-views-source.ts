import { createContext, type ComponentType } from 'react';
import type { ControlledFormProps } from './skill-import-fallback';

import type { ShelfProps } from './catalogue-shelf-fallback';

type SkillWebViewsLoader = () => Promise<{
  SkillImportDOM: ComponentType<ControlledFormProps>;
  CatalogueShelfDOM: ComponentType<ShelfProps>;
}>;
export const SkillWebViewsSource = createContext<SkillWebViewsLoader | null>(null);
