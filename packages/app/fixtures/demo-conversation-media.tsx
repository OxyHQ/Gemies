import { Card, CardTitle } from '@oxy.so/bloom/card';
import { ThreadCarousel } from '../../sdk/src/components/thread/ThreadCarousel';
import { ImageMessage } from '@oxy.so/bloom/message-media';
import {
  ZoomableMediaGallery,
  type GalleryImage,
  type ZoomableMediaGalleryHandle,
} from '@oxy.so/bloom/zoomable-media-gallery';
import { Asset } from 'expo-asset';
import { type RefObject, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

const cover = {
  source: require('../public/og-image.jpg'),
  en: 'Gemies cover illustration',
  es: 'Ilustración de portada de Gemies',
  aspectRatio: 1200 / 630,
};
const artwork = [
  { source: require('../assets/images/gemies-welcome.webp'), en: 'Characters', es: 'Personajes' },
  { source: require('../assets/icon-512.png'), en: 'App icon', es: 'Icono de la app' },
  {
    source: require('../public/agent-avatar-reference.png'),
    en: 'Avatar model',
    es: 'Modelo de avatar',
  },
  { source: require('../assets/logo.png'), en: 'Wordmark', es: 'Logotipo', aspectRatio: 403 / 190 },
  {
    source: require('../scripts/visual/baseline/welcome_390x844_dark_motion.png'),
    en: 'Welcome screen',
    es: 'Pantalla de bienvenida',
    aspectRatio: 390 / 844,
  },
  {
    source: require('../scripts/visual/baseline/ambient_1280x800_light_motion_t02400.png'),
    en: 'Ambient artwork',
    es: 'Fondo ambiental',
    aspectRatio: 1280 / 800,
  },
  {
    source: require('../assets/adaptive-icon-monochrome.png'),
    en: 'Monochrome icon',
    es: 'Icono monocromo',
  },
] as const;

export function useDemoConversationMedia(locale: string) {
  const language = locale.toLowerCase().split('-')[0] === 'es' ? 'es' : 'en';
  const gallery = useRef<ZoomableMediaGalleryHandle>(null);
  return useMemo(() => {
    const title = language === 'es' ? 'Recursos de Gemies' : 'Gemies artwork';
    const pages: GalleryImage[] = [cover, ...artwork].map((item) => ({
      uri: Asset.fromModule(item.source).uri,
      alt: item[language],
      aspectRatio: 'aspectRatio' in item ? item.aspectRatio : 1,
      shareUrl: null,
    }));
    const open = (index: number) => gallery.current?.open(pages, index);
    return {
      cover: <ArtworkCover label={cover[language]} gallery={gallery} onOpen={() => open(0)} />,
      rail: (
        <ThreadCarousel
          accessibilityLabel={title}
          testID="demo-conversation-carousel"
          cardWidth={160}
          slides={artwork.map((item, index) => ({
            key: item.en,
            content: (
              <Card
                clipContent
                elevation="none"
                accessibilityLabel={item[language]}
                onPress={() => open(index + 1)}
                testID={`demo-artwork-card-${index}`}
              >
                <Image
                  accessible={false}
                  source={item.source}
                  resizeMode="contain"
                  style={styles.thumbnail}
                />
                <CardTitle style={styles.title} numberOfLines={1}>
                  {item[language]}
                </CardTitle>
              </Card>
            ),
          }))}
        />
      ),
    };
  }, [language]);
}

function ArtworkCover({
  label,
  gallery,
  onOpen,
}: {
  label: string;
  gallery: RefObject<ZoomableMediaGalleryHandle | null>;
  onOpen: () => void;
}) {
  const [width, setWidth] = useState(0);
  return (
    <View
      style={styles.cover}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      testID="demo-conversation-media"
    >
      {width > 0 ? (
        <ImageMessage
          source={cover.source}
          aspectRatio={cover.aspectRatio}
          maxWidth={width}
          accessibilityLabel={label}
          onPress={onOpen}
          testID="demo-conversation-image"
        />
      ) : null}
      <ZoomableMediaGallery ref={gallery} />
    </View>
  );
}

const styles = StyleSheet.create({
  cover: {
    alignSelf: 'flex-start',
    width: '100%',
    maxWidth: 360,
    marginTop: 4,
    aspectRatio: cover.aspectRatio,
  },
  thumbnail: { width: '100%', height: 76, marginTop: 8 },
  title: { marginHorizontal: 12, marginVertical: 10 },
});
