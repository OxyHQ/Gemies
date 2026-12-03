import { Button } from '@oxy.so/bloom/button';
import { Dialog } from '@oxy.so/bloom/dialog';
import { RiCloseLine } from '@oxy.so/bloom/icons/RiCloseLine';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { Text } from '@oxy.so/bloom/typography';
import { useRef, useState, type ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { useLabels } from '../lib/labels';
import { isChatMessageMedia } from '../runtime/message-media';
import type { ChatMessageMedia } from '../runtime/types';

export type SendRichMessage = (media: ChatMessageMedia) => void | boolean | Promise<void | boolean>;

const styles = StyleSheet.create({
  fields: { gap: 12 },
  option: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: { flex: 1, minWidth: 0 },
});
const initialFields = {
  question: '',
  name: '',
  phone: '',
  email: '',
  latitude: '',
  longitude: '',
  title: '',
  address: '',
};
type Fields = typeof initialFields;
type Option = { id: string; label: string };

/** Latitude and longitude are decimal degrees, including keyboards that insert a decimal comma. */
function degrees(value: string) {
  const decimal = value.trim().replace(',', '.');
  return /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(decimal) ? Number(decimal) : Number.NaN;
}

function readForm(
  kind: ChatMessageMedia['type'],
  fields: Fields,
  options: Option[],
): ChatMessageMedia | null {
  let media: ChatMessageMedia;
  if (kind === 'poll') {
    media = {
      type: 'poll',
      question: fields.question.trim(),
      options: options.map(({ id, label }) => ({ id, label: label.trim() })),
    };
  } else if (kind === 'contact') {
    const phone = fields.phone.trim();
    const email = fields.email.trim();
    media = {
      type: 'contact',
      name: fields.name.trim(),
      ...(phone && { phone }),
      ...(email && { email }),
    };
  } else {
    const title = fields.title.trim();
    const address = fields.address.trim();
    media = {
      type: 'location',
      latitude: degrees(fields.latitude),
      longitude: degrees(fields.longitude),
      ...(title && { title }),
      ...(address && { address }),
    };
  }
  return isChatMessageMedia(media) ? media : null;
}

export default function RichMessageForm({
  kind,
  disabled,
  onSend,
  onClose,
}: {
  kind: ChatMessageMedia['type'];
  disabled?: boolean;
  onSend: SendRichMessage;
  onClose: () => void;
}) {
  const labels = useLabels();
  const { t } = labels;
  const [fields, setFields] = useState<Fields>(initialFields);
  const [options, setOptions] = useState<Option[]>([
    { id: '1', label: '' },
    { id: '2', label: '' },
  ]);
  const nextOption = useRef(3);
  const [error, setError] = useState(false);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const media = readForm(kind, fields, options);
  const send = async () => {
    if (!media || disabled || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setError(false);
    try {
      if ((await onSend(media)) === false) setError(true);
      else onClose();
    } catch {
      setError(true);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };
  function field(
    key: keyof Fields,
    maxLength: number,
    props: Partial<ComponentProps<typeof TextFieldInput>> = {},
  ) {
    return (
      <TextFieldInput
        {...props}
        floatingLabel
        label={t(`composer.rich.${key}`)}
        disabled={sending}
        maxLength={maxLength}
        value={fields[key]}
        onChangeText={(value) => {
          setFields((current) => ({ ...current, [key]: value }));
          setError(false);
        }}
      />
    );
  }
  return (
    <Dialog
      open
      onClose={() => {
        if (!sendingRef.current) onClose();
      }}
      placement={{ base: 'bottom', md: 'center' }}
      maxWidth={420}
      title={t(`composer.rich.${kind}`)}
      testID="gemie-rich-message-form"
      actions={[
        { label: labels.cancel, color: 'cancel', disabled: sending },
        {
          label: labels.composerSend,
          disabled: !media || disabled || sending,
          onPress: send,
          shouldCloseOnPress: false,
        },
      ]}
    >
      <View style={styles.fields}>
        {kind === 'poll' ? (
          <>
            {field('question', 300)}
            {options.map((option, index) => (
              <View key={option.id} style={styles.option}>
                <View style={styles.input}>
                  <TextFieldInput
                    floatingLabel
                    label={t('composer.rich.option', { count: index + 1 })}
                    disabled={sending}
                    value={option.label}
                    maxLength={100}
                    onChangeText={(label) =>
                      setOptions((current) =>
                        current.map((row) => (row.id === option.id ? { ...row, label } : row)),
                      )
                    }
                  />
                </View>
                {options.length > 2 && (
                  <Button
                    iconOnly
                    icon={RiCloseLine}
                    size="sm"
                    appearance="plain"
                    disabled={sending}
                    accessibilityLabel={t('composer.rich.removeOption', { count: index + 1 })}
                    onPress={() =>
                      setOptions((current) => current.filter((row) => row.id !== option.id))
                    }
                  />
                )}
              </View>
            ))}
            {options.length < 10 && (
              <Button
                size="sm"
                appearance="outline"
                disabled={sending}
                onPress={() => {
                  const id = String(nextOption.current++);
                  setOptions((current) => [...current, { id, label: '' }]);
                }}
              >
                {t('composer.rich.addOption')}
              </Button>
            )}
          </>
        ) : kind === 'contact' ? (
          <>
            {field('name', 120, { autoComplete: 'off', autoCapitalize: 'words' })}
            {field('phone', 40, { keyboardType: 'phone-pad' })}
            {field('email', 254, {
              keyboardType: 'email-address',
              autoCapitalize: 'none',
              autoCorrect: false,
            })}
            <Text variant="caption-1-regular">{t('composer.rich.contactHint')}</Text>
          </>
        ) : (
          <>
            {field('latitude', 32, { keyboardType: 'numbers-and-punctuation' })}
            {field('longitude', 32, { keyboardType: 'numbers-and-punctuation' })}
            {field('title', 120)}
            {field('address', 300)}
            <Text variant="caption-1-regular">{t('composer.rich.locationHint')}</Text>
          </>
        )}
        {error && (
          <Text variant="caption-1-regular" accessibilityLiveRegion="polite" role="alert">
            {t('composer.rich.sendFailed')}
          </Text>
        )}
      </View>
    </Dialog>
  );
}
