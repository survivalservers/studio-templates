# Matchmaker hookup

A small service between your matchmaker and [Survival Servers Studio](https://studio.survivalservers.com/). When a
match is made, your matchmaker asks it for a game server and gets back the address players join. When a match's
game server crashes, it hears about it at once.

It needs Node 20 or newer and no packages. Apache-2.0.

## Run it

```sh
SS_API_KEY=gsk_live_... SS_APP=my-game MATCH_SECRET=a-long-random-text node server.mjs
```

It listens on port 8080.

## Settings

| Name | Default | What it does |
|---|---|---|
| `SS_API_KEY` | (required) | An API key with `game_servers:write`. Keep it on this service, never in a game client or web page. |
| `SS_APP` | (required) | Your app's ID or short name |
| `MATCH_SECRET` | (required) | A long random text your matchmaker sends as `Authorization: Bearer ...` |
| `SS_WEBHOOK_SECRET` | none | Your webhook endpoint's `whsec_...` secret, if you point one at `/webhooks` |
| `SS_API` | `https://studio.survivalservers.com` | The API's address |
| `PORT` | `8080` | The port it listens on |

## Ask for a game server

```sh
printf 'Authorization: Bearer %s\n' "$MATCH_SECRET" |
curl -X POST http://localhost:8080/matches \
  -H @- -H "Content-Type: application/json" \
  -d '{"match_id": "m-123", "region": "europe-west"}'
```

The answer has `match_id`, `game_server`, `region` and `address` (its IP addresses and named ports). The game server
gets the label `match` with your match ID.

Each start sends `Idempotency-Key: match-<match_id>`, so a retry for the same match never starts a second game
server. A match ID is 1 to 100 letters, digits, dots, dashes, colons or underscores.

## Hear about crashes

1. Add a webhook endpoint for `game_server.stopped`, pointed at `https://your-service/webhooks`.
2. Set `SS_WEBHOOK_SECRET` to its secret.

Each delivery's signature is checked and repeats are dropped. A crashed match calls `onCrash`, which prints a line.
To requeue the players, pass your own `onCrash` to `createServer`.

## Build it with an AI tool

This folder has AGENTS.md, CLAUDE.md and MCP settings for Claude Code, Codex, Cursor and VS Code. They start the
`survivalservers` command-line tool, which reads your key from `GS_API_KEY`: the AI tool's key, not this template's
`SS_API_KEY`. Open the folder in your tool and ask, for example:

> Using the Survival Servers matchmaker hookup template, add `DELETE /matches/{id}` that stops the match's game
> server with `POST /v0/game-servers/{id}/stop`, keeping the API key on the server and the same MATCH_SECRET check.

## Test

```sh
node --test
```

The tests run against a stand-in for the API on your computer. They need no account and no game servers.

## Links

- [Start matches from your backend](https://studio.survivalservers.com/docs/guides/start-matches-from-your-backend/)
- [Webhooks](https://studio.survivalservers.com/docs/guides/webhooks/)

## License

Apache-2.0.
