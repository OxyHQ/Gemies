import { Questionnaire, type QuestionnaireAnswers } from '@oxy.so/bloom/questionnaire';
import { Muted } from '@oxy.so/bloom/typography';
import { type Ref, useId } from 'react';
import { View, StyleSheet } from 'react-native';
import { type QuestionCardHandle, useQuestionKeyboard } from '../hooks/useQuestionKeyboard';
import { type AskedQuestion, formatAnswers } from '../lib/questions';

interface QuestionCardProps {
  questions: AskedQuestion[];
  /** Sends the answers as the person's next message. */
  onSubmit: (message: string) => void;
  /** Shows the corner dismiss; typing a reply in the composer answers just as well. */
  onDismiss?: () => void;
  /** Take the focus when the card appears and nothing else holds it. Default `false`. */
  autoFocus?: boolean;
  /** The keyboard answered or dismissed the card: move the focus on, to the composer. */
  onReturnFocus?: () => void;
  /** Lets a host move the keyboard into the card. */
  ref?: Ref<QuestionCardHandle>;
}

/** Ids are positions: the questions are the model's, and carry none. */
const idOf = (index: number) => `q${index}`;

/**
 * The questions Alia asked, as Bloom's `Questionnaire`. Give it to the composer's `question`
 * slot while the person can still answer: it docks above the composer, where they are about
 * to type, rather than sitting in the thread. On web it is answered by keyboard too
 * (`useQuestionKeyboard`).
 */
export function QuestionCard({
  questions,
  onSubmit,
  onDismiss,
  autoFocus = false,
  onReturnFocus,
  ref,
}: QuestionCardProps) {
  const testID = `question-card-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const { rootRef, leave, dismiss } = useQuestionKeyboard({
    testID,
    autoFocus,
    onDismiss,
    onReturnFocus,
    ref,
  });
  const complete = (answers: QuestionnaireAnswers) => {
    leave();
    onSubmit(
      formatAnswers(
        questions,
        questions.map((_, i) => ({
          picked: (answers[idOf(i)]?.values ?? []).map(Number),
          other: answers[idOf(i)]?.other,
        })),
      ),
    );
  };

  return (
    <View ref={rootRef}>
      <Questionnaire
        testID={testID}
        questions={questions.map((q, i) => ({
          id: idOf(i),
          question: q.question,
          select: q.multiSelect ? 'multiple' : 'single',
          other: true,
          options: q.options.map((option, index) => ({
            value: String(index),
            label: option.label,
            description: option.description,
          })),
        }))}
        onComplete={complete}
        onDismiss={onDismiss ? dismiss : undefined}
      />
    </View>
  );
}

/** The questions Alia asked, as plain lines: the thread's record of them once they are answered. */
export function AskedQuestions({ questions }: { questions: AskedQuestion[] }) {
  return (
    <View style={styles.questions}>
      {questions.map((q, i) => (
        // The model's questions never reorder: the position is the identity.
        // biome-ignore lint/suspicious/noArrayIndexKey: see above
        <Muted key={i}>{q.question}</Muted>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  questions: { marginVertical: 8, gap: 4 },
});
