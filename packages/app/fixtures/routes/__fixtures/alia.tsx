import { Stack } from 'expo-router';
import { renderAliaWelcome } from '@/features/chat/ui/alia-welcome';
import { ChatLabelsProvider } from '@/features/chat/ui/chat-labels-provider';
import { useTranslation } from '@/shared/i18n/use-translation';
import { AliaAskButton, type AliaButtonSuggestion } from '@gemies/sdk/ask';
import { AmbientField, GemieVoiceButton, useVoiceLauncher } from '@gemies/sdk';
import type { BottomSheetRef } from '@oxy.so/bloom/bottom-sheet';
import { Button } from '@oxy.so/bloom/button';
import { RiMoonLine } from '@oxy.so/bloom/icons/RiMoonLine';
import { RiSunLine } from '@oxy.so/bloom/icons/RiSunLine';
import { TopToolbar } from '@oxy.so/bloom/top-toolbar';
import {
  SegmentedControl,
  SegmentedControlItem,
  SegmentedControlItemText,
} from '@oxy.so/bloom/segmented-control';
import { BREAKPOINTS } from '@oxy.so/bloom/styles';
import { BloomColorScope, useTheme } from '@oxy.so/bloom/theme';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import {
  AliaSheetSurface,
  type GemieSheetOrigin,
} from '../../../../sdk/src/components/AliaSheetSurface';
import { AliaSheetTopToolbar } from '../../../../sdk/src/components/AliaSheetTopToolbar';
import { useAliaVoicePresentation } from '../../../../sdk/src/hooks/useAliaVoicePresentation';
import {
  DemoContextPicker,
  useDemoContextSuggestions,
  type DemoContext,
} from '../../demo-alia-context';
import { DemoAliaVoiceControls, useDemoVoiceActivity } from '../../demo-alia-voice';
import { NewChatPreview, usePreviewChat } from '../../new-chat-preview';

const prompts = {
  es: {
    home: ['Muéstrame mis notas', 'Ayúdame a planificar la semana'],
    weekend: ['¿Qué hacemos si llueve?', 'Sugiéreme otro paseo'],
    thread: ['Resume esta conversación', '¿Por dónde sigo?'],
  },
  en: {
    home: ['Show me my notes', 'Help me plan my week'],
    weekend: ['What can we do if it rains?', 'Suggest another walk'],
    thread: ['Summarize this conversation', 'What should I do next?'],
  },
} as const;

export default function AliaFixture() {
  const { isDark } = useTheme();
  const [mode, setMode] = useState<'light' | 'dark'>();
  const toggleTheme = () =>
    setMode((current) => ((current ?? (isDark ? 'dark' : 'light')) === 'dark' ? 'light' : 'dark'));
  return (
    <ChatLabelsProvider>
      <Stack.Screen options={{ headerShown: false }} />
      <BloomColorScope mode={mode} asChild>
        <View style={styles.stage}>
          <AliaPreview onToggleTheme={toggleTheme} />
        </View>
      </BloomColorScope>
    </ChatLabelsProvider>
  );
}

function AliaPreview({ onToggleTheme }: { onToggleTheme: () => void }) {
  const { t, locale } = useTranslation();
  const { colors, isDark } = useTheme();
  const { width } = useWindowDimensions();
  const spanish = locale.startsWith('es');
  const [demoContext, setDemoContext] = useState<DemoContext>('gemies');
  const suggestions = useDemoContextSuggestions(spanish);
  const [voiceCaptionMotion, setVoiceCaptionMotion] = useState<'continuous' | 'paced'>('paced');
  const detached = width >= BREAKPOINTS.md;
  const sheet = useRef<BottomSheetRef>(null);
  const {
    origin,
    setOrigin,
    minimized,
    setMinimized,
    reportVoice,
    voice: aliaVoice,
  } = useAliaVoicePresentation();
  const chat = usePreviewChat(locale, '', 'alia-preview-reload-v1');
  const dismiss = useCallback(() => sheet.current?.dismiss(), []);
  const voice = useVoiceLauncher({
    conversationId: chat.id ?? 'alia-preview-draft',
    locale,
    onCallEnded: dismiss,
  });
  const canRefresh = (!origin || minimized) && !voice.isActive && !chat.draft;
  const { agentState, speaker, waveAmplitude, caption, muted, toggleMute } = useDemoVoiceActivity(
    voice.isActive,
    locale,
  );
  const context = !chat.current
    ? 'home'
    : chat.current.id === 'demo-weekend'
      ? 'weekend'
      : 'thread';
  useEffect(() => {
    reportVoice(voice.isActive ? { agentState, speaker, waveAmplitude, caption } : null);
  }, [voice.isActive, agentState, speaker, waveAmplitude, caption, reportVoice]);
  const show = (from: GemieSheetOrigin, suggestion?: AliaButtonSuggestion) => {
    const text = suggestion?.draft ?? suggestion?.text;
    if (text?.trim() && !voice.isActive) chat.appendDraft(text);
    setOrigin(from);
    setMinimized(false);
    sheet.current?.present();
  };
  const label = spanish ? 'Preguntar a Alia' : 'Ask Alia';
  const resumeVoiceLabel = spanish ? 'Retomar la voz de Alia' : 'Resume Alia voice';

  return (
    <View
      nativeID={canRefresh ? 'alia-preview-idle' : undefined}
      style={[styles.stage, { backgroundColor: colors.background }]}
    >
      <TopToolbar
        title="Gemies"
        titleAlign="start"
        onBack={null}
        actions={
          <>
            <AliaAskButton
              voiceActivity={
                aliaVoice
                  ? {
                      level: aliaVoice.waveAmplitude,
                      speaking: aliaVoice.agentState === 'speaking',
                      speaker: aliaVoice.speaker,
                      caption: aliaVoice.caption,
                    }
                  : undefined
              }
              captionMotion={Platform.OS === 'web' && aliaVoice ? voiceCaptionMotion : undefined}
              contextKey={demoContext === 'gemies' ? context : demoContext}
              contextPrompts={
                demoContext === 'gemies'
                  ? prompts[spanish ? 'es' : 'en'][context]
                  : suggestions.examples[demoContext].prompts
              }
              subscribeSuggestions={suggestions.subscribe}
              userCaptionLabel={spanish ? 'Tú' : 'You'}
              label={label}
              resumeVoiceLabel={resumeVoiceLabel}
              onPress={show}
            />
            <Button
              iconOnly
              leadingIcon={isDark ? RiSunLine : RiMoonLine}
              accessibilityLabel={
                isDark ? t('settings.appearance.light') : t('settings.appearance.dark')
              }
              onPress={onToggleTheme}
            />
          </>
        }
      />
      {!voice.isActive && (
        <DemoContextPicker
          value={demoContext}
          onChange={setDemoContext}
          onReplay={suggestions.replay}
          spanish={spanish}
        />
      )}
      {Platform.OS === 'web' && aliaVoice?.minimized && (
        <SegmentedControl
          type="radio"
          label={spanish ? 'Movimiento de los subtítulos' : 'Caption motion'}
          size="sm"
          value={voiceCaptionMotion}
          onValueChange={setVoiceCaptionMotion}
          style={[styles.motionPicker, !detached && styles.compactMotionPicker]}
        >
          <SegmentedControlItem value="continuous">
            <SegmentedControlItemText>
              {spanish ? 'Continuo' : 'Continuous'}
            </SegmentedControlItemText>
          </SegmentedControlItem>
          <SegmentedControlItem value="paced">
            <SegmentedControlItemText>
              {spanish ? 'Con pausa' : 'With pauses'}
            </SegmentedControlItemText>
          </SegmentedControlItem>
        </SegmentedControl>
      )}
      <AliaSheetSurface
        ref={sheet}
        presentationOrigin={origin}
        onDismiss={() => setMinimized(true)}
        accessibilityLabel="Alia"
        sizing="fill"
        maxHeightRatio={0.83}
        scrollable={false}
        manualActivation
        detached={detached}
        style={detached ? styles.detached : undefined}
      >
        <NewChatPreview
          detached={detached}
          chat={chat}
          renderWelcomeScreen={renderAliaWelcome}
          background={
            <AmbientField
              layout="sheet"
              intensity={voice.isActive || !chat.current ? 1 : 0.25}
              isDarkMode={isDark}
              agentState={voice.isActive ? agentState : 'idle'}
              waveAmplitude={voice.isActive ? waveAmplitude : undefined}
            />
          }
          voiceButton={<GemieVoiceButton placement="composer" onPress={() => void voice.start()} />}
          voiceControls={
            voice.isActive ? (
              <DemoAliaVoiceControls
                muted={muted}
                toggleMute={toggleMute}
                agentState={agentState}
                onEnd={voice.end}
              />
            ) : undefined
          }
          topToolbar={
            <AliaSheetTopToolbar
              inVoice={voice.isActive}
              recentChats={chat.history}
              onOpen={chat.open}
              onNewChat={chat.current ? () => chat.open() : undefined}
              onDismiss={dismiss}
            />
          }
        />
      </AliaSheetSurface>
    </View>
  );
}
const styles = StyleSheet.create({
  stage: { flex: 1 },
  motionPicker: { alignSelf: 'flex-end', marginEnd: 16, marginTop: 12 },
  compactMotionPicker: { alignSelf: 'center', marginEnd: 0 },
  detached: { maxWidth: 600, alignSelf: 'center', borderRadius: 40 },
});
