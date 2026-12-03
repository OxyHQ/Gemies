import { useNetworkStatus } from '@oxy.so/bloom/connection-status';
import { Text } from '@oxy.so/bloom/typography';
import { useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { NavigationOriginContext } from '@/shared/platform/navigation-origin';
import { useTranslation } from '@/shared/i18n/use-translation';
import { useColorScheme } from '@/shared/platform/useColorScheme';

/** The notice occupies its own row. The navigator keeps its identity, focus and keyboard. */
export function ConnectionFrame({ children }: PropsWithChildren) {
  const { online } = useNetworkStatus();
  const [noticeHeight, setNoticeHeight] = useState(0);
  const [sawOutage, setSawOutage] = useState(false);
  const insets = useContext(SafeAreaInsetsContext);
  const { t } = useTranslation();
  const { colors } = useColorScheme();
  useEffect(() => {
    if (!online) {
      setSawOutage(true);
      return;
    }
    if (!sawOutage) return;
    const timer = setTimeout(() => setSawOutage(false), 2500);
    return () => clearTimeout(timer);
  }, [online, sawOutage]);
  const visible = !online || sawOutage;
  // The notice consumes the physical top inset. A floating header inside the navigator
  // should then measure from the notice's lower edge, including after rotation.
  const contentInsets = useMemo(
    () => (visible && insets ? { ...insets, top: 0 } : insets),
    [insets, visible],
  );
  return (
    <View style={styles.frame}>
      {visible && (
        <View
          pointerEvents="none"
          onLayout={({ nativeEvent }) => setNoticeHeight(nativeEvent.layout.height)}
          style={[
            styles.notice,
            {
              backgroundColor: colors.muted,
              paddingTop: (insets?.top ?? 0) + 4,
              paddingLeft: insets?.left,
              paddingRight: insets?.right,
            },
          ]}
        >
          <Text
            variant="caption-1-medium"
            role="status"
            accessibilityLiveRegion="polite"
            style={{ color: colors.foreground }}
          >
            {t(online ? 'common.backOnline' : 'common.offline')}
          </Text>
        </View>
      )}
      <SafeAreaInsetsContext.Provider value={contentInsets}>
        <NavigationOriginContext.Provider value={visible ? noticeHeight : 0}>
          {children}
        </NavigationOriginContext.Provider>
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, minHeight: 0 },
  notice: { flexShrink: 0, alignItems: 'center', paddingBottom: 4 },
});
