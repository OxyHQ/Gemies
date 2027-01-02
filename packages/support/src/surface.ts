import { readableOn } from './config';
import type { SupportController } from './controller';
import { appearance, h } from './dom';
import { isRtl } from './i18n';
import { mountLauncher } from './launcher';
import { STYLES } from './styles';

export type SurfacePart = 'launcher' | 'panel';

/**
 * Mounts `parts` of the widget into `host`'s Shadow root (created if it has none) and returns the
 * function that takes them out again. The React components mount the launcher and the panel into
 * separate hosts; the embed mounts both into one. The launcher is drawn at once; the panel's code
 * is not even fetched until the panel is opened for the first time.
 */
export function mountSurface(
  host: HTMLElement,
  controller: SupportController,
  parts: readonly SurfacePart[],
): () => void {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const style = h('style');
  style.textContent = STYLES;
  const root = h('div', { class: 'root' });
  shadow.append(style, root);

  const updaters: (() => void)[] = [];
  const disposers: (() => void)[] = [];
  let cancelled = false;
  let panelRequested = false;

  if (parts.includes('launcher')) {
    const launcher = mountLauncher(root, controller);
    updaters.push(launcher.update);
    disposers.push(launcher.dispose);
  }

  const ensurePanel = (): void => {
    if (panelRequested || !parts.includes('panel') || !controller.getState().hasOpened) return;
    panelRequested = true;
    void import('./panel').then(({ mountPanel }) => {
      if (cancelled) return;
      const panel = mountPanel(root, controller);
      updaters.push(panel.update);
      disposers.push(panel.dispose);
      panel.update();
    });
  };

  const refresh = (): void => {
    const { branding, locale } = controller.getConfig();
    root.dataset.position = branding.position;
    root.dataset.open = String(controller.getState().isOpen);
    const { accentColor } = appearance(controller);
    root.style.setProperty('--accent', accentColor);
    root.style.setProperty('--on-accent', readableOn(accentColor));
    root.dir = isRtl(locale) ? 'rtl' : 'ltr';
    root.lang = locale;
    ensurePanel();
    for (const update of updaters) update();
  };
  refresh();
  const unsubscribe = controller.subscribe(refresh);
  // Who answers is asked once the widget is on the page; the launcher does not wait for it.
  void controller.loadIdentity();

  return () => {
    cancelled = true;
    unsubscribe();
    for (const dispose of disposers) dispose();
    style.remove();
    root.remove();
  };
}
