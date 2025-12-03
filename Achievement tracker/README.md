# RuneScape 3 Achievement Tracker Bot

Discord bot that monitors RuneScape 3 activity via RuneMetrics and posts new achievements/activities for tracked players.

## Features
- Slash commands (`/track`) to add/remove/list tracked RS3 accounts and set the update channel.
- Polls RuneMetrics on a schedule (default 5 minutes) and posts any new activities it finds.
- Supports tracking multiple players per guild and persists state in `data/tracked-users.json`.

## Prerequisites
- Node.js 18 or newer
- A Discord bot token and client ID

## Setup
1) Install dependencies:
```bash
npm install
```
2) Copy `.env.example` to `.env` and fill in the values:
- `DISCORD_TOKEN`: your bot token
- `DISCORD_CLIENT_ID`: your application/client ID
- `DISCORD_GUILD_ID` (optional): a server ID for instant command registration; without it, global commands can take up to an hour to appear.
- `POLL_INTERVAL_MS` (optional): polling interval in milliseconds (default 300000 = 5 minutes)
3) Start the bot:
```bash
npm start
```

## Commands (slash)
Use the `/track` command group:
- `/track add <username> [channel]` — start tracking a RuneScape display name; channel defaults to where you run the command.
- `/track remove <username>` — stop tracking a player.
- `/track list` — show tracked players for this server.
- `/track check <username>` — fetch the latest visible activities for a player on demand.
- `/track channel <channel>` — set the channel used for automatic updates.

## How it works
- RuneMetrics is queried for recent activities; the bot keeps the last seen activity ID per player to detect new items.
- New activity messages are sent to the configured update channel for each guild.
- Tracking data persists in `data/tracked-users.json`; deleting or editing this file resets state.

## Notes
- RuneMetrics can rate-limit or temporarily fail; the bot spaces requests slightly and logs poll errors to the console.
- The bot only responds in guilds (not DMs) and expects permissions to read/send messages in the chosen channel.
