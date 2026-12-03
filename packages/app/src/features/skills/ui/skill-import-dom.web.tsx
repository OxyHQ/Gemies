import { $react } from '@oxy.so/bloom-language/dom';
import { createContext, useContext } from 'react';
import { SkillImportBody } from './SkillImportBodyDOM.generated';
import type { ControlledFormProps } from './skill-import-fallback';
import { SkillImportField } from './skill-import-field';

const Form = createContext<ControlledFormProps | null>(null);

function Field() {
  const props = useContext(Form);
  if (!props) return null;
  return (
    <SkillImportField
      placeholder={props.placeholder}
      value={props.source}
      onChangeText={props.onChangeSource}
      pending={props.pending}
    />
  );
}

// The portal stays in place while the field receives new text, selection or IME composition.
const field = () => $react(Field, () => ({}));

export function SkillImportDOM(props: ControlledFormProps) {
  return (
    <Form.Provider value={props}>
      <SkillImportBody
        subtitle={props.subtitle}
        action={props.action}
        importing={props.importing}
        pending={props.pending}
        hasSource={Boolean(props.source.trim())}
        field={field}
        onImport={() => props.onImport(props.source)}
      />
    </Form.Provider>
  );
}
