import { $react } from '@oxy.so/bloom-language/dom';
import { $reactView } from '@oxy.so/bloom-language/dom/react';
import { createContext, useContext, type ReactElement } from 'react';
import { GroupWelcome } from './GroupWelcomeDOM.generated';
import type { GroupWelcomeProps } from './GroupWelcomeSurface.types';

const PortraitContext = createContext<ReactElement | null>(null);

function GroupPortraits() {
  return useContext(PortraitContext);
}

const Welcome = $reactView<{ heading: string }>((props) => {
  const portraits = $react(GroupPortraits, () => ({}));
  return GroupWelcome({
    get heading() {
      return props.heading;
    },
    portraits,
  });
});

export function GroupWelcomeSurface({ heading, portraits }: GroupWelcomeProps) {
  return (
    <PortraitContext.Provider value={portraits}>
      <Welcome heading={heading} />
    </PortraitContext.Provider>
  );
}
