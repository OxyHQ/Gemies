import type { Node } from '@oxy.so/bloom-language/dom';
import type { ComponentType } from 'react';

export const SkillImportBody: ComponentType<{
  subtitle: string;
  action: string;
  importing: string;
  pending: boolean;
  hasSource: boolean;
  field(): Node;
  onImport(): void;
}>;
