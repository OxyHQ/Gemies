import { createContext, type ComponentType } from 'react';
import type { ControlledFormProps } from './skill-import-fallback';

type SkillImportLoader = () => Promise<{ SkillImportDOM: ComponentType<ControlledFormProps> }>;
export const SkillImportSource = createContext<SkillImportLoader | null>(null);
