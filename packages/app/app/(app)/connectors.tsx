import { useTranslation } from '@/shared/i18n/use-translation';
import { GemieConnectorsStore } from '@gemies/sdk/connectors';
import { Muted } from '@oxy.so/bloom/typography';
import { ScrollView, StyleSheet } from 'react-native';

/**
 * The connectors store: every provider's MCP server the person can connect, and their own by URL.
 * Plain content on the layout's surface, which draws the page and the "Connectors" crumb. What the
 * person connected is managed in Settings › Connected; the store and that list are the SDK's
 * (`@gemies/sdk/connectors`), the same ones the Alia app draws.
 *
 * The catalogue is public, so a visitor who is not signed in browses it. Nothing here opens the
 * sign-in by itself: it opens only when the visitor chooses "Sign in to connect".
 */
export default function ConnectorsScreen() {
  const { t } = useTranslation();

  return (
    <ScrollView style={styles.fill} contentContainerStyle={styles.content}>
      <Muted>{t('gemie.connectors.store.description')}</Muted>
      <GemieConnectorsStore nativeScheme="gemies" t={t} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fill: { flexGrow: 1, flexShrink: 1, flexBasis: '0%' },
  content: { gap: 16, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 24 },
});
