import { useMemo } from 'react';
import type { SkillCoverStaticGridProps } from './skill-cover-static';

/** Each band is a static strip of hard colour stops. One paintable element per book,
 * with no clock or canvas and no layout node for each colour in the artwork. */
export default function SkillCoverStaticGrid({
  width,
  height,
  grid,
  staticColors,
}: SkillCoverStaticGridProps) {
  const texture = useMemo(() => {
    const last = grid.at(-1);
    if (!last) return {};
    const cols = last.col + 1;
    const rows = last.row + 1;
    const bands = [];
    const offsets = [];
    const sizes = [];
    for (let row = 0; row < rows; row++) {
      const stops = staticColors
        .slice(row * cols, (row + 1) * cols)
        .map((color, col) => `${color} ${(100 * col) / cols}% ${(100 * (col + 1)) / cols}%`);
      bands.push(`linear-gradient(to right, ${stops.join(',')})`);
      const top = Math.round((height * row) / rows);
      const bottom = Math.round((height * (row + 1)) / rows);
      offsets.push(`0 ${top}px`);
      sizes.push(`100% ${bottom - top}px`);
    }
    return {
      backgroundImage: bands.join(','),
      backgroundSize: sizes.join(','),
      backgroundPosition: offsets.join(','),
      backgroundRepeat: 'no-repeat',
    };
  }, [grid, staticColors, height]);
  return <div aria-hidden="true" style={{ position: 'absolute', width, height, ...texture }} />;
}
