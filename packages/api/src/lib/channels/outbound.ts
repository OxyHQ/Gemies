import { getChannel } from './registry.js';
import type { ChannelId } from './types.js';

function defaultChunker(text: string, limit: number): string[] {
  if (text.length <= limit) return [text];

  const chunks: string[] = [];
  const paragraphs = text.split(/\n\n+/);
  let current = '';

  for (const para of paragraphs) {
    if (para.length > limit) {
      if (current) {
        chunks.push(current.trim());
        current = '';
      }
      let remaining = para;
      while (remaining.length > limit) {
        const breakAt = remaining.lastIndexOf(' ', limit);
        const splitAt = breakAt > 0 ? breakAt : limit;
        chunks.push(remaining.slice(0, splitAt).trim());
        remaining = remaining.slice(splitAt).trim();
      }
      if (remaining) current = remaining;
    } else if (`${current}\n\n${para}`.trim().length > limit) {
      if (current) chunks.push(current.trim());
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }

  if (current.trim()) chunks.push(current.trim());
  return chunks.length ? chunks : [text.slice(0, limit)];
}

export function channelOutbound(channelId: ChannelId) {
  return getChannel(channelId)?.outbound;
}

export function chunkChannelReply(channelId: ChannelId, text: string): string[] {
  const channel = getChannel(channelId);
  if (!channel) throw new Error('Shared bot channel is unavailable');
  const chunker = channelOutbound(channelId)?.chunker ?? defaultChunker;
  return chunker(text, channel.meta.textChunkLimit).filter((chunk) => chunk.trim().length > 0);
}

export function providerRetryAfter(response: Response): number | undefined {
  if (response.status !== 429) return undefined;
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, 3_600_000) : undefined;
}
