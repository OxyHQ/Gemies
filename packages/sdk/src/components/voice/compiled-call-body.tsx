import type { ComponentType } from 'react';
import type { GemieCallBodyProps } from './call-body-props';

/** A host without a compiled call viewport uses the controls provided directly to CallScreen. */
export function getCallBody(): ComponentType<GemieCallBodyProps> | null {
  return null;
}
