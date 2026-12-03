import { EventEmitter } from 'node:events';
import type { Response } from 'express';

/** The frames a turn writes, in the shapes the API writes them. */
export const textFrame = (content: string) =>
  `data: ${JSON.stringify({ id: 'r', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`;
export const toolCallFrame = (id: string, name: string, args: object) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: null }] })}\n\n`;
export const toolResultFrame = (id: string, name: string, output: unknown) =>
  `event: alia.tool_result\ndata: ${JSON.stringify({ eventVersion: 1, tool_call_id: id, name, output })}\n\n`;
export const reasoningFrame = (content: string) =>
  `event: alia.reasoning\ndata: ${JSON.stringify({ eventVersion: 1, content })}\n\n`;
export const titleFrame = (title: string) =>
  `event: alia.title\ndata: ${JSON.stringify({ eventVersion: 1, title })}\n\n`;
export const DONE = 'data: [DONE]\n\n';
export const KEEPALIVE = ': keepalive\n\n';

/** What `id:` a written frame carries, or `null`. */
export const idOf = (frame: string): number | null => {
  const match = /^id: (\d+)\n/.exec(frame);
  return match ? Number(match[1]) : null;
};

/** The parts of `Response` the turn and the resume handler use, recording what is written. */
export function responseDouble() {
  const emitter = new EventEmitter();
  const written: string[] = [];
  const headers = new Map<string, string>();
  const res = Object.assign(emitter, {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    statusCode: 200,
    body: undefined as unknown,
    socket: { setNoDelay: () => undefined },
    setHeader(name: string, value: string) {
      headers.set(name.toLowerCase(), value);
      return res;
    },
    flushHeaders() {
      res.headersSent = true;
    },
    write(chunk: string) {
      res.headersSent = true;
      written.push(chunk);
      return true;
    },
    end() {
      res.writableEnded = true;
      emitter.emit('close');
    },
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(body: unknown) {
      res.body = body;
      res.writableEnded = true;
      return res;
    },
    get(name: string) {
      return headers.get(name.toLowerCase());
    },
  });
  return { res: res as unknown as Response & typeof res, written, headers };
}
