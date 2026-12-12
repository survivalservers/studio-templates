# Live player map

One page that shows where the players on one of your persistent servers are, as they move, on
[Survival Servers Studio](https://studio.survivalservers.com/). Each player is a dot with a name, the map fits
everyone in view, and it refreshes every 5 seconds. Pick the persistent server at the top.

A small backend serves the page and gives it a browser token, so your API key never reaches the browser. It needs
Node 20 or newer and no packages. The page, `index.html`, has the starter kit inside it and needs no other file.
Apache-2.0.

Positions come from the game. The players list carries `x`, `y` and `z` in the game's own units when the game
reports them, through the local API's players call or the game profile. Until it does, the map is empty.

## Run it

1. In the panel, open **My Account**, then its **Developer** tab. Under **Allowed websites**, add the address this
   page will have, such as `https://map.yourgame.example`.
2. Start the backend there:

   ```sh
   SS_API_KEY=gsk_live_... SS_WEBSITE=https://map.yourgame.example node server.mjs
   ```

   It listens on port 8080. Serve it at that https address.

## Settings

| Name | Default | What it does |
|---|---|---|
| `SS_API_KEY` | (required) | An API key with `persistent_servers:read`. It stays on this backend. |
| `SS_WEBSITE` | (required) | This page's own `https://` address, exactly as it is in Allowed websites |
| `SS_API` | `https://studio.survivalservers.com` | The API's address |
| `PORT` | `8080` | The port it listens on |

## Caution

Anyone who opens this page can read what it shows, players' names and positions included. Put it behind your own
sign-in if those aren't for everyone.

A browser token reads your game servers, persistent servers, their players and regions for 15 minutes, and only
from the website it was made for.

## Build it with an AI tool

This folder has AGENTS.md, CLAUDE.md and MCP settings for Claude Code, Codex, Cursor and VS Code. They start the
`survivalservers` command-line tool, which reads your key from `GS_API_KEY`: the AI tool's key, not this template's
`SS_API_KEY`. Open the folder in your tool and ask, for example:

> Using the Survival Servers live player map template, draw my game's map image under the dots: the image covers
> x from -4000 to 4000 and y from -4000 to 4000 in game units. Keep north up and every name set as text.

## Test

```sh
node --test
```

The tests run against a stand-in for the API on your computer. They need no account and no game servers.

## Links

- [Local API](https://studio.survivalservers.com/docs/game-server/local-api/)
- [Game profiles](https://studio.survivalservers.com/docs/concepts/game-profiles/)
- [Persistent servers](https://studio.survivalservers.com/docs/concepts/persistent-servers/)

## License

Apache-2.0.
