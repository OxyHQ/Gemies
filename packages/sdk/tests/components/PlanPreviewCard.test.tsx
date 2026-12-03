import type React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The plan an agent shows (`alia.plan_preview`) is shown, never asked about: no agent waits for the
 * person's approval (ADR 0020). What the card offers is the person's own: fold it away, copy it, or
 * take it as a Markdown file.
 */

const world = vi.hoisted(() => ({
  copied: [] as string[],
  delivered: [] as [string, string, string][],
  deliverFails: false,
  toastErrors: [] as string[],
}));

const { hosts } = vi.hoisted(() => ({
  hosts: async (...names: string[]) => {
    const ReactModule = await import('react');
    return Object.fromEntries(
      names.map((name) => [
        name,
        ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) =>
          ReactModule.createElement(name, props, children as React.ReactNode),
      ]),
    );
  },
}));

vi.mock('react-native', async () => ({
  ...(await import('../support/style-stubs')).reactNativeStyles,
  ...(await hosts('View')),
}));
vi.mock('react-native-reanimated', async () => ({ default: await hosts('View') }));
vi.mock('../../src/animations', () => ({ planPreviewEnter: undefined }));
vi.mock('../../src/lib/labels', async () => {
  const { englishCopy } = await import('../../src/lib/copy');
  return { useLabels: () => ({ planTitle: "Here's my plan", t: englishCopy }) };
});
vi.mock('../../src/lib/clipboard', () => ({
  copyText: async (text: string) => {
    world.copied.push(text);
    return true;
  },
}));
vi.mock('../../src/runtime/markdown-file', () => ({
  deliverMarkdownFile: async (...args: [string, string, string]) => {
    if (world.deliverFails) throw new Error('no share');
    world.delivered.push(args);
  },
}));
vi.mock('@oxy.so/bloom/button', async () => hosts('Button'));
vi.mock('@oxy.so/bloom/card', async () => hosts('Card', 'CardBody', 'CardHeader', 'CardTitle'));
vi.mock('@oxy.so/bloom/collapsible', async () => hosts('Collapsible'));
vi.mock('@oxy.so/bloom/item', async () => hosts('Item'));
vi.mock('@oxy.so/bloom/toast', () => ({
  toast: { error: (message: string) => world.toastErrors.push(message) },
}));
vi.mock('@oxy.so/bloom/typography', async () => hosts('Text'));
vi.mock('@oxy.so/bloom/icons/RiArrowDownSLine', () => ({ RiArrowDownSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiArrowUpSLine', () => ({ RiArrowUpSLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiDownload2Line', () => ({ RiDownload2Line: () => null }));
vi.mock('@oxy.so/bloom/icons/RiFileCopyLine', () => ({ RiFileCopyLine: () => null }));
vi.mock('@oxy.so/bloom/icons/RiListCheck3', () => ({ RiListCheck3: () => null }));
vi.mock('@oxy.so/bloom/theme', async () => ({
  ...(await import('../support/style-stubs')).bloomTokenStyles,
  useTheme: () => ({ colors: { icon: '#000' } }),
}));

import { PlanPreviewCard } from '../../src/components/PlanPreviewCard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const STEPS = [
  { action: 'Search listings', description: 'In Gràcia' },
  { action: 'Compare prices', description: '' },
];
const MARKDOWN = "# Here's my plan\n\n1. Search listings\n   In Gràcia\n2. Compare prices\n";

let renderer: ReactTestRenderer;
beforeEach(() => {
  world.copied = [];
  world.delivered = [];
  world.deliverFails = false;
  world.toastErrors = [];
  vi.useFakeTimers({ now: new Date(2026, 11, 3, 12) });
  act(() => {
    renderer = create(<PlanPreviewCard steps={STEPS} />);
  });
});
afterEach(() => {
  act(() => renderer.unmount());
  vi.useRealTimers();
});

const hostsNamed = (name: string) =>
  renderer.root.findAll((node) => (node.type as unknown) === name);
const button = (label: string) => {
  const found = hostsNamed('Button').find((node) => node.props.accessibilityLabel === label);
  if (!found) throw new Error(`no button "${label}"`);
  return found;
};
const press = (label: string) => act(async () => void button(label).props.onPress());

describe('PlanPreviewCard', () => {
  it('lists the steps, open, and offers no approve or cancel', () => {
    expect(hostsNamed('Item').map((item) => item.props.title)).toEqual([
      'Search listings',
      'Compare prices',
    ]);
    expect(hostsNamed('Collapsible')[0]?.props.open).toBe(true);
    expect(hostsNamed('Button').map((node) => node.props.accessibilityLabel)).toEqual([
      'Copy plan',
      'Download plan as Markdown',
      'Collapse plan',
    ]);
  });

  it('folds away and back, and stays as left when the card renders again', async () => {
    await press('Collapse plan');
    expect(hostsNamed('Collapsible')[0]?.props.open).toBe(false);
    expect(button('Expand plan').props['aria-expanded']).toBe(false);

    act(() => renderer.update(<PlanPreviewCard steps={[...STEPS]} />));
    expect(hostsNamed('Collapsible')[0]?.props.open).toBe(false);

    await press('Expand plan');
    expect(hostsNamed('Collapsible')[0]?.props.open).toBe(true);
    expect(button('Collapse plan').props['aria-expanded']).toBe(true);
  });

  it('copies the plan as Markdown', async () => {
    await press('Copy plan');
    expect(world.copied).toEqual([MARKDOWN]);
  });

  it('hands the plan over as a dated Markdown file', async () => {
    await press('Download plan as Markdown');
    expect(world.delivered).toEqual([['plan-2026-12-03.md', MARKDOWN, "Here's my plan"]]);
    expect(world.toastErrors).toEqual([]);
  });

  it('says a download that failed', async () => {
    world.deliverFails = true;
    await press('Download plan as Markdown');
    expect(world.toastErrors).toEqual(["Couldn't download the plan"]);
  });
});
