import { Muted } from '@oxy.so/bloom/typography';
import { StyleSheet, View } from 'react-native';
import type { AskedQuestion } from '../lib/questions';

/** The record is also readable on native, during server rendering and offline. */
export function AskedQuestions({ questions }: { questions: AskedQuestion[] }) {
  return (
    <View style={styles.lines}>
      {questions.map((item, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: Model questions retain their position and may repeat.
        <Muted key={index}>{item.question}</Muted>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({ lines: { marginVertical: 8, gap: 4 } });
