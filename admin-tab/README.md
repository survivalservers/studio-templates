# Admin tab

A custom tab for [Survival Servers Studio](https://studio.survivalservers.com/) that puts player admin on your
persistent servers in the panel. It shows who's on, with Kick, Ban and Message for each player, a Save button, and
the game's recent console lines with a box to send your own.

It's one HTML file with the starter kit inside it: no packages, no build, no API key. The panel makes each call for
it. Apache-2.0.

## Add it

1. In the panel, open **Developers**, then **Custom tabs**. Add a tab named "Admin", shown on **Persistent
   servers**, with these calls:

   | Call | What the tab does with it |
   |---|---|
   | `getPersistentServer` | Reads the server's name, state and current run |
   | `getVersionProfile` | Reads the saved commands in the version's game profile |
   | `getPersistentServerPlayers` | Reads who's on |
   | `streamGameServerLogs` | Reads the recent console lines |
   | `sendPersistentServerCommand` | Sends Kick, Ban, Message, Save and your console lines |

2. Upload `index.html` as your tab's file. It holds everything it needs: a custom tab cannot load anything from
   another address.
3. Open one of your persistent servers. The tab is there, marked "Made by" your studio.

## Set your game's commands

Kick, Ban, Message and Save use the saved commands in your game profile with the IDs `kick`, `ban`, `message` and
`save`. When the profile has none, they send a console line instead. Set those lines at the top of `index.html`:

```js
const LINES = {
	kick: 'kick {player} {reason}',
	ban: 'ban {player} {reason}',
	message: 'tell {player} {text}',
	save: 'save',
};

const PLAYER = 'id'; // what your game's commands take for a player: 'id' or 'name'
```

## Caution

- The panel asks before every Kick, Ban, Message, Save and console line. "No" sends nothing.
- Only your studio's members see the tab, and each can do only what their role allows.
- A name or message with `;`, `|`, `"` or a line break is never put into a console line.
- Player names are shown as plain text, never as part of the page.

## Build it with an AI tool

This folder has AGENTS.md, CLAUDE.md and MCP settings for Claude Code, Codex, Cursor and VS Code. They start the
`survivalservers` command-line tool, which reads your key from `GS_API_KEY`. Open the folder in your tool and ask, for
example:

> Using the Survival Servers admin tab template, add a "Message everyone" box above the players that sends my
> game's `broadcast {text}` console line with `studio.command`. Keep every player name set as text, and every
> change going through the panel.

## Test

```sh
node --test
```

The tests read the page as it is. They need Node 20 or newer, and no account or game servers.

## Links

- [Game profiles](https://studio.survivalservers.com/docs/concepts/game-profiles/)
- [Persistent servers](https://studio.survivalservers.com/docs/concepts/persistent-servers/)
- [Build with AI](https://studio.survivalservers.com/docs/guides/build-with-ai/)

## License

Apache-2.0.
