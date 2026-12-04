import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Every top-level page stands on the layout's surface, and the layout owns its opener and title.
 *
 * A page that drew its own `DrawerToggle`, title or surface would show a second opener next to the
 * layout's (#532). These read the sources, so they pin the shape without rendering the pages.
 */

describe('the same opener on every top-level page', () => {
  const page = (name: string) =>
    readFileSync(fileURLToPath(new URL(`../${name}.tsx`, import.meta.url)), 'utf8');

  it.each(['agents', 'notifications'])(
    '%s has one searchable frame with one navigation opener',
    (name) => {
      const source =
        name === 'agents'
          ? readFileSync(
              fileURLToPath(
                new URL(
                  '../../../src/features/agents/ui/agent-catalogue-screen.tsx',
                  import.meta.url,
                ),
              ),
              'utf8',
            )
          : page(`(own-toolbar)/(tabs)/${name}`);
      expect(source).toContain('<SearchDestination');
      expect(source).not.toMatch(/<DrawerToggle|<ShellTopToolbar|<AiChatContainer/);
    },
  );

  /**
   * Skills stands on the layout's `AiChatContainer`, whose mobile top toolbar owns
   * the menu button and whose crumb owns the title. A second opener, or a
   * second title, on the page itself is the duplicate this guards against.
   */
  it('the skills settings page leaves the opener and the title to the layout', () => {
    const source = page('settings/skills');
    expect(source).not.toMatch(/drawer-toggle/);
    expect(source).not.toContain('<DrawerToggle');
  });

  for (const name of ['connectors']) {
    it(`${name}.tsx leaves the opener, the title and the surface to the layout`, () => {
      const source = page(name);
      expect(source).not.toMatch(/drawer-toggle/);
      expect(source).not.toContain('<DrawerToggle');
      expect(source).not.toContain('ContentPanel');
      // Layout styles (rows, gaps, padding) are the page's; a page FRAME —
      // a background, a border or rounded corners — is the layout's alone.
      expect(source).not.toMatch(/surfaceClassName/);
      expect(source).not.toMatch(/\b(backgroundColor|border\w*Width|borderColor|borderRadius)\b/);
    });
  }

  /**
   * The other half of the pages above: the layout really does give every
   * non-chat route the opener. `screenLayout` wraps it in `AiChatContainer`
   * with `ShellTopToolbar` (Bloom's `TopToolbar` carrying the phone's menu
   * button) as its top toolbar, and only the chat routes (which compose their own
   * container) are let through bare.
   */
  it('wraps every non-chat route in the container whose top toolbar has the opener', () => {
    const layout = page('_layout');
    expect(layout).toContain('screenLayout={screenLayout}');
    expect(layout).toMatch(/<AiChatContainer[\s\S]*topToolbar=\{\s*<ShellTopToolbar/);
    expect(layout).toMatch(/agents: 'sidebar\.agents'/);
  });

  /**
   * Bloom owns drawer visibility. Gemies holds a lightweight session per account
   * so a native drawer can release its rows and reopen with its controls intact.
   */
  it('hands both sidebars straight to the shell', () => {
    const layout = page('_layout');
    expect(layout).toContain('sidebar={sidebar}');
    expect(layout).toContain('mobileSidebar={mobileSidebar}');
    expect(layout).toMatch(
      /<Sidebar key=\{userId\} mobile session=\{createSidebarSession\(\)\} \/>/,
    );
  });
});
