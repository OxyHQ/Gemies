import { TextFieldInput } from '@oxy.so/bloom/text-field';

export interface SkillImportFieldProps {
  placeholder: string;
  value: string;
  onChangeText(value: string): void;
  pending: boolean;
}

export function SkillImportField({
  placeholder,
  value,
  onChangeText,
  pending,
}: SkillImportFieldProps) {
  return (
    <TextFieldInput
      label={placeholder}
      placeholder={placeholder}
      value={value}
      onChangeText={onChangeText}
      autoCapitalize="none"
      autoCorrect={false}
      editable={!pending}
    />
  );
}
