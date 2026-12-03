import { toElement } from '@oxy.so/bloom-language/core';
import { PersonalizationSettings } from './settings-bloom-views';
import { generateAPIUrl } from '@/shared/api/generate-api-url';
import { useTranslation } from '@/shared/i18n/use-translation';
import { useUserData } from '@/features/memory/runtime/use-user-data';
import { useUserDataStore } from '@/features/memory/runtime/user-data-store';
import { SettingsPageActions } from '@oxy.so/bloom/settings-modal/page-actions';
import { toast } from '@oxy.so/bloom/toast';
import { useOxy } from '@oxy.so/services/ui/client';
import { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { usePersonalityStyleRow } from './personality-style-picker';

/** How much Alia says by default: the closed set the API stores (`short`, `medium`, `long`). */
const RESPONSE_LENGTHS = ['short', 'medium', 'long'] as const;
type ResponseLength = (typeof RESPONSE_LENGTHS)[number];

const LANGUAGES = [
  { value: 'en-US', label: 'English' },
  { value: 'es-ES', label: 'Español' },
  { value: 'fr-FR', label: 'Français' },
  { value: 'de-DE', label: 'Deutsch' },
  { value: 'it-IT', label: 'Italiano' },
  { value: 'pt-BR', label: 'Português' },
  { value: 'zh-CN', label: '中文' },
  { value: 'ja-JP', label: '日本語' },
  { value: 'ko-KR', label: '한국어' },
  { value: 'ru-RU', label: 'Русский' },
  { value: 'ar-SA', label: 'العربية' },
  { value: 'hi-IN', label: 'हिन्दी' },
];

export function PersonalizationSection() {
  const { isAuthenticated, oxyServices } = useOxy();
  const { memory } = useUserData();
  const setMemory = useUserDataStore((state) => state.setMemory);
  const [saving, setSaving] = useState(false);
  const { t } = useTranslation();

  const [language, setLanguage] = useState('');
  const [tone, setTone] = useState('');
  const [voice, setVoice] = useState('');
  // '' is no choice: the person gets Alia's own measure.
  const [length, setLength] = useState<ResponseLength | ''>('');

  useEffect(() => {
    if (memory) {
      setLanguage(memory.preferences?.language || '');
      setTone(memory.preferences?.tone || '');
      setVoice(memory.preferences?.voice || '');
      setLength(memory.preferences?.responseLength || '');
    }
  }, [memory]);

  const handleCancel = () => {
    if (memory) {
      setLanguage(memory.preferences?.language || '');
      setTone(memory.preferences?.tone || '');
      setVoice(memory.preferences?.voice || '');
      setLength(memory.preferences?.responseLength || '');
    }
  };

  const handleSave = async () => {
    if (!isAuthenticated) return;

    setSaving(true);
    try {
      const token = oxyServices.session.accessToken;
      const authHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) authHeaders['Authorization'] = `Bearer ${token}`;

      const response = await fetch(generateAPIUrl('/memory/preferences'), {
        method: 'PUT',
        headers: authHeaders,
        // The preferences are replaced as a whole, so the length goes with them or a save
        // would clear it. No choice is left out (the stored set has no empty value).
        body: JSON.stringify({
          language,
          tone,
          voice,
          ...(length ? { responseLength: length } : {}),
        }),
      });

      if (response.ok) {
        setMemory(await response.json());
        toast.success(t('settings.saveSuccess'));
      } else {
        toast.error(t('settings.saveFailed'));
      }
    } catch (error) {
      console.error('Error saving memory:', error);
      toast.error(t('settings.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  // What changed since the stored preferences, so the header offers Save only when there is one.
  const dirty =
    memory != null &&
    (language !== (memory?.preferences?.language || '') ||
      tone !== (memory?.preferences?.tone || '') ||
      voice !== (memory?.preferences?.voice || '') ||
      length !== (memory?.preferences?.responseLength || ''));
  const pageActions = useMemo(
    () => [
      {
        key: 'cancel',
        label: t('common.cancel'),
        onPress: handleCancel,
        disabled: saving || !dirty,
      },
      {
        key: 'save',
        label: saving ? t('settings.saving') : t('settings.saveButton'),
        onPress: handleSave,
        disabled: saving || !dirty,
      },
    ],
    // `handleCancel` and `handleSave` close over this render's state; the actions follow it.
    // biome-ignore lint/correctness/useExhaustiveDependencies: see above
    [t, saving, dirty, language, tone, voice, length, memory],
  );

  const personalityRow = usePersonalityStyleRow(tone);
  const rows = [
    {
      id: 'language',
      title: t('settings.aliaLanguage.title'),
      description: t('settings.aliaLanguage.description'),
      value: language,
      choices: [{ value: '', label: t('settings.aliaLanguage.auto') }, ...LANGUAGES],
    },
    {
      id: 'length',
      title: t('settings.responseLength.title'),
      description: t('settings.responseLength.description'),
      value: length,
      choices: [
        { value: '', label: t('settings.responseLength.auto') },
        ...RESPONSE_LENGTHS.map((value) => ({
          value,
          label: t(`settings.responseLength.${value}`),
        })),
      ],
    },
    {
      id: 'voice',
      title: t('settings.voicePreference.title'),
      description: t('settings.voicePreference.description'),
      value: voice || 'female',
      choices: [
        { value: 'female', label: t('settings.voicePreference.female') },
        { value: 'male', label: t('settings.voicePreference.male') },
      ],
    },
    personalityRow,
  ];

  function changePreference(id: string, value: string) {
    switch (id) {
      case 'language':
        setLanguage(value);
        break;
      case 'length':
        setLength(value as ResponseLength | '');
        break;
      case 'voice':
        setVoice(value);
        break;
      case 'tone':
        setTone(value);
        break;
    }
  }

  return (
    <View style={styles.stack}>
      <SettingsPageActions label={t('settings.title')} actions={pageActions} />
      {toElement(PersonalizationSettings({ rows, onChange: changePreference }))}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { width: '100%', gap: 24 },
});
