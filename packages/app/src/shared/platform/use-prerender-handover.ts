import { useLayoutEffect } from 'react';
import { Platform } from 'react-native';

/**
 * Takes away the HTML the Worker wrote before the app was there (`worker/preview.js`), once the app
 * has its own to show in its place. Two frames on, so that what the app draws has been laid out and
 * measured: the block goes in the frame the same words are already painted behind it.
 */
export function usePrerenderHandover(ready: boolean): void {
  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !ready) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => document.getElementById('preview')?.remove());
    });
    return () => cancelAnimationFrame(frame);
  }, [ready]);
}
