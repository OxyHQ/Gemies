import { useTranslation } from '@/shared/i18n/use-translation';
import { WebLink } from '@/shared/ui/web-link';
import {
  MENTION_NAME,
  MENTION_URL,
  OXY_HEALTH_PRIVACY_URL,
  OXY_PRIVACY_URL,
  OXY_TERMS_URL,
  OXY_URL,
  SOURCE_CODE_URL,
} from '@/shared/platform/oxy-links';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { Platform, View } from 'react-native';

/**
 * Who makes Gemies, and the legal and source links: what the signed-out home of `gemies.ai` ends
 * in, as the HTML without the app does (`worker/preview.js`). A web page's footer, so nothing on
 * native.
 */
export function SiteFooter() {
  const styles = useStyles();
  const { t } = useTranslation();
  if (Platform.OS !== 'web') return null;
  return (
    <View role="contentinfo" style={styles.footer}>
      <Text style={styles.text}>
        {t('gemies.footer.madeBy')}{' '}
        <WebLink url={OXY_URL} style={styles.text}>
          Oxy
        </WebLink>
        .
      </Text>
      <View style={styles.links}>
        <WebLink url={MENTION_URL} style={styles.text}>
          {MENTION_NAME}
        </WebLink>
        <WebLink url={OXY_PRIVACY_URL} style={styles.text}>
          {t('gemies.footer.privacy')}
        </WebLink>
        <WebLink url={OXY_HEALTH_PRIVACY_URL} style={styles.text}>
          {t('gemies.footer.healthPrivacy')}
        </WebLink>
        <WebLink url={OXY_TERMS_URL} style={styles.text}>
          {t('gemies.footer.terms')}
        </WebLink>
        <WebLink url={SOURCE_CODE_URL} style={styles.text}>
          {t('gemies.footer.sourceCode')}
        </WebLink>
      </View>
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  footer: { alignItems: 'center', gap: 4, paddingHorizontal: 24, paddingBottom: 16 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 16 },
  text: { fontSize: 13, lineHeight: 20, textAlign: 'center', color: t.mutedForeground },
}));
