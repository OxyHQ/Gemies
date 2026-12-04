import { useId } from 'react';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

/** A point of light for compact Alia controls. It has no face or character state. */
export function AliaLightMark({ size = 20 }: { size?: number }) {
  const id = `aliaLight${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <Defs>
        <RadialGradient id={id} cx="37%" cy="32%" r="68%">
          <Stop offset="0" stopColor="#affff4" />
          <Stop offset={0.28} stopColor="#60efe1" />
          <Stop offset={0.62} stopColor="#00b7a6" />
          <Stop offset="1" stopColor="#087f86" />
        </RadialGradient>
      </Defs>
      <Circle cx="16" cy="16" r="15" fill="#38dedb" opacity={0.1} />
      <Circle cx="16" cy="16" r="12.5" fill={`url(#${id})`} />
    </Svg>
  );
}
