import {
  Client,
  GatewayIntentBits,
  Events,
  Partials,
  ChannelType,
  PermissionFlagsBits,
} from 'discord.js';
import { randomUUID } from 'node:crypto';
import type { BotAdapter } from '../types';
import { APIClient } from '../../shared/api-client';
import {
  initCommands,
  registerSlashCommands,
  handleTextCommand,
  runModelCommand,
} from './commands';
import { currentModelLabel } from '../../shared/catalogue';
import { createLogger } from '../../shared/logger';

const apiClient = new APIClient('discord');
const logger = createLogger('Discord');

export class DiscordBotAdapter implements BotAdapter {
  name = 'discord-bot';
  private client: Client;

  constructor() {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.MessageContent,
      ],
      partials: [Partials.Channel],
    });
  }

  async initialize() {
    initCommands(apiClient);

    this.client.once(Events.ClientReady, async (c) => {
      logger.info(`Logged in as ${c.user.tag}`);
      await registerSlashCommands(this.client);
    });

    // Message handler
    this.client.on(Events.MessageCreate, async (message) => {
      if (message.author.bot) {
        if (
          message.author.id === this.client.user?.id &&
          typeof message.nonce === 'string' &&
          /^[\w-]{22}$/.test(message.nonce)
        ) {
          try {
            await apiClient.enqueueDiscordMessage({
              nonce: message.nonce,
              messageId: message.id,
              chatId: message.channelId,
            });
          } catch (error: unknown) {
            logger.error('Could not acknowledge Discord reply:', error);
          }
        }
        return;
      }

      const isDirect = message.channel.type === ChannelType.DM;
      if (!isDirect && !message.guildId) return;
      const botId = this.client.user?.id;
      if (!botId) return;
      const stripped = message.mentions.users.has(botId)
        ? message.content.replace(new RegExp(`<@!?${botId}>`, 'g'), '')
        : message.content;
      const content = stripped.trim();
      if (!content) return;
      try {
        const command = isDirect ? /^[!/](\w+)\s*(.*)/.exec(content) : null;
        if (
          command &&
          (await handleTextCommand(message, command[1].toLowerCase(), command[2].trim()))
        )
          return;
        await apiClient.enqueueDiscordMessage({
          messageId: message.id,
          chatId: message.channelId,
          platformUserId: message.author.id,
          displayName: message.author.displayName || message.author.username,
          serverId: message.guildId ?? undefined,
          isDirect,
          mentionsBot: stripped !== message.content,
          text: content,
        });
      } catch (error: unknown) {
        logger.error('Could not enqueue Discord message:', error);
      }
    });

    // Slash command interactions
    this.client.on(Events.InteractionCreate, async (interaction) => {
      if (!interaction.isChatInputCommand()) return;
      const { commandName } = interaction;

      switch (commandName) {
        case 'link': {
          await interaction.deferReply({ ephemeral: true });
          const guildId = interaction.guildId;
          const server = interaction.options.getString('scope') === 'server';
          if (server && !guildId) {
            await interaction.editReply('Run this command in the server you want to link.');
            break;
          }
          if (
            guildId &&
            !interaction.memberPermissions?.has(
              server ? PermissionFlagsBits.ManageGuild : PermissionFlagsBits.ManageChannels,
            )
          ) {
            await interaction.editReply('You need permission to manage this channel or server.');
            break;
          }
          try {
            const result = await apiClient.linkDiscordGemie({
              code: interaction.options.getString('code', true),
              platformUserId: interaction.user.id,
              scope: guildId ? (server ? 'server' : 'channel') : 'dm',
              targetId: guildId ? (server ? guildId : interaction.channelId) : interaction.user.id,
            });
            const replies = {
              linked: 'Gemie linked.',
              occupied: 'A gemie is already linked here. Remove its binding in Gemies first.',
              invalid: 'This code is invalid, expired or already used. Generate another in Gemies.',
              unlinked: 'Link your Oxy account first. Send /start by DM to get a sign-in link.',
            };
            await interaction.editReply(replies[result]);
          } catch {
            await interaction.editReply('Could not link the gemie. Try again.');
          }
          break;
        }
        case 'start':
          await interaction.reply({ content: 'Setting up...', ephemeral: true });
          try {
            const dm = await interaction.user.createDM();
            await apiClient.createOrUpdateBotUser({
              platformUserId: interaction.user.id,
              chatId: dm.id,
            });
            const { authUrl } = await apiClient.requestAuthToken(interaction.user.id);
            await dm.send(`Link your Alia account: ${authUrl}`);
            await interaction.editReply('Check your DMs!');
          } catch {
            await interaction.editReply('Please enable DMs from server members.');
          }
          break;

        case 'status':
          await interaction.deferReply({ ephemeral: true });
          try {
            const botUser = await apiClient.getBotUser(interaction.user.id);
            if (!botUser?.isLinked) {
              await interaction.editReply('Not linked. Use /start to connect.');
            } else {
              // The model row is omitted only when the catalogue could not be read.
              const catalogue = await apiClient.fetchCatalogue();
              const modelLabel =
                catalogue === null ? null : currentModelLabel(botUser.preferredModel, catalogue);
              await interaction.editReply(
                modelLabel === null ? 'Connected' : `Connected | Model: ${modelLabel}`,
              );
            }
          } catch {
            await interaction.editReply('Error checking status.');
          }
          break;

        case 'new':
          await interaction.deferReply({ ephemeral: true });
          try {
            await apiClient.updateConversation(interaction.user.id, randomUUID());
            await interaction.editReply('New conversation started!');
          } catch {
            await interaction.editReply('Error starting new conversation.');
          }
          break;

        case 'model':
          await interaction.deferReply({ ephemeral: true });
          try {
            const botUser = await apiClient.getBotUser(interaction.user.id);
            if (!botUser?.isLinked) {
              await interaction.editReply('Not linked. Use /start to connect.');
              break;
            }
            await interaction.editReply(
              await runModelCommand(
                interaction.user.id,
                botUser.preferredModel,
                interaction.options.getString('model'),
              ),
            );
          } catch {
            await interaction.editReply('Error with the model command.');
          }
          break;

        case 'help':
          await interaction.reply({
            embeds: [
              {
                title: 'Alia AI - Discord Bot',
                description: 'DM me or @mention me to chat!',
                color: 0x5865f2,
                fields: [
                  { name: '/start', value: 'Link account' },
                  { name: '/status', value: 'Check status' },
                  { name: '/link', value: 'Link a gemie using a code from its editor' },
                  { name: '/new', value: 'New conversation' },
                  { name: '/model [text]', value: 'Choose the model Alia answers with' },
                  { name: '/logout', value: 'Disconnect' },
                ],
              },
            ],
            ephemeral: true,
          });
          break;

        case 'logout':
          await interaction.deferReply({ ephemeral: true });
          try {
            await apiClient.logoutUser(interaction.user.id);
            await interaction.editReply('Logged out. Use /start to reconnect.');
          } catch {
            await interaction.editReply('Error logging out.');
          }
          break;
      }
    });

    this.client.on(Events.Error, (error) => {
      logger.error('Client error:', error);
    });

    await this.client.login(process.env.DISCORD_BOT_TOKEN);
  }

  /**
   * `destroy()` is async: it closes the gateway shards. Not awaiting it let a
   * failed close become an unhandled rejection (fatal on Node) and let the
   * shutdown sequence move on to closing the Postgres pool while the shards
   * were still closing.
   */
  async shutdown() {
    await this.client.destroy();
  }
}
