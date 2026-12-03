import type { ChannelPlugin, ChannelId } from './types.js';

const channels: ChannelPlugin[] = [];

export function registerChannel(plugin: ChannelPlugin): void {
  const existing = channels.findIndex((c) => c.id === plugin.id);
  if (existing !== -1) {
    channels[existing] = plugin;
  } else {
    channels.push(plugin);
  }
}

export function getChannel(id: ChannelId): ChannelPlugin | undefined {
  return channels.find((c) => c.id === id);
}

export function listChannels(): ChannelPlugin[] {
  return [...channels];
}

export function getConfiguredChannels(): ChannelPlugin[] {
  return channels.filter((c) => c.config.isConfigured());
}
