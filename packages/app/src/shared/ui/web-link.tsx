import { createTokenStyles } from '@oxy.so/bloom/theme';
import { Text } from '@oxy.so/bloom/typography';
import type { StyleProp, TextStyle } from 'react-native';

/** A real anchor, for the parts of the app that are a web page. Web only. */
export function WebLink({
  url,
  style,
  children,
}: {
  url: string;
  style?: StyleProp<TextStyle>;
  children: string;
}) {
  const styles = useStyles();
  // `href` makes react-native-web draw an `<a>`.
  return (
    <Text {...{ href: url }} accessibilityRole="link" style={[style, styles.link]}>
      {children}
    </Text>
  );
}

const useStyles = createTokenStyles(() => ({
  link: { textDecorationLine: 'underline' },
}));
