import { Button } from '@oxy.so/bloom/button';
import { useTranslation } from '@/shared/i18n/use-translation';
import { useAiChatShell } from '@oxy.so/bloom/ai-chat';

import { RiMenuLine } from '@oxy.so/bloom/icons/RiMenuLine';
import { PageHeader, type PageHeaderProps } from '@oxy.so/bloom/page-header';
import type React from 'react';

/**
 * What a page says about its own header, and the ONLY way it says it.
 *
 * A page declares it with expo-router's own `<Stack.Screen options={…} />`,
 * using React Navigation's standard option names, and `screenLayout` in
 * `app/(app)/_layout.tsx` reads them back and draws Bloom's `PageHeader`:
 *
 *   title              the heading (falls back to the section's name)
 *   headerBackVisible  `true` draws the back capsule
 *   headerRight        the page's actions, a function returning nodes
 *
 * Why this and not a context or a `PageFrame` each page renders: the router
 * already carries per-screen options from the screen to the layout that wraps
 * it (`screenLayout` receives them), it re-renders only the layout when they
 * change (the screen sits in a `StaticContainer`), and it needs nothing a page
 * does not already import. The layout keeps owning the frame, so no page draws
 * a container, a background or a corner.
 */
export interface PageHeaderOptions {
  title?: string;
  headerBackVisible?: boolean;
  headerRight?: (props: { canGoBack: boolean; tintColor?: string }) => React.ReactNode;
}

export interface ShellPageHeaderProps
  extends Pick<
    PageHeaderProps,
    | 'title'
    | 'titleVisual'
    | 'titleLayout'
    | 'titleAppearance'
    | 'onPressTitle'
    | 'titleAccessibilityLabel'
    | 'titleAlign'
    | 'titleReveal'
    | 'onBack'
    | 'actions'
    | 'testID'
  > {
  /** A chat returns to the navigation drawer with Bloom's Back control on compact screens. */
  navigationButton?: 'menu' | 'back';
}

/**
 * Bloom's `PageHeader`, fitted to the shell.
 *
 * On a phone it carries what `AiChatMobileHeader` carried: the menu button
 * that opens the nav drawer (only below `lg`, where the nav is a drawer) and,
 * below `xl`, the button that opens the panel drawer. From `xl` up it is the
 * page's title, back and actions alone.
 *
 * `inline`, not sticky, with no scrim and no safe area: it is a row at the top
 * of the layout's container, which already pads the top inset, and nothing
 * scrolls under it — so there is no edge to fade and no offset to read.
 */
export function ShellPageHeader({
  navigationButton = 'menu',
  onBack,
  actions,
  ...identity
}: ShellPageHeaderProps) {
  const { t } = useTranslation();
  const shell = useAiChatShell();
  const showNav = shell?.navCollapsed && shell.hasNav;
  const showPanel = shell?.compact && shell.hasPanel;
  const backToNav = showNav && navigationButton === 'back';
  const panel = showPanel ? (
    <Button.Group accessibilityLabel={shell.labels.openPanel(shell.panelLabel)}>
      <Button
        iconOnly
        leadingIcon={shell.panelIcon}
        accessibilityLabel={shell.labels.openPanel(shell.panelLabel)}
        onPress={shell.openPanel}
      />
    </Button.Group>
  ) : null;

  return (
    <PageHeader
      {...identity}
      onBack={backToNav ? shell.openNav : onBack}
      backLabel={backToNav ? shell.labels.openNavigation : t('common.back')}
      leading={
        showNav && !backToNav ? (
          <Button.Group accessibilityLabel={shell.labels.openNavigation}>
            <Button
              iconOnly
              leadingIcon={RiMenuLine}
              accessibilityLabel={shell.labels.openNavigation}
              onPress={shell.openNav}
            />
          </Button.Group>
        ) : undefined
      }
      actions={(state) => (
        <>
          {navigationButton === 'back' && !state.compact ? panel : null}
          {typeof actions === 'function' ? actions(state) : actions}
          {navigationButton === 'menu' ? panel : null}
        </>
      )}
      presentation="floating"
      placement="inline"
      scrim="none"
      sticky={false}
      safeArea={false}
    />
  );
}
