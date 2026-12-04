import type { ReactNode } from 'react';
import { Platform } from 'react-native';
import { AiChatContainer } from '@oxy.so/bloom/ai-chat';
import { toElement } from '@oxy.so/bloom-language/core';
import { DestinationSearch } from './DestinationSearchView.generated';
import { ShellTopToolbar } from './page-chrome';

interface SearchDestinationProps {
  title: string;
  searchLabel: string;
  query: string;
  onQueryChange: (value: string) => void;
  actions?: ReactNode;
  children: ReactNode;
}

/** A searchable destination owns one list and places its native field in the chat input slot. */
export function SearchDestination({
  title,
  searchLabel,
  query,
  onQueryChange,
  actions,
  children,
}: SearchDestinationProps) {
  const field =
    Platform.OS === 'web'
      ? undefined
      : toElement(DestinationSearch({ query: [query, onQueryChange], searchLabel }));
  return (
    <AiChatContainer
      scroll="content"
      topToolbarPlacement="inset"
      composerPlacement={Platform.OS === 'web' ? 'inset' : 'overlay'}
      topToolbar={<ShellTopToolbar title={title} actions={actions} />}
      composer={field}
      composerKeyboard="follow"
    >
      {children}
    </AiChatContainer>
  );
}
