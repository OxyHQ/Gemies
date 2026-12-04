import { RadialGradient, Stop } from 'react-native-svg';

/** Neighbouring wavelengths overlap so the entire exposure is one band. */
export function opticalBands<T extends { offset: number; opacity: number }>(stops: readonly T[]) {
  return stops.flatMap((stop, index) => {
    const previous = stops[index - 1];
    const next = stops[index + 1];
    if (!previous || !next) return [];
    return [{ ...stop, span: (next.offset - previous.offset) * 0.78 }];
  });
}

export function lightEllipse(
  { x, y, nx, ny }: { x: number; y: number; nx: number; ny: number },
  along: number,
  sourceHeight: number,
) {
  'worklet';
  const reach = sourceHeight * 0.86;
  return {
    cx: x,
    cy: y,
    rx: Math.sqrt((along * ny) ** 2 + (reach * nx) ** 2),
    ry: Math.sqrt((along * nx) ** 2 + (reach * ny) ** 2),
  };
}

export function LightFieldGradient({ id, color }: { id: string; color: string }) {
  return (
    <RadialGradient id={id} cx="50%" cy="50%" r="50%">
      <Stop offset={0} stopColor={color} />
      <Stop offset={0.26} stopColor={color} stopOpacity={0.96} />
      <Stop offset={0.54} stopColor={color} stopOpacity={0.66} />
      <Stop offset={0.79} stopColor={color} stopOpacity={0.21} />
      <Stop offset={1} stopColor={color} stopOpacity={0} />
    </RadialGradient>
  );
}
