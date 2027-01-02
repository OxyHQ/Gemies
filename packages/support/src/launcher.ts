import type { SupportController } from './controller';
import { h, ICONS, launchers, setText, translator } from './dom';

export function mountLauncher(root: HTMLElement, controller: SupportController) {
  const t = translator(controller);
  const badge = h('span', { class: 'badge', hidden: true });
  const button = h(
    'button',
    { type: 'button', class: 'launcher', 'aria-haspopup': 'dialog', 'aria-describedby': 'tip' },
    ICONS.chat(),
    badge,
  );
  const tooltip = h('span', { class: 'tooltip', role: 'tooltip', id: 'tip' });
  button.addEventListener('click', () => controller.toggle());
  launchers.set(controller, button);
  root.append(button, tooltip);

  return {
    update(): void {
      const { isOpen, unread } = controller.getState();
      const label =
        unread > 0 ? `${t('launcherLabel')}. ${t('launcherUnread')}` : t('launcherLabel');
      button.setAttribute('aria-label', label);
      button.setAttribute('aria-expanded', String(isOpen));
      badge.hidden = unread === 0 || isOpen;
      setText(tooltip, t('launcherTooltip'));
    },
    dispose(): void {
      button.remove();
      tooltip.remove();
      if (launchers.get(controller) === button) launchers.delete(controller);
    },
  };
}
