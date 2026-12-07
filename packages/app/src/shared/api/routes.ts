/**
 * Centralized API routes configuration
 * All API endpoints are defined here for easy maintenance
 */

export const API_ROUTES = {
  devices: {
    list: '/devices',
    one: (id: string) => `/devices/${encodeURIComponent(id)}`,
    next: (id: string) => `/devices/${encodeURIComponent(id)}/next`,
    result: (id: string, actionId: string) =>
      `/devices/${encodeURIComponent(id)}/actions/${encodeURIComponent(actionId)}/result`,
  },
  // Auth routes
  auth: {
    forgotPassword: '/auth/forgot-password',
    resetPassword: '/auth/reset-password',
  },

  /** "Avísame de emails importantes", per actor: Alia and each owned agent. */
  emailAlerts: '/notifications/email-alerts',

  /**
   * Chat routes.
   *
   * `/alia/chat` is the product runtime (ADR 0004) and is what every chat caller
   * in this app names. There is deliberately no `chatCompletions` entry beside
   * it: `/v1/chat/completions` is the bounded-window compatibility surface for
   * external callers, and a constant here pointing at it is how a product client
   * ends up on it again — epic #139 workstream 6.
   */
  chat: {
    alia: '/alia/chat',
  },

  // Skills routes. A skill is an Agent Skill (agentskills.io): a versioned
  // directory addressed by `name` in the app and by row id in write paths.
  skills: {
    catalogue: '/skills',
    installed: '/skills/installed',
    get: (idOrName: string) => `/skills/${idOrName}`,
    create: '/skills',
    newVersion: (id: string) => `/skills/${id}/versions`,
    update: (id: string) => `/skills/${id}`,
    delete: (id: string) => `/skills/${id}`,
    generate: '/skills/generate',
    import: '/skills/import',
    install: (id: string) => `/skills/${id}/install`,
  },

  /** Spaces: folders that group the person's agents (ADR 0028). */
  spaces: {
    list: '/spaces',
    detail: (id: string) => `/spaces/${encodeURIComponent(id)}`,
    member: (id: string, agentId: string) =>
      `/spaces/${encodeURIComponent(id)}/members/${encodeURIComponent(agentId)}`,
  },

  // Agents routes
  agents: {
    actionApprovals: (id: string) => `/agents/${encodeURIComponent(id)}/action-approvals`,
    list: '/agents',
    me: '/agents/me',
    /** External agents: coding-agent CLIs the person connected (ADR 0030). */
    external: {
      list: '/agents/external',
      pair: '/agents/external/pair',
      remove: (agentId: string) => `/agents/external/${encodeURIComponent(agentId)}`,
      /** Background use of the person's ChatGPT plan, on or off (ADR 0047). */
      consent: (agentId: string) => `/agents/external/${encodeURIComponent(agentId)}/consent`,
      /** Routes the person's gemies' browser through one of their computers, or stops (ADR 0053). */
      egress: (computerId: string) =>
        `/agents/external/computers/${encodeURIComponent(computerId)}/egress`,
      /** Opens a session with it: the conversation and the folder it works in (ADR 0043). */
      sessions: (agentId: string) => `/agents/external/${encodeURIComponent(agentId)}/sessions`,
      /** The folders its sessions worked in most recently. */
      folders: (agentId: string) => `/agents/external/${encodeURIComponent(agentId)}/folders`,
      /** What its computer says about itself: the folders it allows, and the CLI's terminal sessions. */
      computer: (agentId: string) =>
        `/agents/external/${encodeURIComponent(agentId)}/terminal-sessions`,
      /** The person's answer to a coding CLI's question during a turn (ADR 0043 §5). */
      approval: (agentId: string, requestId: string) =>
        `/agents/external/${encodeURIComponent(agentId)}/approvals/${encodeURIComponent(requestId)}`,
      /** What the person allowed for a conversation's session with it, and taking one back. */
      approvalGrants: (agentId: string) =>
        `/agents/external/${encodeURIComponent(agentId)}/approval-grants`,
      approvalGrant: (agentId: string, grantId: string) =>
        `/agents/external/${encodeURIComponent(agentId)}/approval-grants/${encodeURIComponent(grantId)}`,
      /** What each write turn of a conversation changed, and going back to before one (ADR 0052). */
      checkpoints: (agentId: string) =>
        `/agents/external/${encodeURIComponent(agentId)}/checkpoints`,
      checkpointRevert: (agentId: string, checkpointId: string) =>
        `/agents/external/${encodeURIComponent(agentId)}/checkpoints/${encodeURIComponent(checkpointId)}/revert`,
    },
    get: (id: string) => `/agents/${id}`,
    create: '/agents',
    /** One agent's card by its Oxy handle: what `/@username/details` and `/@username/edit` read. */
    byHandle: (username: string) => `/agents/handle/${encodeURIComponent(username)}`,
    update: (id: string) => `/agents/${id}`,
    delete: (id: string) => `/agents/${id}`,
    threads: (id: string) => `/agents/${id}/threads`,
    threadById: (threadId: string) => `/agents/threads/${threadId}`,
    memory: (id: string) => `/agents/${id}/memory`,
    memoryRecord: (id: string, memoryId: string) => `/agents/${id}/memory/${memoryId}`,
    /** What the agent subscribes to, and what is waiting in its inbox (ADR 0026). */
    subscriptions: (id: string) => `/agents/${id}/subscriptions`,
    subscription: (id: string, subscriptionId: string) =>
      `/agents/${id}/subscriptions/${subscriptionId}`,
    inbox: (id: string) => `/agents/${id}/inbox`,
    /** The gemie's own Telegram bot (ADR 0037). */
    sharedBotDefault: '/agents/me/shared-bot-default',
    channelBindings: (id: string) => `/agents/${id}/channel-bindings`,
    telegramBot: (id: string) => `/agents/${id}/telegram-bot`,
    telegramBotLink: (id: string) => `/agents/${id}/telegram-bot/link`,
    activityGrid: (id: string) => `/agents/${id}/activity-grid`,
    status: (id: string) => `/agents/${id}/status`,
    reviews: (id: string) => `/agents/${id}/reviews`,
    /** The agent's computer as the caller sees it — always the caller's own (`routes/agents/computer.ts`). */
    computer: (id: string) => `/agents/${id}/computer`,
    computerStart: (id: string) => `/agents/${id}/computer/start`,
    computerFiles: (id: string, path: string) =>
      `/agents/${id}/computer/files?path=${encodeURIComponent(path)}`,
    computerReceipts: (id: string) => `/agents/${id}/computer/receipts`,
    computerScreenshot: (id: string) => `/agents/${id}/computer/browser/screenshot`,
    computerBrowserOpen: (id: string) => `/agents/${id}/computer/browser/open`,
    computerBrowserNavigate: (id: string) => `/agents/${id}/computer/browser/navigate`,
    computerBrowserInput: (id: string) => `/agents/${id}/computer/browser/input`,
    computerBrowserControl: (id: string) => `/agents/${id}/computer/browser/control`,
  },

  // Library routes
  library: {
    list: '/library',
    upload: '/library/upload',
    delete: (id: string) => `/library/${id}`,
  },

  // Suggestions routes
  suggestions: {
    welcome: '/suggestions/welcome',
    search: '/suggestions/search',
    use: (id: string) => `/suggestions/${id}/use`,
  },

  // Audit routes
  audit: {
    export: '/audit/export',
    summary: '/audit/summary',
    threats: '/audit/threats',
  },

  // Health check
  health: '/health',
} as const;
