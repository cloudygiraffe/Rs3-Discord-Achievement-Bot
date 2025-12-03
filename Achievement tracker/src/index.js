import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { setTimeout as wait } from "timers/promises";
import dotenv from "dotenv";
import {
  ChannelType,
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder
} from "discord.js";
import { fetchRecentActivities } from "./runemetrics.js";

dotenv.config();

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const GUILD_ID = process.env.DISCORD_GUILD_ID;
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS || 300000);
const MAX_ACTIVITY_LINES = 5;

if (!TOKEN || !CLIENT_ID) {
  console.error("DISCORD_TOKEN and DISCORD_CLIENT_ID must be set in .env");
  process.exit(1);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_PATH = path.join(__dirname, "..", "data", "tracked-users.json");

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
let state = { guilds: {} };
let pollInFlight = false;

const commandBuilders = [
  new SlashCommandBuilder()
    .setName("track")
    .setDescription("Track RuneScape 3 achievements and activities.")
    .addSubcommand((sub) =>
      sub
        .setName("add")
        .setDescription("Start tracking a player.")
        .addStringOption((opt) =>
          opt
            .setName("username")
            .setDescription("RuneScape display name")
            .setRequired(true)
        )
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("Channel for updates (defaults to current)")
            .addChannelTypes(
              ChannelType.GuildText,
              ChannelType.GuildAnnouncement,
              ChannelType.PublicThread
            )
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("remove")
        .setDescription("Stop tracking a player.")
        .addStringOption((opt) =>
          opt
            .setName("username")
            .setDescription("RuneScape display name")
            .setRequired(true)
        )
    )
    .addSubcommand((sub) => sub.setName("list").setDescription("Show tracked players."))
    .addSubcommand((sub) =>
      sub
        .setName("check")
        .setDescription("Show the latest activities for a player.")
        .addStringOption((opt) =>
          opt
            .setName("username")
            .setDescription("RuneScape display name")
            .setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("channel")
        .setDescription("Set the channel used for automatic updates.")
        .addChannelOption((opt) =>
          opt
            .setName("channel")
            .setDescription("Text channel for updates")
            .setRequired(true)
            .addChannelTypes(
              ChannelType.GuildText,
              ChannelType.GuildAnnouncement,
              ChannelType.PublicThread
            )
        )
    )
];

const commands = commandBuilders.map((command) => command.toJSON());

async function loadState() {
  await fs.mkdir(path.dirname(DATA_PATH), { recursive: true });
  try {
    const raw = await fs.readFile(DATA_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && parsed.guilds ? parsed : { guilds: {} };
  } catch (error) {
    if (error.code === "ENOENT") {
      return { guilds: {} };
    }
    throw error;
  }
}

async function saveState() {
  await fs.writeFile(DATA_PATH, JSON.stringify(state, null, 2), "utf8");
}

function ensureGuildState(guildId) {
  if (!state.guilds[guildId]) {
    state.guilds[guildId] = { channelId: null, users: {} };
  }
  return state.guilds[guildId];
}

function normalizeName(name) {
  return name.trim().toLowerCase();
}

function isTextChannel(channel) {
  if (!channel) return false;
  const allowedTypes = new Set([
    ChannelType.GuildText,
    ChannelType.GuildAnnouncement,
    ChannelType.PublicThread,
    ChannelType.PrivateThread
  ]);
  return allowedTypes.has(channel.type);
}

function formatActivities(activities, limit = MAX_ACTIVITY_LINES) {
  return activities
    .slice(0, limit)
    .map((activity) => `• ${activity.date} — ${activity.text}`)
    .join("\n");
}

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  if (GUILD_ID) {
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
    console.log(`Slash commands registered for guild ${GUILD_ID}`);
  } else {
    console.log("No DISCORD_GUILD_ID set; registering global commands (propagation may take up to an hour).");
  }

  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  console.log("Global slash commands registered");
}

async function handleTrackCommand(interaction) {
  const subcommand = interaction.options.getSubcommand();
  if (!interaction.guildId) {
    await interaction.reply({ content: "Please use this bot in a server.", ephemeral: true });
    return;
  }

  const guildState = ensureGuildState(interaction.guildId);

  if (subcommand === "add") {
    await handleAdd(interaction, guildState);
  } else if (subcommand === "remove") {
    await handleRemove(interaction, guildState);
  } else if (subcommand === "list") {
    await handleList(interaction, guildState);
  } else if (subcommand === "check") {
    await handleCheck(interaction, guildState);
  } else if (subcommand === "channel") {
    await handleChannel(interaction, guildState);
  }
}

async function handleAdd(interaction, guildState) {
  const username = interaction.options.getString("username", true);
  const chosenChannel = interaction.options.getChannel("channel") || interaction.channel;

  if (!isTextChannel(chosenChannel)) {
    await interaction.reply({
      content: "Pick a text channel for updates.",
      ephemeral: true
    });
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  try {
    const { profile, activities } = await fetchRecentActivities(username);
    const normalized = normalizeName(profile.name || username);
    const latestId = activities[0]?.id ?? null;

    guildState.users[normalized] = {
      displayName: profile.name || username,
      lastActivityId: latestId,
      lastChecked: new Date().toISOString()
    };
    guildState.channelId = chosenChannel.id;
    state.guilds[interaction.guildId] = guildState;
    await saveState();

    const preview =
      activities.length > 0 ? formatActivities(activities, 1) : "No recent activity found.";

    await interaction.editReply(
      `Tracking **${profile.name || username}**. Updates will post in <#${chosenChannel.id}>.\nLast seen: ${preview}`
    );
  } catch (error) {
    console.error("Add error:", error);
    await interaction.editReply(`Failed to add tracker: ${error.message}`);
  }
}

async function handleRemove(interaction, guildState) {
  const username = interaction.options.getString("username", true);
  const key = normalizeName(username);

  if (!guildState.users[key]) {
    await interaction.reply({
      content: `\`${username}\` is not currently tracked.`,
      ephemeral: true
    });
    return;
  }

  delete guildState.users[key];
  await saveState();

  await interaction.reply({
    content: `Stopped tracking \`${username}\`.`,
    ephemeral: true
  });
}

async function handleList(interaction, guildState) {
  const users = Object.values(guildState.users || {});
  if (!users.length) {
    await interaction.reply({ content: "No players are being tracked here.", ephemeral: true });
    return;
  }

  const lines = users.map((user) => `• ${user.displayName}`);
  await interaction.reply({
    content: `Tracking ${users.length} player(s):\n${lines.join("\n")}`,
    ephemeral: true
  });
}

async function handleCheck(interaction, guildState) {
  const username = interaction.options.getString("username", true);
  await interaction.deferReply({ ephemeral: true });

  try {
    const { profile, activities } = await fetchRecentActivities(username);
    const body = activities.length ? formatActivities(activities) : "No recent activity found.";

    const key = normalizeName(profile.name || username);
    if (guildState.users[key]) {
      guildState.users[key].lastChecked = new Date().toISOString();
      await saveState();
    }

    await interaction.editReply(`Latest for **${profile.name || username}**:\n${body}`);
  } catch (error) {
    console.error("Check error:", error);
    await interaction.editReply(`Could not fetch activity: ${error.message}`);
  }
}

async function handleChannel(interaction, guildState) {
  const channel = interaction.options.getChannel("channel", true);
  if (!isTextChannel(channel)) {
    await interaction.reply({
      content: "Pick a text channel for updates.",
      ephemeral: true
    });
    return;
  }

  guildState.channelId = channel.id;
  await saveState();

  await interaction.reply({
    content: `Updates will now post in <#${channel.id}>.`,
    ephemeral: true
  });
}

async function pollAchievements() {
  if (pollInFlight) return;
  pollInFlight = true;
  let changed = false;

  try {
    for (const [guildId, guildState] of Object.entries(state.guilds || {})) {
      const channelId = guildState.channelId;
      if (!channelId) continue;

      const channel = await client.channels.fetch(channelId).catch(() => null);
      if (!isTextChannel(channel)) continue;

      const users = guildState.users || {};
      for (const [key, user] of Object.entries(users)) {
        try {
          const { activities } = await fetchRecentActivities(user.displayName || key);
          if (!activities.length) continue;

          const latestId = activities[0].id;
          if (!user.lastActivityId) {
            user.lastActivityId = latestId;
            changed = true;
            continue;
          }

          if (user.lastActivityId === latestId) {
            continue;
          }

          const newItems = [];
          for (const activity of activities) {
            if (activity.id === user.lastActivityId) break;
            newItems.push(activity);
          }

          user.lastActivityId = latestId;
          changed = true;

          if (!newItems.length) {
            continue;
          }

          const body = formatActivities(newItems.reverse(), MAX_ACTIVITY_LINES);
          await channel.send(
            `New RuneMetrics activity for **${user.displayName || key}**:\n${body}`
          );
        } catch (error) {
          console.error(`Poll error for ${key}:`, error.message);
        }

        await wait(500); // be gentle to the RuneMetrics API
      }
    }
  } finally {
    if (changed) {
      await saveState();
    }
    pollInFlight = false;
  }
}

async function main() {
  state = await loadState();
  await registerCommands();

  client.on("interactionCreate", async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    if (interaction.commandName === "track") {
      await handleTrackCommand(interaction);
    }
  });

  client.once("ready", () => {
    console.log(`Logged in as ${client.user.tag}`);
    setInterval(() => {
      pollAchievements().catch((error) => console.error("Poll failed:", error));
    }, POLL_INTERVAL_MS);
    pollAchievements().catch((error) => console.error("Initial poll failed:", error));
  });

  await client.login(TOKEN);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
