import { useTranslation } from '@/shared/i18n/use-translation';
import {
  OXY_PRIVACY_URL,
  OXY_TERMS_URL,
  OXY_URL,
  SOURCE_CODE_URL,
} from '@/shared/platform/oxy-links';
import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import { Platform, View } from 'react-native';

function FooterLink({ url, children }: { url: string; children: string }) {
  const styles = useStyles();
  // `href` makes react-native-web draw a real anchor.
  return (
    <Text {...{ href: url }} accessibilityRole="link" style={[styles.text, styles.link]}>
      {children}
    </Text>
  );
}

/**
 * Who makes Gemies, and the legal and source links: what the signed-out home of `gemies.ai` ends
 * in, as the HTML before the app does (`worker/preview.js`). A web page's footer, so nothing on
 * native.
 */
export function SiteFooter() {
  const styles = useStyles();
  const { t } = useTranslation();
  if (Platform.OS !== 'web') return null;
  return (
    <View role="contentinfo" style={styles.footer}>
      <Text style={styles.text}>
        {t('gemies.footer.madeBy')} <FooterLink url={OXY_URL}>Oxy</FooterLink>.
      </Text>
      <View style={styles.links}>
        <FooterLink url={OXY_PRIVACY_URL}>{t('gemies.footer.privacy')}</FooterLink>
        <FooterLink url={OXY_TERMS_URL}>{t('gemies.footer.terms')}</FooterLink>
        <FooterLink url={SOURCE_CODE_URL}>{t('gemies.footer.sourceCode')}</FooterLink>
      </View>
    </View>
  );
}

const useStyles = createTokenStyles((t) => ({
  footer: { alignItems: 'center', gap: 4, paddingHorizontal: 24, paddingBottom: 16 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 16 },
  text: { fontSize: 13, lineHeight: 20, textAlign: 'center', color: t.mutedForeground },
  link: { textDecorationLine: 'underline' },
}));
