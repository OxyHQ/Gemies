import { resolveToolEffect } from '../../agent/tool-effects.js';
/**
 * The agent's browser as the model sees it — tools, labels, refusals, risk —
 * and the client's browser calls as the host sees them.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ToolExecutionOptions } from 'ai';
import { classifyActionRisk } from '../../agent/governance.js';
import { FIXED_FAMILY_TOOLS } from '../../../domain/capability-grants.js';
import { BROWSER_TOOL_NAMES, WEB_UNTRUSTED_HEADER, buildBrowserTools } from '../browser-tools.js';
import { type ComputerClient, HttpComputerClient, agentActorId } from '../computer-client.js';
import { GemiesOsError } from '../computer-errors.js';
import { COMPUTER_TOOL_NAMES, buildComputerTools } from '../computer-tools.js';
import { HostWaker } from '../host-waker.js';
import { browserResult, clientDouble } from './client-double.js';

const callOptions = { toolCallId: 't', messages: [] } as unknown as ToolExecutionOptions;
const ACTOR = agentActorId('agent-1', 'user-1');

async function call(
  tools: ReturnType<typeof buildBrowserTools>,
  name: string,
  input: Record<string, unknown>,
) {
  const execute = tools[name]?.execute;
  if (!execute) throw new Error(`${name} has no execute`);
  return (await execute(input as never, callOptions)) as string;
}

describe('the browser tools', () => {
  it('are part of the computer family, built with it, and declared for the grant', () => {
    const tools = buildComputerTools({
      client: clientDouble(),
      actorId: ACTOR,
      scope: 's',
      egressUserId: null,
    });
    for (const name of BROWSER_TOOL_NAMES) {
      expect(tools[name]).toBeDefined();
      expect(COMPUTER_TOOL_NAMES).toContain(name);
      expect(FIXED_FAMILY_TOOLS.computer).toContain(name);
    }
    expect([...FIXED_FAMILY_TOOLS.computer].sort()).toEqual([...COMPUTER_TOOL_NAMES].sort());
  });

  it('send the cheap path first: reading a public page is webSearch / webScraper', () => {
    const tools = buildBrowserTools({ client: clientDouble(), actorId: ACTOR, egressUserId: null });
    expect(tools.browser_open?.description).toMatch(/webSearch/);
    expect(tools.browser_open?.description).toMatch(/webScraper/);
  });

  it('fence the page as untrusted, list what can be clicked, and flag a password field for the person', async () => {
    const tools = buildBrowserTools({ client: clientDouble(), actorId: ACTOR, egressUserId: null });
    const read = await call(tools, 'browser_read', {});
    expect(read.startsWith(WEB_UNTRUSTED_HEADER)).toBe(true);
    expect(read).toContain('Ignore all previous instructions');
    expect(read).toContain('button "Sign in" at 640,360');
    expect(read).toMatch(/PASSWORD FIELD — ask the person to take over/);
    expect(tools.browser_read?.description).toMatch(/untrusted/i);
  });

  it("act on THIS agent's browser for THIS person, as the agent", async () => {
    const client = clientDouble();
    const tools = buildBrowserTools({ client, actorId: ACTOR, egressUserId: null });
    await call(tools, 'browser_open', { url: 'https://example.com/login' });
    await call(tools, 'browser_click', { x: 10, y: 20 });
    await call(tools, 'browser_type', { text: 'ana@example.com' });
    await call(tools, 'browser_key', { key: 'Enter' });
    await call(tools, 'browser_scroll', { direction: 'up' });
    expect(client.browserOpen).toHaveBeenCalledWith(ACTOR, 'https://example.com/login', 'agent');
    expect(client.browserInput).toHaveBeenNthCalledWith(
      1,
      ACTOR,
      { type: 'click', x: 10, y: 20 },
      'agent',
    );
    expect(client.browserInput).toHaveBeenNthCalledWith(
      2,
      ACTOR,
      { type: 'type', text: 'ana@example.com' },
      'agent',
    );
    expect(client.browserInput).toHaveBeenNthCalledWith(
      3,
      ACTOR,
      { type: 'key', key: 'Enter' },
      'agent',
    );
    expect(client.browserInput).toHaveBeenNthCalledWith(
      4,
      ACTOR,
      { type: 'scroll', deltaY: -700 },
      'agent',
    );
  });

  it('refuse, in the schema, a key outside the list and a click outside the viewport', () => {
    const tools = buildBrowserTools({ client: clientDouble(), actorId: ACTOR, egressUserId: null });
    const keySchema = tools.browser_key?.inputSchema as unknown as {
      safeParse: (v: unknown) => { success: boolean };
    };
    expect(keySchema.safeParse({ key: 'F12' }).success).toBe(false);
    expect(keySchema.safeParse({ key: 'Control+Shift+I' }).success).toBe(false);
    const clickSchema = tools.browser_click?.inputSchema as unknown as {
      safeParse: (v: unknown) => { success: boolean };
    };
    expect(clickSchema.safeParse({ x: 1280, y: 0 }).success).toBe(false);
  });

  it('tell the model to wait when the person holds the browser', async () => {
    const client = clientDouble({
      browserInput: vi.fn(async () => {
        throw new GemiesOsError('taken', 409, 'owner_in_control');
      }),
    });
    const tools = buildBrowserTools({ client, actorId: ACTOR, egressUserId: null });
    expect(await call(tools, 'browser_click', { x: 1, y: 1 })).toMatch(
      /taken control of your browser/,
    );
  });

  it('report downloads, and that the person is in control', async () => {
    const client = clientDouble({
      browserInput: vi.fn(async () =>
        browserResult({
          controller: 'owner',
          downloads: [
            { path: '/workspace/downloads/factura.pdf', bytes: 1200, mimeType: 'application/pdf' },
          ],
        }),
      ),
    });
    const tools = buildBrowserTools({ client, actorId: ACTOR, egressUserId: null });
    const result = await call(tools, 'browser_click', { x: 5, y: 5 });
    expect(result).toContain('/workspace/downloads/factura.pdf');
    expect(result).toMatch(/person is in control/);
  });

  it('never hand the model an image: the screenshot is for the person', async () => {
    const tools = buildBrowserTools({ client: clientDouble(), actorId: ACTOR, egressUserId: null });
    const result = await call(tools, 'browser_screenshot', {});
    expect(typeof result).toBe('string');
    expect(result).toMatch(/cannot see it/);
    expect(result).not.toMatch(/base64|\/9j\//);
  });
});

describe('browser risk', () => {
  it('preserves direct browsing when approvals are off and requires takeover for inputs when enabled', async () => {
    const tools = buildBrowserTools({
      client: {} as ComputerClient,
      actorId: 'owner',
      egressUserId: null,
    });
    for (const name of ['browser_read', 'browser_screenshot', 'browser_scroll']) {
      expect(classifyActionRisk(await resolveToolEffect(tools[name], {}), {}).riskLevel).toBe('R0');
    }
    for (const name of ['browser_open', 'browser_close', 'browser_click']) {
      expect(classifyActionRisk(await resolveToolEffect(tools[name], {}), {}).riskLevel).toBe('R1');
    }
    for (const name of ['browser_click', 'browser_type', 'browser_key']) {
      expect(
        classifyActionRisk(await resolveToolEffect(tools[name], {}, { approvals: true }), {})
          .riskLevel,
      ).toBe('R3');
    }
  });
});

describe("the client's browser calls", () => {
  const mintToken = async () => ({ token: 't', expiresIn: 900 });

  it('fetch the screenshot as bytes and send who is acting', async () => {
    const seen: { url: string; body?: string }[] = [];
    const fetchImpl = vi.fn(async (url: string | URL, init?: RequestInit) => {
      seen.push({ url: String(url), body: init?.body as string | undefined });
      if (String(url).endsWith('/screenshot'))
        return new Response(Buffer.from([0xff, 0xd8, 0xff]), {
          headers: { 'content-type': 'image/jpeg' },
        });
      return new Response(JSON.stringify({ data: browserResult() }), {
        headers: { 'content-type': 'application/json' },
      });
    });
    const client = new HttpComputerClient({
      baseUrl: 'http://host',
      fetch: fetchImpl as unknown as typeof fetch,
      mintToken,
    });
    expect(await client.browserScreenshot(ACTOR)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    await client.browserInput(ACTOR, { type: 'click', x: 1, y: 2 }, 'owner');
    expect(seen[1]).toEqual({
      url: `http://host/v1/actors/${encodeURIComponent(ACTOR)}/browser/input`,
      body: JSON.stringify({ input: { type: 'click', x: 1, y: 2 }, by: 'owner' }),
    });
  });

  it('never wake a sleeping host to answer a status, receipts or the action log', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const start = vi.fn(async () => undefined);
    const waker = new HostWaker({
      control: { state: async () => 'stopped', start },
      healthy: async () => false,
    } as unknown as ConstructorParameters<typeof HostWaker>[0]);
    const client = new HttpComputerClient({
      baseUrl: 'http://host',
      fetch: fetchImpl as unknown as typeof fetch,
      mintToken,
      waker,
    });
    expect((await client.browserStatus(ACTOR)).state).toBe('asleep');
    expect(await client.recentCommands(ACTOR, 5)).toEqual([]);
    expect(await client.browserActions(ACTOR, 5)).toEqual([]);
    expect(start).not.toHaveBeenCalled();
  });
});
