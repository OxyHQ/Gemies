import type { ComponentType } from 'react';
import type { Node } from '@oxy.so/bloom-language/dom';

export declare const ChatLocation: ComponentType<{
  title: string;
  address: string;
  accessibilityLabel: string;
  mapHeight: number;
  titleColor: string;
  addressColor: string;
  markerColor: string;
  map(): Node;
  onOpen(): void;
  onHold?: () => void;
}>;
