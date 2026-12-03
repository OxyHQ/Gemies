import { $react } from '@oxy.so/bloom-language/dom';
import { $reactView } from '@oxy.so/bloom-language/dom/react';
import {
  LinkPreviewMessage,
  type LinkPreviewMessageProps,
  type MessageLinkPresentation,
} from '@oxy.so/bloom/message-media';
import type { ReactNode } from 'react';
import { MessageLinkContent } from './ChatLinkDOM.generated';

const Body = $reactView(MessageLinkContent);
const Cover = ({ cover }: { cover: ReactNode }) => cover;

function renderContent(model: MessageLinkPresentation) {
  return (
    <Body
      site={model.site ?? ''}
      heading={model.heading}
      detail={model.description ?? ''}
      accent={model.accent}
      textColor={model.textColor}
      mutedColor={model.mutedColor}
      hasCover={!!model.cover}
      inline={model.inline}
      cover={() => $react(Cover, () => ({ cover: model.cover }))}
    />
  );
}

export function ChatLink(props: LinkPreviewMessageProps) {
  return <LinkPreviewMessage {...props} renderContent={renderContent} />;
}
