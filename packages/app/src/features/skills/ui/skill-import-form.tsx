import { useState } from 'react';
import { SkillImportFallback } from './skill-import-fallback';
import type { SkillImportFormProps } from './skill-import-props';

export function SkillImportForm(props: SkillImportFormProps) {
  const [source, onChangeSource] = useState('');
  return <SkillImportFallback {...props} source={source} onChangeSource={onChangeSource} />;
}
