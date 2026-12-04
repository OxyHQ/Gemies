/** Physical bounds of Bloom's outline; radius is the upper-left corner. */
export interface AliaMorphBounds {
  width: number;
  height: number;
  radius: number;
  topRightRadius?: number;
  bottomRadius: number;
  bottomRightRadius?: number;
}

export function roundedRectGeometry(bounds: AliaMorphBounds) {
  'worklet';
  const width = Math.max(0, bounds.width);
  const height = Math.max(0, bounds.height);
  const tl = Math.max(0, bounds.radius);
  const tr = Math.max(0, bounds.topRightRadius ?? tl);
  const bl = Math.max(0, bounds.bottomRadius);
  const br = Math.max(0, bounds.bottomRightRadius ?? bl);
  // CSS resolves corner overlap by scaling all four radii by the same factor.
  const scale = Math.min(
    1,
    width / Math.max(1, tl + tr, bl + br),
    height / Math.max(1, tl + bl, tr + br),
  );
  const top = width - (tl + tr) * scale;
  const bottom = width - (bl + br) * scale;
  const left = height - (tl + bl) * scale;
  const right = height - (tr + br) * scale;
  const perimeter = top + right + bottom + left + ((tl + tr + bl + br) * scale * Math.PI) / 2;
  return {
    width,
    height,
    tl: tl * scale,
    tr: tr * scale,
    bl: bl * scale,
    br: br * scale,
    top,
    right,
    bottom,
    left,
    perimeter,
  };
}
export type RoundedGeometry = ReturnType<typeof roundedRectGeometry>;

/** Clockwise distance starts on the top edge, tangent to the upper-left corner. */
export function roundedEdgePoint(phase: number, g: RoundedGeometry) {
  'worklet';
  let arc = (phase - Math.floor(phase)) * g.perimeter;
  if (arc < g.top) return { x: g.tl + arc, y: 0, nx: 0, ny: -1 };
  arc -= g.top;
  const quadrant = Math.PI / 2;
  if (arc < g.tr * quadrant) {
    const theta = arc / g.tr,
      nx = Math.sin(theta),
      ny = -Math.cos(theta);
    return { x: g.width - g.tr + nx * g.tr, y: g.tr + ny * g.tr, nx, ny };
  }
  arc -= g.tr * quadrant;
  if (arc < g.right) return { x: g.width, y: g.tr + arc, nx: 1, ny: 0 };
  arc -= g.right;
  if (arc < g.br * quadrant) {
    const theta = arc / g.br,
      nx = Math.cos(theta),
      ny = Math.sin(theta);
    return { x: g.width - g.br + nx * g.br, y: g.height - g.br + ny * g.br, nx, ny };
  }
  arc -= g.br * quadrant;
  if (arc < g.bottom) return { x: g.width - g.br - arc, y: g.height, nx: 0, ny: 1 };
  arc -= g.bottom;
  if (arc < g.bl * quadrant) {
    const theta = arc / g.bl,
      nx = -Math.sin(theta),
      ny = Math.cos(theta);
    return { x: g.bl + nx * g.bl, y: g.height - g.bl + ny * g.bl, nx, ny };
  }
  arc -= g.bl * quadrant;
  if (arc < g.left) return { x: 0, y: g.height - g.bl - arc, nx: -1, ny: 0 };
  if (!g.tl) return { x: 0, y: 0, nx: 0, ny: -1 };
  const theta = (arc - g.left) / g.tl,
    nx = -Math.cos(theta),
    ny = -Math.sin(theta);
  return { x: g.tl + nx * g.tl, y: g.tl + ny * g.tl, nx, ny };
}

export function roundedRectPoint(phase: number, bounds: AliaMorphBounds) {
  'worklet';
  return roundedEdgePoint(phase, roundedRectGeometry(bounds));
}
