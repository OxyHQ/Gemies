import { LinkPreviewMessage, type LinkPreviewMessageProps } from '@oxy.so/bloom/message-media';
import { useTheme } from '@oxy.so/bloom/theme';
import { type ReactNode, useState } from 'react';
import { NativeModules, StyleSheet, View } from 'react-native';
import { getGemiesBloomHost, type IslandComponent } from '../bloom-island';

// The SDK can run with an older media package that renders its own body. These are
// the fields the compiled body consumes from the optional renderer on newer packages.
interface LinkBody {
  site?: string;
  heading: string;
  description?: string;
  textColor: string;
  mutedColor: string;
  accent: string;
  inline: boolean;
  cover: ReactNode;
}

export function CompiledChatLinkCard(props: LinkPreviewMessageProps) {
  const Island =
    NativeModules.GemieChatAttachments?.linkVersion === 1 &&
    getGemiesBloomHost({ measureContent: true, hostContentSlots: true });
  if (!Island) return <LinkPreviewMessage {...props} />;
  const content = {
    ...props,
    renderContent: (model: LinkBody) => <Body model={model} Island={Island} />,
  };
  return <LinkPreviewMessage {...content} />;
}

function Body({ model, Island }: { model: LinkBody; Island: IslandComponent }) {
  const { isDark } = useTheme();
  const [height, setHeight] = useState(model.cover && model.inline ? 56 : 0);
  const {
    site = '',
    heading,
    description = '',
    textColor,
    mutedColor,
    accent,
    inline,
    cover,
  } = model;
  return (
    <Island
      island="MessageLinkContent"
      testID="compiled-link"
      collapsable={false}
      hostContentSlots
      measureContent
      accessibilityElementsHidden
      pointerEvents="none"
      themeScheme={isDark ? 'dark' : 'light'}
      props={JSON.stringify({
        site,
        heading,
        detail: description,
        textColor,
        mutedColor,
        accent,
        hasCover: Boolean(cover),
        inline,
      })}
      style={[styles.body, { height }]}
      onIslandContentSizeChange={({ nativeEvent }) => {
        if (nativeEvent.width > 0 && Number.isFinite(nativeEvent.height) && nativeEvent.height > 0)
          setHeight(nativeEvent.height);
      }}
    >
      {cover ? (
        <View collapsable={false} style={[styles.cover, inline ? styles.inline : styles.large]}>
          {cover}
        </View>
      ) : null}
    </Island>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  cover: { position: 'absolute', left: 0, top: 0 },
  inline: { width: 56, height: 56 },
  large: { width: '100%', aspectRatio: 1 / 0.52 },
});
