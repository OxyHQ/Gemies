import { ScrollView, StyleSheet } from 'react-native';
import { LocalModelsSection } from '@/features/settings/ui/local-models-section';

/** The normal settings form; browser tests provide an isolated store and a simulated model server. */
export default function LocalModelsFixture() {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <LocalModelsSection />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { width: '100%', maxWidth: 620, alignSelf: 'center', padding: 20 },
});
