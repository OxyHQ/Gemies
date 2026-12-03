import type { ReactNode } from 'react';
export { CallModal as CallPresentation } from './CallModal';

/** Native calls use their full-screen platform presentation. */
export function CallPane({ children }: { children: ReactNode }) {
  return children;
}
