/**
 * Closed value sets and wire protocol for external agents (ADR 0030).
 *
 * A leaf module: the drizzle schema renders its CHECK from {@link EXTERNAL_AGENT_CLIS}, and the
 * daemon (`@gemies/cli`, `packages/cli`) mirrors the frame shapes below by hand, so keep them boring.
 */

/**
 * The kinds of connection a daemon can serve: the coding-agent CLIs it drives, and two that are not
 * gemies — `chatgpt` (ADR 0047), the person's own ChatGPT plan answering their own turns behind
 * `GEMIES_CHATGPT_RELAY_ENABLED`, and `network` (ADR 0053), a computer connected only so the
 * person's gemies' browser can leave through it.
 */
export const EXTERNAL_AGENT_CLIS = ['claude', 'codex', 'opencode', 'chatgpt', 'network'] as const;
export type ExternalAgentCli = (typeof EXTERNAL_AGENT_CLIS)[number];

export const EXTERNAL_AGENT_CLI_LABELS: Record<ExternalAgentCli, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  chatgpt: 'ChatGPT (your computer)',
  network: 'Network (your computer)',
};

/** Whether a link of this kind is a gemie: it has an agent row, takes turns and has tools. */
export function isGemieCli(cli: string): boolean {
  return cli !== 'chatgpt' && cli !== 'network';
}

/**
 * The colour a paired agent starts with, by its CLI (a Bloom preset key, as an account's colour
 * is); its owner may change it in the editor. Migration 0149 gave the existing ones the same.
 */
export const EXTERNAL_AGENT_CLI_COLORS: Record<ExternalAgentCli, string> = {
  claude: 'orange',
  codex: 'graphite',
  opencode: 'teal',
  // Never shown: a `chatgpt` link is not a gemie and has no agent row (ADR 0047), nor is `network`.
  chatgpt: 'graphite',
  network: 'graphite',
};

/**
 * What came of one call to an external agent's tools (ADR 0039): it ran (`ok`), it ran and failed
 * (`error`), or the governance stopped it before it ran (`blocked`: R3 or the threat detector).
 */
export const EXTERNAL_TOOL_CALL_OUTCOMES = ['ok', 'error', 'blocked'] as const;
export type ExternalToolCallOutcome = (typeof EXTERNAL_TOOL_CALL_OUTCOMES)[number];

/** Requests a minute one external agent may make to its tool server (`/mcp/agents/:id`). */
export const EXTERNAL_TOOL_REQUESTS_PER_MINUTE = 120;

/** One earlier message of the conversation a turn answers. */
export interface ChatTurn {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

/** How many earlier messages a direct chat turn carries to the daemon. */
export const EXTERNAL_HISTORY_TURNS = 20;

/** What an edit did to one file. */
export const EXTERNAL_FILE_OPERATIONS = ['add', 'update', 'delete', 'rename'] as const;
export type ExternalFileOperation = (typeof EXTERNAL_FILE_OPERATIONS)[number];

/**
 * One file an agent changed, as a daemon reports it (`activity.changes`, ADR 0043 §5). Each CLI
 * records an edit its own way, so a daemon forwards what its CLI recorded and the server turns it
 * into a standard patch (`lib/external-agents/file-changes.ts`): the patch of the whole edit goes
 * in `activity.diff`, and what each file was and became, when the CLI recorded it, goes here.
 */
export interface ExternalFileChangeReport {
  /** The file's path, relative to the agent's folder when the daemon can say so. */
  readonly path: string;
  /** Where a renamed file was. */
  readonly oldPath?: string;
  readonly operation: ExternalFileOperation;
  /** The file's text before the edit, when the CLI recorded it. */
  readonly before?: string;
  /** The file's text after the edit, when the CLI recorded it. */
  readonly after?: string;
  /** The CLI said the file is not text. */
  readonly binary?: boolean;
  /** The daemon left this file's patch out of the report because it was too large. */
  readonly truncated?: boolean;
  /** Its lines added and removed, which a file reported without its patch cannot be counted for. */
  readonly additions?: number;
  readonly deletions?: number;
}

/**
 * What a daemon's `activity` frame may carry about the files an edit changed, beyond the tool's
 * title and summary: the edit as its CLI recorded it, in whichever form that CLI uses (a full
 * `diff --git` patch, bare `@@` hunks, a multi-file patch with `Index:` lines, or a file's raw
 * contents). The server reads it as `unknown`; this is the shape it accepts.
 */
export interface ExternalFileChangesReport {
  /** The edit's patch or contents, in the CLI's own form. */
  readonly diff?: string;
  readonly changes?: readonly ExternalFileChangeReport[];
}

/** The most files one activity reports changes for. */
export const EXTERNAL_FILE_CHANGES_MAX = 100;

/**
 * The most characters of one file's patch the conversation keeps. A larger edit keeps its stats and
 * says it was `truncated`; a cut patch would not parse.
 */
export const EXTERNAL_FILE_PATCH_MAX_CHARS = 120_000;

/** The most characters of patches one activity carries, over all its files. */
export const EXTERNAL_FILE_PATCHES_MAX_CHARS = 400_000;

/** The most characters of one reported text (a diff, or a file before or after) read at all. */
export const EXTERNAL_FILE_REPORT_MAX_CHARS = 1_000_000;

/**
 * One file an agent changed, as the conversation keeps it and the clients draw it: a standard
 * unified patch (one `diff --git` section), whatever the CLI recorded.
 */
export interface ExternalFileChange {
  /** Relative to the agent's folder when the daemon said so. */
  readonly path: string;
  readonly oldPath?: string;
  readonly operation: ExternalFileOperation;
  /** Not text (an image, a binary): the patch only says the file changed. */
  readonly binary: boolean;
  /** Absent when nothing was recorded to build one from, or the patch was too large to keep. */
  readonly patch?: string;
  readonly additions: number;
  readonly deletions: number;
  /** The patch was left out because it was too large (the stats are still the file's). */
  readonly truncated?: boolean;
}

/**
 * Output a step keeps, in characters: the tail of what the command printed (what a person reads is
 * the end, where the error is). Per step, so one noisy command cannot crowd out the rest.
 */
export const EXTERNAL_STEP_OUTPUT_CHARS = 32 * 1024;
/** Output a whole turn keeps across its steps, so a turn's stored row stays bounded. */
export const EXTERNAL_TURN_OUTPUT_CHARS = 256 * 1024;
/** The most one daemon frame may carry of a step's output; a bigger one is cut to its tail. */
export const EXTERNAL_OUTPUT_FRAME_CHARS = 64 * 1024;

/** One tool the CLI is using, as the daemon reports it and the conversation shows it (ADR 0043 §5). */
export interface ExternalActivity {
  /** The CLI's own id for the call: the same id reports it starting and then finishing. */
  readonly id: string;
  readonly tool: string;
  /** What it acts on (a path, a command, a pattern). Never a file's contents. */
  readonly summary?: string;
  readonly status: 'running' | 'done' | 'error';
  /** The files an edit changed, as patches; only on the call that finishes. */
  readonly changes?: readonly ExternalFileChange[];
  /**
   * What a command printed since the daemon last reported (an append). A daemon that streams a
   * command's output sends it on `running` frames; the server coalesces and bounds it.
   */
  readonly outputDelta?: string;
  /** The command's whole output, from a daemon that reports it once the command ends. */
  readonly output?: string;
  /** The command's exit code, once it ends. */
  readonly exitCode?: number;
}

/**
 * What the person can answer a permission question with (ADR 0043 §5):
 *
 *   `allow`          this once.
 *   `allow_session`  this tool on this target for the rest of the conversation's session, so the
 *                    same question is not asked again (`ExternalApprovalGrant`).
 *   `deny`           no; may carry a short `feedback` the agent is told.
 *   `cancel`         no, and the person is stopping the turn.
 *
 * The daemon only ever understands `allow` and `deny` on the wire (`ExternalApprovalAnswer`): the
 * richer decisions are Gemies' own, so a daemon that predates them still gets the right yes or no.
 */
export const EXTERNAL_APPROVAL_DECISIONS = ['allow', 'allow_session', 'deny', 'cancel'] as const;
export type ExternalApprovalDecision = (typeof EXTERNAL_APPROVAL_DECISIONS)[number];

/** What a question ended as: an answer, or that nobody answered it in time (`expired`) or at all (`ended`). */
export type ExternalApprovalOutcome = ExternalApprovalDecision | 'expired' | 'ended';

/**
 * The longest feedback a person can send back with a denial. Generous: it is what they typed in the
 * composer, and a reply refused for its length is one they have to cut by hand.
 */
export const EXTERNAL_APPROVAL_FEEDBACK_MAX = 4000;
/** The most options one request can offer, and the longest id and label of each. */
export const EXTERNAL_APPROVAL_OPTIONS_MAX = 8;
export const EXTERNAL_APPROVAL_OPTION_ID_MAX = 80;
export const EXTERNAL_APPROVAL_OPTION_LABEL_MAX = 80;
/** The longest summary a request carries. */
export const EXTERNAL_APPROVAL_SUMMARY_MAX = 200;
/**
 * Where the daemon cuts a summary (`claudeTarget` in `@gemies/cli`): one this long, or ending in
 * `…`, is not the whole target.
 */
export const EXTERNAL_APPROVAL_DAEMON_SUMMARY_MAX = 160;
/**
 * The tools whose request is named completely by the one path or URL in its summary, so a session
 * allowance on the summary covers that and nothing else. A command is not among them: the daemon
 * collapses its whitespace, newlines included, before sending it, so two different commands can
 * arrive as the same summary.
 */
export const EXTERNAL_APPROVAL_SESSION_TOOLS: readonly string[] = [
  'Edit',
  'MultiEdit',
  'Write',
  'Read',
  'WebFetch',
];

/**
 * One way to answer a question. `kind` is what choosing it means; `id` and `label` are the agent's
 * own when it supplied the option, and pass through to the person and back unchanged. `label` is
 * absent on a built-in option, which the app names in the person's language.
 */
export interface ExternalApprovalOption {
  readonly id: string;
  readonly kind: ExternalApprovalDecision;
  readonly label?: string;
}

/**
 * The CLI asked to use a tool, or the question was closed (ADR 0043 §5). The turn waits on the
 * person until they answer in the conversation or `expiresAt` passes; then it is denied.
 */
export type ExternalApprovalEvent =
  | {
      readonly kind: 'request';
      readonly requestId: string;
      readonly tool: string;
      readonly summary?: string;
      readonly expiresAt: string;
      /** The agent's own options, as it offered them; absent when it offered none. */
      readonly options?: readonly ExternalApprovalOption[];
    }
  | {
      readonly kind: 'resolved';
      readonly requestId: string;
      readonly decision: 'allow' | 'deny' | 'expired';
    };

/**
 * The answer as the daemon receives it. `decision` is the yes or no every daemon understands;
 * `outcome` repeats it exactly when the person's choice was more than that (`allow_session`,
 * `cancel`), and `optionId` and `feedback` are the agent's option and the person's words. A daemon
 * that reads only `decision` still does the right thing.
 */
export interface ExternalApprovalAnswer {
  readonly decision: 'allow' | 'deny';
  readonly outcome?: ExternalApprovalDecision;
  readonly optionId?: string;
  readonly feedback?: string;
}

/**
 * What a session allowance covers: one tool, on exactly the path or URL the person saw. Never a
 * prefix.
 */
export interface ExternalApprovalGrantScope {
  readonly tool: string;
  readonly target: string;
}

/** Where a stored question stands: waiting, answered, timed out, or closed with the turn it belonged to. */
export const EXTERNAL_APPROVAL_STATUSES = ['pending', 'decided', 'expired', 'ended'] as const;
export type ExternalApprovalStatus = (typeof EXTERNAL_APPROVAL_STATUSES)[number];

/** How long a session allowance lasts: a working session, not forever. */
export const EXTERNAL_APPROVAL_GRANT_TTL_MS = 8 * 60 * 60 * 1000;

/** A request id as the daemon makes it. */
export const EXTERNAL_APPROVAL_REQUEST_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A session of the CLI that was begun in a terminal on the person's computer. */
export interface TerminalSessionInfo {
  /** The CLI's own id: what `--resume` takes. */
  readonly id: string;
  readonly cwd: string;
  readonly title: string;
  /** Milliseconds since the epoch. */
  readonly updatedAt: number;
}

/** What a daemon says about its computer: the CLI's sessions begun in a terminal, and where it lets sessions work. */
export interface ExternalComputerListing {
  readonly sessions: TerminalSessionInfo[];
  /** Absolute folders (`/…`, `~/…`, a drive); empty when the daemon does not say. */
  readonly roots: string[];
}

/** The most folders a listing carries. */
export const EXTERNAL_ROOTS_MAX = 50;

/** A session id as the CLIs write it; anything else is never stored or sent to a daemon. */
export const EXTERNAL_CLI_SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,99}$/;

/** The most terminal sessions one listing carries. */
export const EXTERNAL_TERMINAL_SESSIONS_MAX = 40;

/** The longest folder path a session may name. */
export const EXTERNAL_SESSION_CWD_MAX = 1024;

/** How long a pairing code can be redeemed. */
export const EXTERNAL_PAIRING_TTL_MS = 10 * 60 * 1000;

/**
 * Pairing codes are `XXXX-XXXX-XXXX-XXXX` over an alphabet without look-alikes (no 0/O, 1/I/L): 16
 * symbols over 31, ~79 bits. The code alone authorises its redemption, from anywhere, so it is long
 * enough that guessing one of the few live codes is hopeless even before the rate limit.
 */
export const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PAIRING_CODE_GROUPS = 4;
export const PAIRING_CODE_GROUP_LENGTH = 4;

/** An external agent that does not answer within this long has failed its turn. */
export const EXTERNAL_TURN_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * ChatGPT on the person's computer (ADR 0047). The model id the composer sends; it names no OpenAI
 * model: the daemon picks one from the person's own plan.
 */
export const CHATGPT_COMPUTER_MODEL_ID = 'computer/chatgpt';
export const CHATGPT_COMPUTER_LABEL = 'ChatGPT (your computer)';
/** The wording of the consent the person accepted; a new wording is a new version. */
export const CHATGPT_CONSENT_VERSION = '2026-12-03.1';
/** The only origin a daemon accepts a ChatGPT turn from: the person's own one-to-one chat. */
export const CHATGPT_TURN_ORIGIN = 'owner-dm';
/** Why a daemon refused or failed a ChatGPT turn. */
export const CHATGPT_ERROR_CODES = [
  'consent_inactive',
  'origin_refused',
  'user_mismatch',
  'signin_required',
  'usage_limit',
  'busy',
  'upstream',
] as const;
export type ChatgptErrorCode = (typeof CHATGPT_ERROR_CODES)[number];

/** A ChatGPT turn longer than this has failed. */
export const CHATGPT_TURN_TIMEOUT_MS = 3 * 60 * 1000;

/** What the server tells a daemon about the consent on its link. */
export interface ChatgptConsentState {
  readonly active: boolean;
  readonly version: string;
}

/*
 * Routing a gemie's browser through its person's own computer (ADR 0053). The frames of a routed
 * connection are binary and live in `@gemies/os-protocol` (`egress.ts`); what is here is consent,
 * and the limits this server holds a computer to whatever its daemon does.
 */

/** The wording of the consent the person accepted in Settings; a new wording is a new version. */
export const EGRESS_CONSENT_VERSION = '2026-12-04.1';
/** New connections a computer carries per minute. */
export const EGRESS_MAX_OPENS_PER_MINUTE = 600;
/** Bytes a computer carries per UTC day, both directions together. */
export const EGRESS_MAX_BYTES_PER_DAY = 2 * 1024 * 1024 * 1024;
/** A routed session whose tunnel carried nothing for this long is ended. */
export const EGRESS_TUNNEL_IDLE_MS = 20 * 60 * 1000;
/** Routed browser sessions one computer carries at once. */
export const EGRESS_MAX_TUNNELS = 6;
/** What the audit log keeps of a computer's routing. */
export const EGRESS_EVENT_KINDS = ['enabled', 'disabled', 'session'] as const;
export type EgressEventKind = (typeof EGRESS_EVENT_KINDS)[number];
/** Why routing was switched off: the person here or on the computer, or the connection changing. */
export const EGRESS_DISABLE_REASONS = [
  'settings',
  'computer',
  'removed',
  'reconnected',
  'switched',
] as const;
export type EgressDisableReason = (typeof EGRESS_DISABLE_REASONS)[number];

/*
 * Per-turn checkpoints of an external agent's folder (ADR 0052).
 *
 * The snapshots themselves are hidden git refs on the person's computer, taken by the daemon
 * (`packages/cli/src/checkpoints`, which mirrors these shapes by hand). Gemies keeps what each write
 * turn changed, and asks the daemon to put the folder back.
 */

/** The tool name of the step a conversation keeps for a turn's checkpoint. */
export const EXTERNAL_CHECKPOINT_TOOL = 'Checkpoint';

/** A checkpoint id as the daemon makes it. */
export const EXTERNAL_CHECKPOINT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** How long a checkpoint is kept, here and as refs on the computer. */
export const EXTERNAL_CHECKPOINT_RETENTION_SECONDS = 30 * 24 * 60 * 60;

/** The most checkpoints of one conversation a list returns, newest ones. */
export const EXTERNAL_CHECKPOINTS_LISTED_MAX = 50;

/** The most patch characters one list carries; older turns past it keep their stats only. */
export const EXTERNAL_CHECKPOINTS_PATCH_MAX_CHARS = 2_000_000;

/**
 * Why a revert is refused, before anything is touched; `failed` is the one that may have stopped
 * part way. The daemon says all but `already_reverted`.
 */
export const EXTERNAL_REVERT_REFUSALS = [
  'busy',
  'conflict',
  'head_moved',
  'ignore_rules_changed',
  'session_not_rewindable',
  'shared_checkout',
  'missing',
  'unsupported',
  'folder',
  'failed',
] as const;
export type ExternalRevertRefusal = (typeof EXTERNAL_REVERT_REFUSALS)[number];

/** What one write turn changed, as the relay read it from the daemon. */
export interface ExternalCheckpoint {
  readonly id: string;
  readonly changes: readonly ExternalFileChange[];
  /** How many files changed; more than `changes` lists when there were too many. */
  readonly files: number;
  /** Another write turn ran in the same folder meanwhile. */
  readonly shared: boolean;
  /** The CLI's conversation can be started again without this turn. */
  readonly rewindable: boolean;
}

export interface ExternalRevertRequest {
  readonly conversationId: string;
  /** The session's folder, as its turns were sent it; absent, where the agent was paired. */
  readonly cwd?: string;
  /** The turn to go back to before, then every later one, oldest first. */
  readonly checkpointIds: readonly string[];
}

export type ExternalRevertResult =
  | { readonly ok: true; readonly paths: readonly string[] }
  | {
      readonly ok: false;
      readonly reason: ExternalRevertRefusal;
      readonly paths?: readonly string[];
    };

/** Frames the server sends to the daemon. */
export type ServerFrame =
  | {
      type: 'auth-ok';
      agentId: string;
      /** What this Gemies can do beyond the first protocol: `approvals` (ADR 0043 §5). */
      features?: string[];
      /** Only for a `chatgpt` link (ADR 0047): whether the person's consent is active here. */
      consent?: ChatgptConsentState;
    }
  /**
   * Whether the person switched routing on for this computer (ADR 0053), sent after `auth-ok` and on
   * every change. `consentAt` is when, so a daemon knows whether its own refusal is newer;
   * `publicAddress` is where this connection comes from, which the daemon refuses to dial.
   */
  | { type: 'egress'; active: boolean; consentAt?: string; publicAddress?: string }
  | { type: 'auth-error'; reason: string }
  | {
      type: 'turn';
      turnId: string;
      /** What to answer: the latest message, framed for the agent. */
      task: string;
      /**
       * Names the conversation this turn belongs to (a conversation id), so the daemon can resume
       * the CLI's own session for it. Absent for turns that are not part of one (a room, a conversation between gemies).
       */
      threadKey?: string;
      /**
       * The folder a session opened from the app works in (ADR 0043). The daemon honours it only
       * inside the roots its owner allowed on that computer; absent, it works where it always did.
       */
      cwd?: string;
      /**
       * The CLI's own id of a session begun in a terminal that this conversation continues
       * (ADR 0043 §4). The daemon uses it only when it has kept no session for the conversation.
       */
      resumeId?: string;
      history: readonly ChatTurn[];
    }
  /** Asks the daemon which sessions its CLI already has, in the folders that computer allows. */
  | { type: 'list-sessions'; requestId: string }
  | { type: 'cancel'; turnId: string }
  /** The person's answer to an `approval-request`. */
  | ({ type: 'approval'; requestId: string } & ExternalApprovalAnswer)
  /** Put the folder back to before a turn of a conversation, and its later ones (ADR 0052). */
  | ({ type: 'revert'; requestId: string } & ExternalRevertRequest)
  /** A `chatgpt` link's consent changed in Settings (ADR 0047). */
  | ({ type: 'consent' } & ChatgptConsentState)
  /**
   * One ChatGPT turn (ADR 0047): the person's own one-to-one chat, answered by their own plan. The
   * daemon re-checks `origin` and `userId` itself and refuses anything else.
   */
  | {
      type: 'chatgpt-turn';
      turnId: string;
      origin: typeof CHATGPT_TURN_ORIGIN;
      /** The Oxy account of the link's owner. */
      userId: string;
      instructions?: string;
      input: readonly ChatTurn[];
    }
  | { type: 'revoked' };

/**
 * Frames the daemon sends to the server. `auth` presents the agent's own credential, which redeeming
 * its pairing code returned (ADR 0038); nothing of the person's Oxy session reaches the relay.
 *
 * `token` is the retired form (Codea 3.x): the person's Oxy session. The relay still takes it for a
 * link paired before credentials existed, and for nothing else, until production holds none.
 */
export type DaemonFrame =
  | { type: 'auth'; agentId: string; credential?: string; token?: string }
  | { type: 'delta'; turnId: string; text: string }
  | { type: 'end'; turnId: string; text?: string }
  | { type: 'error'; turnId: string; message: string; code?: string }
  /** The person withdrew consent on the computer (ADR 0047). */
  | { type: 'consent'; active: false }
  /**
   * What this computer allows (ADR 0053): `allowed` while its own consent is on. `revoke` when it
   * was taken back after the person's consent here, which switches routing off here too. A daemon
   * can only withdraw, never switch on.
   */
  | { type: 'egress-state'; allowed: boolean; revoke?: boolean }
  | { type: 'activity'; turnId: string; activity: unknown }
  /** What a write turn changed, before its `end` or `error` (ADR 0052). */
  | { type: 'checkpoint'; turnId: string; checkpoint: unknown }
  | { type: 'reverted'; requestId: string; ok: unknown; reason?: unknown; paths?: unknown }
  | {
      type: 'approval-request';
      turnId: string;
      requestId: string;
      tool: string;
      summary?: string;
      expiresAt: string;
    }
  | { type: 'approval-resolved'; turnId: string; requestId: string; decision: string }
  | {
      type: 'sessions';
      requestId: string;
      sessions: readonly unknown[];
      /** The folders this computer allows sessions in (ADR 0043 §3). Absent on an older daemon. */
      roots?: readonly unknown[];
    };
