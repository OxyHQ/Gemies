import { gemiesHomeSections, type Block } from '@/shared/content/gemies-home';
import { useTranslation } from '@/shared/i18n/use-translation';
import { WebLink } from '@/shared/ui/web-link';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { fontFamilyStyle, Text } from '@oxy.so/bloom/typography';
import { Platform, View } from 'react-native';

/**
 * What the signed-out home of `gemies.ai` says below its intro, the same content the Worker writes
 * for readers without the app (`shared/content/gemies-home.ts`). A web page's text, so nothing on
 * native.
 */
export function GemiesHomeSections() {
  const styles = useStyles();
  const { t } = useTranslation();
  if (Platform.OS !== 'web') return null;

  const block = (content: Block, key: number) =>
    content.kind === 'paragraph' ? (
      <Text key={key} style={styles.text}>
        {content.segments.map((segment) =>
          typeof segment === 'string' ? (
            segment
          ) : (
            <WebLink key={segment.href} url={segment.href} style={styles.text}>
              {segment.text}
            </WebLink>
          ),
        )}
      </Text>
    ) : (
      <View key={key} role="list" style={styles.list}>
        {content.items.map((item) => (
          <View key={item.label} role="listitem">
            <Text style={styles.text}>
              <Text style={[styles.text, styles.strong]}>{item.label}</Text>: {item.description}
            </Text>
          </View>
        ))}
      </View>
    );

  return (
    <View style={styles.column}>
      {gemiesHomeSections(t).map((section) => (
        <View key={section.question} style={styles.section}>
          <Text role="heading" aria-level={2} style={styles.question}>
            {section.question}
          </Text>
          {section.blocks.map(block)}
        </View>
      ))}
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  column: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingBottom: 24,
  },
  section: { gap: 16, paddingTop: 32 },
  question: {
    ...fontFamilyStyle('display'),
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600',
    color: t.foreground,
  },
  list: { gap: 4 },
  text: { fontSize: 16, lineHeight: 26, color: t.foreground },
  strong: { fontWeight: '600' },
}));
