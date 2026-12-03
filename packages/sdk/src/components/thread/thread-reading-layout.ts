import type { ViewStyle } from 'react-native';

// The transcript's reading measure includes a gutter on either side. Its scroller can be wider.
const READING_WIDTH = 768;
const GUTTER = 16;
export const threadReadingColumn = {
  width: '100%',
  maxWidth: READING_WIDTH,
  alignSelf: 'center',
  paddingHorizontal: GUTTER,
} satisfies ViewStyle;

export const threadReadingInset = (panelWidth: number) =>
  GUTTER + Math.max(0, (panelWidth - READING_WIDTH) / 2);
