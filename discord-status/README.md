# Discord status

A `/servers` slash command for your community's Discord that lists your persistent servers on
[Survival Servers Studio](https://studio.survivalservers.com/), with each one's name, state, region and players.
It runs as a Discord interactions endpoint, so there's no bot process to keep online.

It can also let your staff run your saved actions, such as "double XP weekend", with `/action`. That part is off
until you turn it on.

It needs Node 20 or newer and no packages. Apache-2.0.

## Run it

1. In the Discord Developer Portal, make an application and copy its public key.
2. Start this where Discord can reach it over HTTPS:

   ```sh
   SS_API_KEY=gsk_live_... DISCORD_PUBLIC_KEY=... node server.mjs
   ```

   It listens on port 8080.

3. Set the application's Interactions Endpoint URL to `https://your-host/interactions`.
4. Register a `/servers` command for the application, and add the application to your Discord server.

## Settings

| Name | Default | What it does |
|---|---|---|
| `SS_API_KEY` | (required) | An API key with `persistent_servers:read`. `/action` needs one more scope (below). Discord never sees it. |
| `DISCORD_PUBLIC_KEY` | (required) | Your Discord application's public key. A call it didn't sign, or signed over 5 minutes ago, is refused. |
| `DISCORD_GUILD_ID` | none | Your Discord server's ID. With `DISCORD_ACTION_ROLE`, it turns on `/action` there only. |
| `DISCORD_ACTION_ROLE` | none | The ID of the role whose members may run saved actions. With `DISCORD_GUILD_ID`, it turns on `/action`. |
| `SS_API` | `https://studio.survivalservers.com` | The API's address |
| `SS_PANEL` | `https://studio.survivalservers.com/app` | The panel's address, for links |
| `PORT` | `8080` | The port it listens on |

`/servers` lists up to 20 persistent servers. Names go out as plain text with mentions off, so a server's name
can't ping anyone.

## Saved actions from Discord

`/action` shows what the saved action you pick would do: how many servers, and how many players are on them now.
It runs only when you press **Run**. Then it shows the bulk action's state, and a second message when it ends. If
it's still going after 13 minutes, you get a panel link instead. Only the person who asked sees these messages.

- Only members of the role you name, in the Discord server you name, can use it. The role is checked again on Run.
- The Run button works once, for 2 minutes, and only for the person who asked.
- Only saved actions that restart servers or send a game command run from Discord. Wipes, rollouts and config
  changes stay in the panel.

To turn it on:

1. In Discord, turn on Developer Mode (User Settings > Advanced). Right-click your server and the role to copy
   their IDs. Use a role only your staff have, never `@everyone`.
2. In the panel, open **My Account**, then its **Developer** tab, and choose **New Key**. Under **Used For**, pick
   **Custom** and make a key just for this template:
   - Scopes `persistent_servers:read` and `saved_actions:run`.
   - Limited to the apps whose servers it may act on. It then sees only saved actions limited to those apps.
   - Limited to the address of the machine this runs on, with an end date.

   `saved_actions:run` runs only saved actions that restart servers or send a game command. It can't make, change
   or delete a saved action, or start any other bulk action. Keep this key here only, and replace it if it might
   have leaked.

3. Start it with both IDs:

   ```sh
   SS_API_KEY=gsk_live_... DISCORD_PUBLIC_KEY=... DISCORD_GUILD_ID=... DISCORD_ACTION_ROLE=... node server.mjs
   ```

4. Register the `/action` command for your application, beside `/servers`:

   ```json
   {
     "name": "action",
     "description": "Run one of our saved actions",
     "type": 1,
     "default_member_permissions": "0",
     "contexts": [0],
     "options": [{ "type": 3, "name": "name", "description": "The saved action", "required": true, "autocomplete": true }]
   }
   ```

   `"default_member_permissions": "0"` hides the command from everyone but your server's admins until they allow it
   for the role (Server Settings > Integrations). The template's own role check still decides.

Each run writes two lines to the console, one when it starts and one when it ends. Each line has the time, the
saved action, the bulk action, its state and counts, and the Discord user ID of whoever pressed Run. Your panel's
audit log names only the key, so this line is how you know who it was. It never holds the key or anything Discord
sent to answer with.

## Build it with an AI tool

This folder has AGENTS.md, CLAUDE.md and MCP settings for Claude Code, Codex, Cursor and VS Code. They start the
`survivalservers` command-line tool, which reads your key from `GS_API_KEY`: the AI tool's key, not this template's
`SS_API_KEY`. Open the folder in your tool and ask, for example:

> Using the Survival Servers Discord status template, add a `/players <name>` command that answers with the players
> on that persistent server (GET /v0/persistent-servers/{id}/players), names as plain text and no mentions.

> Using the Survival Servers Discord status template, make `/action` list only the saved actions whose name starts
> with "Discord:", and show their names without it. Keep the role check, the Run button and its 2 minutes as they are.

## Test

```sh
node --test
```

The tests use stand-ins for the API and for Discord, and a key pair made on your computer. They need no Discord and
no account.

## Links

- [Bulk actions](https://studio.survivalservers.com/docs/guides/bulk-actions/)
- [API keys and roles](https://studio.survivalservers.com/docs/account/api-keys-and-roles/)

## License

Apache-2.0.
