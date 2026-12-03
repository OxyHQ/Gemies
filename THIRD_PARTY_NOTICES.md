# Third-party notices

## OpenMausBot

Selected agent-runtime algorithms are adapted from OpenMausBot commit
`0a17fa5759e7b77ce4c3a0326109ca342da9c260`.

Copyright Milind Soni and OpenMausBot contributors. Licensed under the Apache
License, Version 2.0. See https://github.com/milind-soni/OpenMausBot/blob/0a17fa5759e7b77ce4c3a0326109ca342da9c260/LICENSE.

Only files outside OpenMausBot's `enterprise/` directory are eligible for reuse.

## Connectors store data

The connectors store (`packages/api/src/lib/connector-catalogue/`) copies the listings of two public
catalogues of remote MCP servers:

- **Docker MCP Registry** (https://github.com/docker/mcp-registry): server names, descriptions,
  icons and remote endpoints from its `servers/*/server.yaml`. Copyright (c) 2025 Docker. Licensed
  under the MIT License. See https://github.com/docker/mcp-registry/blob/main/LICENSE.
- **Data from the Official MCP Registry** (https://registry.modelcontextprotocol.io): dedicated to
  the public domain under CC0 1.0 by its terms of service (§10). No partnership with or endorsement
  by the Model Context Protocol project is implied.

## Code-change diff viewer

The viewer for the files an external agent changed (`packages/sdk/src/components/diff/`,
`packages/app/src/features/chat/ui/diff/`, `packages/api/src/lib/external-agents/file-changes.ts`)
uses these libraries, none of them modified, and adapts code from T3 Code:

- **`@pierre/diffs`** 1.7.2, with its `@pierre/highlights`, `@pierre/theme`, `@pierre/theming` and
  `@pierre/patches` (https://github.com/pierrecomputer/pierre): the web app draws a patch with it,
  highlighted in a worker pool. Licensed under the Apache License, Version 2.0; the library's
  `LICENSE.md` ships in the package and the license is at
  https://www.apache.org/licenses/LICENSE-2.0. The web build publishes the package's own
  `worker/worker-portable.js` unmodified as `/diffs/worker-<version>.js`
  (`packages/app/scripts/copy-diffs-worker.mjs`); that file bundles `shiki`, `hast-util-to-html` and
  `lru_map`, each licensed under the MIT License (Copyright (c) their respective authors).
- **`diff`** 9.0.0 (https://github.com/kpdecker/jsdiff), which makes a patch from a file's text
  before and after an edit. BSD 3-Clause License, Copyright (c) 2009-2015, Kevin Decker
  <kpdecker@gmail.com>. All rights reserved. The full license text is in the package's `LICENSE`.

## T3 Code

The approval decision model of a coding CLI's permission questions (`packages/sdk/src/runtime/approvals.ts`,
`packages/sdk/src/components/ApprovalBar.tsx`, `packages/api/src/lib/external-agents/approvals.ts`) adapts
the design of T3 Code's approval prompts: the decisions approve, decline, cancel and "always allow this
session"; an agent's own option ids and labels passed through unchanged while built-in labels are
translated; every request can be declined; and the layout of the decline and approve actions beside the
secondary ones. The same license applies; no T3 Code source is vendored for it.

The patch normaliser (`packages/api/src/lib/external-agents/file-changes.ts`, after
`apps/web/src/lib/toolCallDiff.ts`) and the diff worker pool
(`packages/app/src/features/chat/ui/diff/diff-worker-pool.web.ts`, after
`apps/web/src/components/DiffWorkerPoolProvider.tsx`) are adapted from T3 Code
(https://github.com/pingdotgg/t3code), licensed under the MIT License, given below.

Algorithms of the `chatgpt` connection of `@gemies/cli` (Sign in with ChatGPT loopback sign-in and its
callback checks, token refresh and revocation policy, classification of token-sharing errors, and
the daemon's service-health and status reporting) are ported to plain TypeScript from T3 Code
(https://github.com/pingdotgg/t3code), files `apps/server/src/provider/CodexChatGptAuth.ts`,
`apps/server/src/provider/CodexManagedErrors.ts`, `packages/shared/src/codexAuthHandoff.ts`,
`apps/server/src/cloud/bootService.ts` and `apps/server/src/cli/service.ts`. No T3 Code package or
dependency is vendored or installed.

Comments on diff lines (`packages/sdk/src/runtime/thread/diff-comments.ts`,
`packages/sdk/src/components/diff/AnnotatedPatch.tsx`, `DiffCommentCards.tsx` and
`DiffCommentChips.tsx` beside it, `packages/app/diffs-viewer/`) adapt the design of T3 Code's review
comments: a comment annotated under the last line of the selection, kept in the composer draft and
shown as a context chip, and sent as a tagged block with its file, range and diff excerpt in a
fence sized to its contents; and the use of the diff library's line selection and gutter button. See
`apps/web/src/components/diffs/AnnotatableCodeView.tsx`,
`apps/web/src/components/diffs/DiffCommentAnnotation.tsx` and
`apps/web/src/reviewCommentContext.ts`. No T3 Code package or dependency is vendored or installed.

The heap attribution of the API (`packages/api/src/lib/observability/heap-attribution.ts`) is
adapted from T3 Code (https://github.com/pingdotgg/t3code),
`apps/server/src/observability/HeapAttribution.ts`, without Effect.

The per-turn checkpoints of `@gemies/cli` (`packages/cli/src/checkpoints/`) follow T3 Code's
checkpoint store (`apps/server/src/checkpointing/CheckpointStore.ts` and the checkpoint operations of
`apps/server/src/vcs/GitVcsDriver.ts`): a snapshot taken through a scratch copy of the index and kept
on a hidden ref, restored with `git restore`. No T3 Code source is vendored for it.

All of these are under this license:

```text
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
