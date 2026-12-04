import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_ROOT } from '@/shared/testing/app-root';

/**
 * Android draws Alia edge to edge (`edgeToEdgeEnabled` in the generated
 * project), so the status bar lies over the app and two things are the app's
 * job. Neither shows on web, where every inset is zero and there is no bar, so
 * nothing but a device notices when they go — found on the emulator
 * (`docs/native-validation.mdx`):
 *
 * - The bar's icons: with no `<StatusBar>` they stayed light over Alia's light
 *   surface, and the clock and battery vanished into it.
 * - The top inset: Bloom's `AiChatShell` defaults to no safe area, and the chat
 *   routes took none either, so the frame, the top toolbar's menu button and the
 *   drawer started under the bar. The system takes a touch there: the menu
 *   button did nothing to a tap on its top two thirds.
 *
 * Both live in two layouts, so this reads the layouts.
 */

const APP = APP_ROOT;
const read = (path: string) =>
  readFileSync(join(APP, path), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('the system bars on a device', () => {
  it('draws the status bar icons for the theme Alia resolved, not for the OS', () => {
    const root = read('app/_layout.tsx');
    expect(root).toMatch(/import \{ StatusBar \} from 'expo-status-bar'/);
    expect(root).toMatch(/<StatusBar style=\{isDarkColorScheme \? 'light' : 'dark'\} \/>/);
  });

  it('keeps the panel edge-to-edge and reserves the cutout for top toolbar controls once', () => {
    const shell = read('app/(app)/_layout.tsx');
    expect(shell).toMatch(/<AiChatShell\s+safeArea="topToolbar"/);
    expect(shell).not.toMatch(/paddingTop:\s*insets\.top/);
    // A page padding itself as well would sit a status bar lower than the chat.
    expect(shell).not.toMatch(/contentStyle:[^}]*paddingTop/);
  });

  it("leaves the full-page routes' top inset to their TopToolbar, which pads itself", () => {
    const big = read('app/(biglayout)/_layout.tsx');
    expect(big).not.toMatch(/paddingTop/);
    for (const page of ['app/(biglayout)/subscribe.tsx', 'app/(biglayout)/download.tsx']) {
      const source = read(page);
      expect(source).toMatch(/<Screen\b/);
      expect(source).not.toMatch(/safeArea=\{false\}/);
    }
  });
});

describe('transparent reading edges', () => {
  it('applies the same policy in the common app root and the standalone exchange', () => {
    expect(read('app/_layout.tsx')).toMatch(/<BloomProvider\s+[^>]*\bscrollEdge="none"/);
    expect(read('bloom/Sources/GemieExchange/GemieExchange.bloom')).toMatch(
      /TopToolbar\(title\)\s*\.presentation\(\.floating\)\s*\.scrollEdge\(\.none\)/,
    );
  });
});
