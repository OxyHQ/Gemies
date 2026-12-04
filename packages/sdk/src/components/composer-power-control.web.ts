import { createElement, type CSSProperties, type MouseEvent } from 'react';
import { ComposerPowerControl } from './ComposerPowerDOM.generated';
import type { ComposerPowerProps } from './composer-power-control';

const controlStyle: CSSProperties = {
  display: 'inline-flex',
  flexShrink: 1,
  minWidth: 0,
  maxWidth: '100%',
  alignItems: 'center',
};

function preserveEditor(event: MouseEvent) {
  const editor = event.currentTarget.ownerDocument.activeElement;
  if (editor?.matches('textarea,input,[contenteditable=true]')) event.preventDefault();
}

function WebPowerControl(props: ComposerPowerProps) {
  return createElement(
    'span',
    { onMouseDown: preserveEditor, style: controlStyle },
    createElement(ComposerPowerControl, props),
  );
}

export const getComposerPowerControl = () => WebPowerControl;
