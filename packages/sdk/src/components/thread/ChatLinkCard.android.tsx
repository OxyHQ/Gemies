import {
  LinkPreviewMessage,
  useMessageMediaSource,
  type LinkPreviewMessageProps,
  type MessageLinkPresentation,
} from '@oxy.so/bloom/message-media';
import { useState } from 'react';
import {
  requireNativeComponent,
  UIManager,
  type ImageSourcePropType,
  type NativeSyntheticEvent,
  type ViewProps,
} from 'react-native';

interface NativeProps extends ViewProps {
  link: string;
  paint: string;
  onLinkContentSize(event: NativeSyntheticEvent<{ height: number }>): void;
}
type LinkView = ReturnType<typeof requireNativeComponent<NativeProps>>;
let nativeView: LinkView | null | undefined;

function httpImage(source: ImageSourcePropType | undefined) {
  // Sources with request headers, local assets or density variants belong to the app's image loader.
  if (!source || typeof source !== 'object' || !('uri' in source)) return undefined;
  return source.uri &&
    /^https?:\/\//i.test(source.uri) &&
    !source.headers &&
    !source.method &&
    !source.body &&
    !source.cache &&
    !source.scale
    ? source.uri
    : undefined;
}

function NativeBody({
  model,
  image,
  Host,
}: {
  model: MessageLinkPresentation;
  image?: string;
  Host: LinkView;
}) {
  const [height, setHeight] = useState(model.inline && image ? 56 : 20);
  const {
    site,
    heading,
    description,
    inline,
    coverRadius,
    accent,
    textColor,
    mutedColor,
    placeholderColor,
  } = model;
  return (
    <Host
      link={JSON.stringify({ site, heading, detail: description, inline, image, coverRadius })}
      paint={JSON.stringify({ accent, textColor, mutedColor, placeholderColor })}
      onLinkContentSize={({ nativeEvent }) => setHeight(nativeEvent.height)}
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, height }}
    />
  );
}

function CompiledLink({ Host, ...props }: LinkPreviewMessageProps & { Host: LinkView }) {
  const source = useMessageMediaSource(props.image, props.imageVariant);
  const image = httpImage(source);
  if (props.image && !image) return <LinkPreviewMessage {...props} />;
  return (
    <LinkPreviewMessage
      {...props}
      renderContent={(model) => <NativeBody model={model} image={image} Host={Host} />}
    />
  );
}

// The normal renderer owns its Fabric height on the first frame. The Compose host is under
// measurement in the dedicated native fixture before it can take over a scrolling conversation.
export { LinkPreviewMessage as ChatLinkCard };

export function PreviewChatLinkCard(props: LinkPreviewMessageProps) {
  if (nativeView === undefined) {
    nativeView =
      typeof useMessageMediaSource === 'function' &&
      UIManager.hasViewManagerConfig('GemiesChatLink')
        ? requireNativeComponent<NativeProps>('GemiesChatLink')
        : null;
  }
  return nativeView ? (
    <CompiledLink {...props} Host={nativeView} />
  ) : (
    <LinkPreviewMessage {...props} />
  );
}
