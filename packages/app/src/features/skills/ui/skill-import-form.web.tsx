import { SkillWebViewsSource } from './skill-web-views-source';
import { type ComponentType, useContext, useEffect, useRef, useState } from 'react';
import { SkillImportFallback, type ControlledFormProps } from './skill-import-fallback';
import type { SkillImportFormProps } from './skill-import-props';

export function SkillImportForm(props: SkillImportFormProps) {
  const load = useContext(SkillWebViewsSource);
  const host = useRef<HTMLDivElement>(null);
  const [source, onChangeSource] = useState('');
  const [Surface, setSurface] = useState<ComponentType<ControlledFormProps>>(
    () => SkillImportFallback,
  );
  useEffect(() => {
    const element = host.current;
    if (!element || !load) return;
    let mounted = true;
    void load().then(
      ({ SkillImportDOM }) => {
        // Preserve an active keyboard session if the payload arrives after the person starts typing.
        if (mounted && !element.contains(element.ownerDocument.activeElement)) {
          setSurface(() => SkillImportDOM);
        }
      },
      () => {},
    );
    return () => {
      mounted = false;
    };
  }, [load]);
  return (
    <div
      ref={host}
      style={{
        width: '100%',
        maxWidth: 768,
        minHeight: 0,
        height: '100%',
        alignSelf: 'center',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <Surface {...props} source={source} onChangeSource={onChangeSource} />
    </div>
  );
}
