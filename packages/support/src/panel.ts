import type { SupportApproval, SupportController } from './controller';
import {
  appearance,
  h,
  ICONS,
  launchers,
  setEmailSentence,
  setRichText,
  setText,
  translator,
} from './dom';
import type { MessageKey } from './i18n';

export function mountPanel(root: HTMLElement, controller: SupportController) {
  const t = translator(controller);

  // Header.
  const logo = h('img', { class: 'logo', alt: '', referrerpolicy: 'no-referrer', hidden: true });
  const name = h('div', { class: 'name' });
  const subtitle = h('div', { class: 'subtitle' });
  const fresh = h('button', { type: 'button', class: 'icon' }, ICONS.plus());
  const close = h('button', { type: 'button', class: 'icon' }, ICONS.close());
  const head = h(
    'header',
    { class: 'head' },
    logo,
    h('div', { class: 'titles' }, name, subtitle),
    fresh,
    close,
  );
  const notice = h('p', { class: 'notice', role: 'note' });

  // Conversation.
  const log = h('div', { class: 'log', role: 'log', 'aria-live': 'polite' });
  const typing = h('div', { class: 'typing', role: 'status', hidden: true });
  const approvals = h('div', { class: 'contents', hidden: true });
  const bars = h('div');
  const errorBar = h('div', { class: 'bar', 'data-kind': 'error', role: 'alert', hidden: true });
  const errorText = h('span');
  const retry = h('button', { type: 'button', class: 'btn' });
  errorBar.append(errorText, retry);
  const signInBar = h('div', { class: 'bar', hidden: true });
  const signInText = h('span');
  const signIn = h('button', { type: 'button', class: 'link' });
  signInBar.append(signInText, signIn);
  bars.append(errorBar, signInBar);
  // Where the human check draws itself, when Cloudflare needs the visitor to do something.
  const challenge = h('div', { class: 'challenge' });
  controller.setChallengeHost(challenge);

  // Composer.
  const input = h('textarea', { rows: '1', maxlength: '4000', autocomplete: 'off' });
  const send = h('button', { type: 'submit', class: 'send' }, ICONS.send());
  const composer = h('form', { class: 'composer' }, input, send);

  // Human handoff.
  const handoff = h('form', { class: 'handoff', hidden: true });
  const handoffIntro = h('p');
  const emailLabel = h('label', { for: 'handoff-email' });
  const email = h('input', {
    id: 'handoff-email',
    type: 'email',
    autocomplete: 'email',
    maxlength: '254',
  });
  const emailError = h('p', { class: 'field-error', role: 'alert', hidden: true });
  const emailField = h('div', {}, emailLabel, email, emailError);
  const handoffStatus = h('p', { role: 'status', hidden: true });
  const handoffFallback = h('p', { hidden: true });
  const handoffSubmit = h('button', { type: 'submit', class: 'btn', 'data-primary': 'true' });
  const handoffBack = h('button', { type: 'button', class: 'btn' });
  handoff.append(
    handoffIntro,
    emailField,
    handoffStatus,
    handoffFallback,
    h('div', { class: 'actions' }, handoffSubmit, handoffBack),
  );

  // Footer.
  const person = h('button', { type: 'button', class: 'btn' });
  const footFallback = h('p', { hidden: true });
  const foot = h('footer', { class: 'foot' }, person, footFallback);

  const panel = h(
    'section',
    { class: 'panel', role: 'dialog', 'aria-modal': 'false', hidden: true },
    head,
    notice,
    log,
    bars,
    challenge,
    composer,
    handoff,
    foot,
  );
  root.append(panel);

  // Events.
  close.addEventListener('click', () => controller.close());
  fresh.addEventListener('click', () => controller.startConversation());
  retry.addEventListener('click', () => void controller.retry());
  signIn.addEventListener('click', () => {
    try {
      controller.getConfig().onRequestSignIn?.();
    } catch {
      // A host's sign-in hook that throws must not break the widget.
    }
  });
  person.addEventListener('click', () => controller.openHandoff());
  handoffBack.addEventListener('click', () => controller.closeHandoff());
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      controller.close();
    }
  });
  const submit = (): void => {
    const text = input.value;
    if (text.trim() === '' || controller.getState().turn === 'streaming') return;
    input.value = '';
    grow();
    void controller.send(text);
  };
  composer.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  });
  input.addEventListener('input', () => grow());
  handoff.addEventListener('submit', (event) => {
    event.preventDefault();
    void controller.requestHandoff({ email: email.value });
  });
  function grow(): void {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 120)}px`;
  }

  // Rendering.
  const rendered = new Map<string, { el: HTMLElement; body: HTMLElement }>();
  let approvalsKey = '';
  let draftVersion = 0;
  let wasOpen = false;

  const speaker = (message: { role: 'assistant' | 'user' | 'staff'; author?: string }) =>
    message.role === 'staff'
      ? (message.author ?? t('defaultName'))
      : t(message.role === 'assistant' ? 'assistantName' : 'youName');

  const renderApproval = (approval: SupportApproval): HTMLElement => {
    const pending = approval.status === 'pending';
    const fields = approval.preview.fields.map((field) =>
      h('div', { class: 'contents' }, h('dt', {}, field.label), h('dd', {}, field.value)),
    );
    const card = h(
      'div',
      { class: 'card', role: 'group', 'aria-label': approval.preview.title },
      h(
        'h3',
        {},
        pending ? `${t('approvalTitle')} · ${approval.preview.title}` : approval.preview.title,
      ),
      h('dl', {}, ...fields),
    );
    if (pending) {
      const approve = h(
        'button',
        { type: 'button', class: 'btn', 'data-primary': 'true' },
        t('approvalApprove'),
      );
      const reject = h('button', { type: 'button', class: 'btn' }, t('approvalReject'));
      approve.disabled = reject.disabled = approval.deciding === true;
      approve.addEventListener(
        'click',
        () => void controller.decideApproval(approval.id, 'approve'),
      );
      reject.addEventListener('click', () => void controller.decideApproval(approval.id, 'reject'));
      card.append(h('div', { class: 'actions' }, approve, reject));
    } else {
      const outcome: Record<SupportApproval['status'], MessageKey> = {
        pending: 'approvalTitle',
        approved: 'approvalApproved',
        executing: 'approvalApproved',
        executed: 'approvalDone',
        failed: 'approvalFailed',
        rejected: 'approvalRejected',
        expired: 'approvalExpired',
      };
      card.append(h('div', { class: 'state', role: 'status' }, t(outcome[approval.status])));
    }
    return card;
  };

  const update = (): void => {
    const state = controller.getState();
    const config = controller.getConfig();
    const { branding } = config;
    const look = appearance(controller);

    // Static, localized chrome.
    panel.setAttribute('aria-label', t('launcherLabel'));
    setText(name, look.name);
    setText(subtitle, branding.subtitle ?? t('defaultSubtitle'));
    if (look.avatarUrl !== undefined) {
      if (logo.getAttribute('src') !== look.avatarUrl) logo.setAttribute('src', look.avatarUrl);
      logo.setAttribute('alt', t('assistantName'));
      logo.hidden = false;
    } else {
      logo.hidden = true;
    }
    fresh.setAttribute('aria-label', t('newConversation'));
    fresh.title = t('newConversation');
    fresh.hidden = state.messages.every((m) => m.kind === 'opening') && state.ticket === null;
    close.setAttribute('aria-label', t('closeLabel'));
    close.title = t('closeLabel');
    // Once a person has the request, the banner says so: the visitor is no longer talking to the assistant.
    const withTeam = state.ticket !== null && state.ticket.status !== 'closed';
    const ticketClosed = state.ticket?.status === 'closed';
    setText(
      notice,
      t(ticketClosed ? 'ticketClosed' : withTeam ? 'ticketNotice' : 'aiNoticeBanner'),
    );
    log.setAttribute('aria-label', t('messagesLabel'));
    log.setAttribute('aria-busy', String(state.turn === 'streaming'));

    // Messages, patched in place so a streaming answer never rebuilds the list.
    const live = new Set(state.messages.map((m) => m.id));
    for (const [id, entry] of rendered) {
      if (!live.has(id)) {
        entry.el.remove();
        rendered.delete(id);
      }
    }
    const last = log.scrollHeight - log.scrollTop - log.clientHeight;
    const pinned = last < 80;
    for (const message of state.messages) {
      let entry = rendered.get(message.id);
      if (entry === undefined) {
        const body = h('span');
        const el = h(
          'div',
          { class: 'msg', 'data-role': message.role },
          h('span', { class: 'sr' }),
          body,
        );
        entry = { el, body };
        rendered.set(message.id, entry);
        log.append(el);
      }
      setText(entry.el.firstElementChild as HTMLElement, `${speaker(message)}: `);
      setRichText(entry.body, message.kind === 'opening' ? t('openingMessage') : message.content);
      entry.el.hidden = message.kind !== 'opening' && message.content === '';
    }

    const lastMessage = state.messages[state.messages.length - 1];
    typing.hidden = !(state.turn === 'streaming' && lastMessage?.content === '');
    setText(typing, t(state.checking ? 'verifying' : 'typing'));

    const key = JSON.stringify([config.locale, state.approvals]);
    if (key !== approvalsKey) {
      approvalsKey = key;
      approvals.replaceChildren(...state.approvals.map(renderApproval));
      approvals.hidden = state.approvals.length === 0;
    }
    log.append(approvals, typing);
    if (pinned) log.scrollTop = log.scrollHeight;

    // Error, sign-in, composer.
    errorBar.hidden = state.error === null;
    const refused = state.error === 'unavailable';
    if (state.error !== null) {
      setText(
        errorText,
        t(
          refused ? 'chatUnavailable' : state.error === 'network' ? 'errorNetwork' : 'errorGeneric',
        ),
      );
    }
    retry.hidden = state.error === 'ticket' || refused;
    setText(retry, t('retry'));
    signInBar.hidden = state.signedIn || config.onRequestSignIn === undefined;
    setText(signInText, t('signInPrompt'));
    setText(signIn, t('signInAction'));

    input.setAttribute('aria-label', t('composerLabel'));
    input.placeholder = t('composerPlaceholder');
    send.setAttribute('aria-label', t('send'));
    send.title = t('send');
    send.disabled = state.turn === 'streaming' || ticketClosed;
    input.disabled = ticketClosed;
    if (state.draftVersion !== draftVersion) {
      draftVersion = state.draftVersion;
      input.value = state.draft;
      grow();
    }

    // Handoff.
    const asking = state.handoff.visible;
    const sent = state.handoff.status === 'sent';
    composer.hidden = asking;
    // When chat is off, the bar that says why stays above the form for a person.
    bars.hidden = asking && !refused;
    handoff.hidden = !asking;
    foot.hidden = asking;
    setText(handoffIntro, t(state.signedIn ? 'handoffIntroSignedIn' : 'handoffIntro'));
    setText(emailLabel, t('handoffEmailLabel'));
    emailField.hidden = state.signedIn || sent;
    emailError.hidden = state.handoff.error !== 'email';
    setText(emailError, t('handoffEmailInvalid'));
    email.setAttribute('aria-invalid', String(state.handoff.error === 'email'));
    handoffStatus.hidden = !(sent || state.handoff.error === 'generic');
    handoffStatus.className = sent ? 'ok' : 'field-error';
    setText(handoffStatus, t(sent ? 'handoffSent' : 'handoffFailed'));
    handoffSubmit.hidden = sent;
    handoffSubmit.disabled = state.handoff.status === 'sending';
    setText(
      handoffSubmit,
      t(state.handoff.status === 'sending' ? 'handoffSending' : 'handoffSubmit'),
    );
    setText(handoffBack, t('handoffBack'));
    handoffIntro.hidden = sent;

    // The person's address, when the tenant gave one: in the footer, and beside a failed request.
    setText(person, t('talkToPerson'));
    person.hidden = state.ticket !== null && state.ticket.status !== 'closed';
    if (branding.supportEmail !== undefined) {
      const sentence = t('handoffFallback', { email: '{email}' });
      setEmailSentence(footFallback, sentence, branding.supportEmail);
      setEmailSentence(handoffFallback, sentence, branding.supportEmail);
    }
    footFallback.hidden = branding.supportEmail === undefined;
    handoffFallback.hidden =
      branding.supportEmail === undefined ||
      !(sent || refused || state.handoff.error === 'generic');

    // Open and close.
    panel.hidden = !state.isOpen;
    if (state.isOpen && !wasOpen) {
      queueMicrotask(() => (asking ? email : input).focus());
    } else if (!state.isOpen && wasOpen) {
      const active = (root.getRootNode() as ShadowRoot).activeElement;
      if (active !== null && panel.contains(active)) launchers.get(controller)?.focus();
    }
    wasOpen = state.isOpen;
  };

  return {
    update,
    dispose(): void {
      controller.setChallengeHost(null);
      panel.remove();
      rendered.clear();
    },
  };
}
