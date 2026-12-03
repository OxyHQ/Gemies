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

## T3 Code

Algorithms of the `chatgpt` connection of `@gemies/cli` (Sign in with ChatGPT loopback sign-in and its
callback checks, token refresh and revocation policy, classification of token-sharing errors, and
the daemon's service-health and status reporting) are ported to plain TypeScript from T3 Code
(https://github.com/pingdotgg/t3code), files `apps/server/src/provider/CodexChatGptAuth.ts`,
`apps/server/src/provider/CodexManagedErrors.ts`, `packages/shared/src/codexAuthHandoff.ts`,
`apps/server/src/cloud/bootService.ts` and `apps/server/src/cli/service.ts`. No T3 Code package or
dependency is vendored or installed.

Copyright (c) 2026 T3 Tools Inc.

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
