import type { Node } from '@oxy.so/bloom-language/dom';
import type { ComponentType } from 'react';
import type { GemieCallBodyProps } from './call-body-props';

export const CallStage: ComponentType<Omit<GemieCallBodyProps, 'controls'> & {
  short: boolean;
  controls(): Node;
}>;
