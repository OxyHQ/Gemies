import { memo, type RefObject } from 'react';
import type { RoundedGeometry } from './alia-morph-geometry';
import { SPECTRUM_FALLOFF } from './alia-spectrum-geometry';

const inner = -SPECTRUM_FALLOFF[0][0];
const outer = Math.max(...SPECTRUM_FALLOFF.map(([distance]) => distance));
const grayscale = (alpha: number) => {
  const channel = Math.round(255 * alpha);
  return `rgb(${channel},${channel},${channel})`;
};

const stops = SPECTRUM_FALLOFF.map(([distance, alpha]) => ({
  distance,
  color: grayscale(alpha),
  offset: (distance + inner) / (inner + outer),
}));
const corners = ['tl', 'tr', 'bl', 'br'] as const;
const rails = ['top', 'bottom', 'left', 'right'] as const;

/** The gradient tiles overlap in opaque grayscale. Their shared luminance mask
 * avoids both transparent seams and brighter double-painted pixels at any zoom. */
export const AliaRimMask = memo(function AliaRimMask({
  id,
  maskRef,
}: {
  id: string;
  maskRef: RefObject<SVGMaskElement | null>;
}) {
  const rail = `${id}-profile`;
  return (
    <svg width={0} height={0} aria-hidden style={{ position: 'absolute', pointerEvents: 'none' }}>
      <defs>
        <mask
          ref={maskRef}
          id={id}
          x={0}
          y={0}
          maskUnits="userSpaceOnUse"
          maskContentUnits="userSpaceOnUse"
          style={{ maskType: 'alpha' }}
        >
          <defs>
            <linearGradient id={rail} x1="0%" x2="0%" y1="0%" y2="100%">
              {stops.map(({ offset, color }) => (
                <stop key={offset} offset={offset} stopColor={color} />
              ))}
            </linearGradient>
            {corners.map((corner) => (
              <radialGradient
                key={corner}
                id={`${id}-${corner}`}
                href={`#${rail}`}
                cx={0}
                cy={0}
                fx={0}
                fy={0}
                gradientUnits="userSpaceOnUse"
              />
            ))}
          </defs>
          <g filter={`url(#${id}-coverage)`}>
            {corners.map((corner) => (
              <rect key={corner} />
            ))}
            {rails.map((railName) => (
              <rect key={railName} fill={`url(#${rail})`} />
            ))}
          </g>
        </mask>
        {/* WebKit consumes the alpha channel of an SVG mask on an HTML layer.
            Convert the assembled grayscale field once, after joining its tiles. */}
        <filter
          id={`${id}-coverage`}
          x="0%"
          y="0%"
          width="100%"
          height="100%"
          colorInterpolationFilters="sRGB"
        >
          <feColorMatrix
            type="matrix"
            values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  .2126 .7152 .0722 0 0"
          />
        </filter>
      </defs>
    </svg>
  );
});

type Bounds = Pick<RoundedGeometry, 'width' | 'height' | (typeof corners)[number]>;
type TileCache = {
  curves: SVGRadialGradientElement[];
  tiles: SVGRectElement[];
  radii: number[];
  bounds?: Bounds;
  height?: number;
};

const caches = new WeakMap<SVGMaskElement, TileCache>();

function set(node: Element, name: string, value: string | number) {
  const text = String(value);
  if (node.getAttribute(name) !== text) node.setAttribute(name, text);
}

/** If a corner radius is smaller than the inward diffusion, the center of its
 * gradient falls partway up the original profile. Clip the profile there. */
function curveGradient(node: SVGRadialGradientElement, radius: number, height: number) {
  const extent = radius + outer * height;
  set(node, 'r', extent);
  set(node, 'fr', Math.max(0, radius - inner * height));
  if (radius >= inner * height) {
    if (node.childElementCount) node.replaceChildren();
    return;
  }
  const center = -radius / height;
  const next = SPECTRUM_FALLOFF.findIndex(([d]) => d > center);
  const before = SPECTRUM_FALLOFF[next - 1];
  const after = SPECTRUM_FALLOFF[next];
  if (!before || !after) return;
  const [x0, a0] = before;
  const [x1, a1] = after;
  const centerColor = grayscale(a0 + ((a1 - a0) * (center - x0)) / (x1 - x0));
  for (const [i, stop] of stops.entries()) {
    let target = node.children[i];
    if (!target) {
      target = node.ownerDocument.createElementNS(node.namespaceURI, 'stop');
      node.appendChild(target);
    }
    set(target, 'offset', Math.max(0, (radius + height * stop.distance) / extent));
    set(target, 'stop-color', stop.distance <= center ? centerColor : stop.color);
  }
}

export function updateRimMask(
  mask: SVGMaskElement | null,
  shape: Bounds,
  height: number,
  pad: number,
) {
  if (!mask || height <= 0) return;
  let cache = caches.get(mask);
  if (!cache) {
    cache = {
      curves: Array.from(mask.querySelectorAll('radialGradient')),
      radii: [],
      tiles: Array.from(mask.querySelectorAll('rect')),
    };
    caches.set(mask, cache);
  }
  const previous = cache.bounds;
  const { width, height: sheetHeight, tl, tr, bl, br } = shape;
  if (
    previous &&
    cache.height === height &&
    previous.width === width &&
    previous.height === sheetHeight &&
    corners.every((corner) => previous[corner] === shape[corner])
  )
    return;
  if (cache.height !== height) cache.radii = [];
  cache.bounds = shape;
  cache.height = height;
  set(mask, 'width', width + 2 * pad);
  set(mask, 'height', sheetHeight + 2 * pad);
  const radii = [tl, tr, bl, br];
  for (const [i, radius] of radii.entries()) {
    const side = radii.indexOf(radius);
    const curve = cache.curves[side];
    const tile = cache.tiles[i];
    if (!curve || !tile) continue;
    if (cache.radii[side] !== radius) {
      curveGradient(curve, radius, height);
      cache.radii[side] = radius;
    }
    const onLeft = i % 2 === 0;
    const onTop = i < 2;
    const cx = onLeft ? radius : width - radius;
    const cy = onTop ? radius : sheetHeight - radius;
    const extent = radius + height * outer;
    set(tile, 'x', -extent);
    set(tile, 'y', -extent);
    set(tile, 'width', extent + 1);
    set(tile, 'height', extent + 1);
    set(
      tile,
      'transform',
      `matrix(${onLeft ? 1 : -1} 0 0 ${onTop ? 1 : -1} ${pad + cx} ${pad + cy})`,
    );
    set(tile, 'fill', `url(#${curve.id})`);
  }
  const band = inner * height;
  const span = (inner + outer) * height;
  // Rails overlap their neighboring gradients by a CSS pixel, including when
  // fractional layout or page zoom places the tangent between device pixels.
  const straight = [
    [width - tl - tr, `1 0 0 -1 ${pad + tl - 1} ${pad + band}`],
    [width - bl - br, `1 0 0 1 ${pad + bl - 1} ${pad + sheetHeight - band}`],
    [sheetHeight - tl - bl, `0 1 -1 0 ${pad + band} ${pad + tl - 1}`],
    [sheetHeight - tr - br, `0 1 1 0 ${pad + width - band} ${pad + tr - 1}`],
  ] as const;
  const overlap = radii.some((r) => r < band);
  for (const [i, [length, matrix]] of straight.entries()) {
    const tile = cache.tiles[4 + i];
    if (!tile) continue;
    set(tile, 'width', Math.max(0, length) + 2);
    set(tile, 'height', span);
    set(tile, 'transform', `matrix(${matrix})`);
    // Where square/small corners meet, the nearest interior edge is brightest.
    const blend = overlap ? 'lighten' : '';
    if (tile.style.mixBlendMode !== blend) tile.style.mixBlendMode = blend;
  }
}
