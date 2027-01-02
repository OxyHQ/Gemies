import { type ComponentProps, Suspense, useEffect, useState } from 'react';
import { type AskSheetComponent, createAskProvider } from './GemieAskCore';

type SheetModule = { GemieAskSheet: AskSheetComponent };
interface SheetSource {
  ready?: SheetModule;
  preload: () => Promise<SheetModule>;
}

function DeferredSheet({
  source,
  ...props
}: ComponentProps<AskSheetComponent> & { source: SheetSource }) {
  const [result, setResult] = useState<SheetModule | { error: unknown } | undefined>(
    () => source.ready,
  );
  useEffect(() => {
    if (result) return;
    let mounted = true;
    void source.preload().then(
      (module) => {
        if (mounted) setResult(module);
      },
      (error: unknown) => {
        if (mounted) setResult({ error });
      },
    );
    return () => {
      mounted = false;
    };
  }, [source, result]);

  if (!result) return null;
  if ('error' in result) throw result.error;
  const { GemieAskSheet } = result;
  return (
    <Suspense fallback={null}>
      <GemieAskSheet {...props} />
    </Suspense>
  );
}

/**
 * Resolve the chunk before rendering the sheet. Mounting React.lazy behind a new null
 * fallback on the first press makes React 19 throttle the reveal, even for a local chunk.
 * Only code is shared between providers. The pending opening, ref and account stay in Core.
 */
export function createLazyAskProvider(load: () => Promise<SheetModule>) {
  let pending: Promise<SheetModule> | undefined;
  const source: SheetSource = {
    preload() {
      pending ??= load().then(
        (module) => {
          source.ready = module;
          return module;
        },
        (error: unknown) => {
          // A failed speculative fetch must not prevent a later press from trying again.
          pending = undefined;
          throw error;
        },
      );
      return pending;
    },
  };
  return createAskProvider((props) => <DeferredSheet {...props} source={source} />, source.preload);
}
