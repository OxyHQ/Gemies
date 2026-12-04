import { expect, it } from 'vitest';
import { roundedRectGeometry, roundedRectPoint } from '../../src/components/alia-morph-geometry';
import { capsuleGeometry, capsulePoint } from '../../src/components/alia-spectrum-geometry';

it('preserves the optical positions of the source capsule at the handoff', () => {
  const width = 124;
  const height = 36;
  const bounds = { width, height, radius: height / 2, bottomRadius: height / 2 };
  const capsule = capsuleGeometry(width, height);
  expect(roundedRectGeometry(bounds).perimeter).toBeCloseTo(capsule.perimeter);
  for (let i = 0; i <= 360; i++) {
    const a = capsulePoint(i / 360, capsule);
    const b = roundedRectPoint(i / 360, bounds);
    expect(b.x).toBeCloseTo(a.x, 7);
    expect(b.y).toBeCloseTo(a.y, 7);
    expect(b.nx).toBeCloseTo(a.nx, 7);
    expect(b.ny).toBeCloseTo(a.ny, 7);
  }
});

it('places light on all four real edges as the panel grows, including square bottom corners', () => {
  for (const bounds of [
    {
      width: 226,
      height: 135,
      radius: 22,
      topRightRadius: 21,
      bottomRadius: 16,
      bottomRightRadius: 9,
    },
    {
      width: 390,
      height: 760,
      radius: 28,
      topRightRadius: 24,
      bottomRadius: 0,
      bottomRightRadius: 0,
    },
  ]) {
    const g = roundedRectGeometry(bounds);
    const marks = [
      [0, g.tl, 0],
      [g.top / 2, g.tl + g.top / 2, 0],
      [g.top + (g.tr * Math.PI) / 2 + g.right / 2, g.width, g.tr + g.right / 2],
      [
        g.top + ((g.tr + g.br) * Math.PI) / 2 + g.right + g.bottom / 2,
        g.width - g.br - g.bottom / 2,
        g.height,
      ],
      [g.perimeter - (g.tl * Math.PI) / 2 - g.left / 2, 0, g.tl + g.left / 2],
    ];
    for (const [arc, x, y] of marks) {
      const p = roundedRectPoint(arc / g.perimeter, bounds);
      expect(p.x).toBeCloseTo(x, 7);
      expect(p.y).toBeCloseTo(y, 7);
    }
  }
});
