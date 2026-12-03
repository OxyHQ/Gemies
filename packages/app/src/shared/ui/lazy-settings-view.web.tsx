import { Suspense, use, useContext, type Context, type ReactElement } from 'react';
import type { ComposedView } from '@oxy.so/bloom-language';
import { toElement } from '@oxy.so/bloom-language/core';
import { SettingsRowsSkeleton, type SettingsControlShape } from './skeletons/settings-skeleton';

/** Each feature supplies its own typed views from the shell's shared, on-demand bundle. */
export function lazySettingsViews<Views>(source: Context<(() => Promise<Views>) | null>) {
  return function view<P extends object>(
    select: (views: Views) => (props: P) => ComposedView,
    control: SettingsControlShape,
  ) {
    function Form(props: P) {
      const load = useContext(source);
      if (!load) throw new Error('BloomWebViews must provide the compiled forms');
      const view = select(use(load()));
      return toElement(view(props));
    }
    return (props: P): ReactElement => (
      <Suspense fallback={<SettingsRowsSkeleton control={control} />}>
        <Form {...props} />
      </Suspense>
    );
  };
}
