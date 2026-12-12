# Live ops dashboard

One page for your team on [Survival Servers Studio](https://studio.survivalservers.com/): your persistent servers
with their region, state, players and address, and how many players and game servers are running right now. It
refreshes every 30 seconds.

A small backend serves the page and gives it a browser token, so your API key never reaches the browser. It needs
Node 20 or newer and no packages. The page, `index.html`, has the starter kit inside it and needs no other file.
Apache-2.0.

## Run it

1. In the panel, open **My Account**, then its **Developer** tab. Under **Allowed websites**, add the address this
   page will have, such as `https://ops.yourgame.example`.
2. Start the backend there:

   ```sh
   SS_API_KEY=gsk_live_... SS_WEBSITE=https://ops.yourgame.example node server.mjs
   ```

   It listens on port 8080. Serve it at that https address.

## Settings

| Name | Default | What it does |
|---|---|---|
| `SS_API_KEY` | (required) | An API key with `game_servers:read` and `persistent_servers:read`. It stays on this backend. |
| `SS_WEBSITE` | (required) | This page's own `https://` address, exactly as it is in Allowed websites |
| `SS_API` | `https://studio.survivalservers.com` | The API's address |
| `PORT` | `8080` | The port it listens on |

## Caution

Anyone who opens this page can read what it shows. Put it behind your own sign-in.

A browser token reads your game servers, persistent servers, their players and regions for 15 minutes, and only
from the website it was made for.

## Build it with an AI tool

This folder has AGENTS.md, CLAUDE.md and MCP settings for Claude Code, Codex, Cursor and VS Code. They start the
`survivalservers` command-line tool, which reads your key from `GS_API_KEY`: the AI tool's key, not this template's
`SS_API_KEY`. Open the folder in your tool and ask, for example:

> Using the Survival Servers live ops dashboard template and the starter kit's classes, add a tile with the number
> of persistent servers that are paused, and a region filter above the table. Keep every name set as text.

## Test

```sh
node --test
```

The tests run against a stand-in for the API on your computer. They need no account and no game servers.

## Links

- [Persistent servers](https://studio.survivalservers.com/docs/concepts/persistent-servers/)
- [API keys and roles](https://studio.survivalservers.com/docs/account/api-keys-and-roles/)

## License

Apache-2.0.
