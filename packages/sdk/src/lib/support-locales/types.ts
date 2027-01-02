/**
 * What one language of a support chat holds: every word the dialog can show that is not the gemie's
 * own. A missing one fails to compile, and `tests/lib/support-locales.test.ts` holds the rest.
 *
 * Only a support chat speaks these languages. The whole chat (voice, files, approvals, cards…) is
 * written in English and Spanish, so a table here in an ordinary chat would mix two languages.
 */

/** The `GemieChatLabels` a support chat reads. `{name}` is a person's or the gemie's. */
export const SUPPORT_LABELS = [
  'back',
  'chatActions',
  'clear',
  'composerAddMenu',
  'composerMessage',
  'composerModes',
  'composerRemove',
  'composerRetry',
  'composerSend',
  'composerStop',
  'composerUntitled',
  'composerVoice',
  'conversationClearFailed',
  'conversationCreateFailed',
  'conversationDeleteFailed',
  'conversationSaveFailed',
  'greeting',
  'greetingNamed',
  'more',
  'newChat',
  'placeholder',
  'recentConversations',
  'sendFailed',
  'signInRequired',
] as const;

/** The keys of `labels.t` a support chat asks for. */
export const SUPPORT_KEYS = [
  'chat.agentFailed',
  'chat.blockFailed',
  'chat.bloom.scrollToLatest',
  'chat.bloom.taskFailed',
  'chat.bloom.taskInput',
  'chat.bloom.taskStopped',
  'chat.copied',
  'chat.copiedToClipboard',
  'chat.copy',
  'chat.copyFailed',
  'chat.dislike',
  'chat.find.count',
  'chat.find.loadedOnly',
  'chat.find.newer',
  'chat.find.none',
  'chat.find.older',
  'chat.find.placeholder',
  'chat.followUp.queued',
  'chat.like',
  'chat.moreActions',
  'chat.retry',
  'chat.richBlocks.source',
  'chat.sources',
  'chat.support.messageTooLong',
  'chat.support.tooManyMessages',
  'chat.thinking',
  'chat.today',
  'chat.turnActions',
  'chat.turnFailed',
  'chat.turnFailedRetryHint',
  'chat.turnInterrupted',
  'chat.turns.loadEarlier',
  'chat.turns.title',
  'chat.working',
  'chat.yesterday',
  'common.close',
  'panels.code.copied',
  'panels.code.copy',
  'tasks.tool.done.support_handoff_to_human',
  'tasks.tool.done.support_search_knowledge',
  'tasks.tool.pill.support_handoff_to_human',
  'tasks.tool.pill.support_search_knowledge',
  'thought.activity',
  'thought.audit.agent',
  'thought.cancelled',
  'thought.done',
  'thought.failed',
  'thought.input',
  'thought.loadFailed',
  'thought.messageGone',
  'thought.noActivity',
  'thought.noOutputs',
  'thought.noSources',
  'thought.noSteps',
  'thought.output',
  'thought.outputs',
  'thought.reasoning',
  'thought.references',
  'thought.sourceLabel',
  'thought.sources',
  'thought.steps',
  'thought.thinking',
  'thought.title',
  'thought.viewDetails',
  'thought.worked',
  'thought.workedFor',
  'thought.writing',
] as const;

export type SupportLabel = (typeof SUPPORT_LABELS)[number];
export type SupportKey = (typeof SUPPORT_KEYS)[number];
export type SupportActivity = 'thinking' | 'writing' | 'tool';

export interface SupportLocale {
  readonly labels: Readonly<Record<SupportLabel, string>>;
  /** What the gemie is doing: with its name, and without one. */
  readonly activity: Readonly<Record<SupportActivity, { named: string; bare: string }>>;
  readonly copy: Readonly<Record<SupportKey, string>>;
}
