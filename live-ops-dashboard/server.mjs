// Live ops dashboard for Survival Servers Studio: one page that shows your persistent servers, game servers and players
// right now, for your own team. This small backend serves the page and hands it a browser token; your API key never
// leaves it. Node 20 or newer, no packages.
// Run: SS_API_KEY=... SS_WEBSITE=https://ops.yourgame.example node server.mjs
//
// A browser token reads game servers, persistent servers, their players and regions for 15 minutes, only from the
// website it was made for (one of your studio's Allowed websites, on My Account's Developer tab). Whoever opens
// this page can read what it shows: put it behind your own sign-in.
import { readFile } from 'node:fs/promises';
import { createServer as httpServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const PAGE = new URL('./index.html', import.meta.url);

/** The dashboard as a Node HTTP server (not yet listening). options: apiKey, website (required); api, fetch. */
export function createServer(options) {
	const { apiKey, website } = options;
	if (!apiKey || !/^https:\/\//.test(website || '')) throw new Error('SS_API_KEY and SS_WEBSITE (https://...) are both needed');
	const api = String(options.api || 'https://studio.survivalservers.com').replace(/\/+$/, '');
	const call = options.fetch || fetch;

	async function token(res) {
		const r = await call(`${api}/v0/browser-tokens`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify({ website }),
		});
		const a = await r.json().catch(() => ({}));
		res.writeHead(r.ok ? 200 : 502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
		// Only the token, its end and where it works go to the page, never anything of the key. A browser token works only
		// at the API location that made it, which its answer names (api_base); the API's own address only if it names none.
		res.end(JSON.stringify(r.ok ? { token: a.token, expires_at: a.expires_at, api: a.api_base || api } : { error: a.detail || `The API answered ${r.status}.` }));
	}

	return httpServer((req, res) => {
		const path = new URL(req.url, 'http://local').pathname;
		if (req.method === 'GET' && path === '/token') {
			token(res).catch(() => { res.writeHead(502); res.end('{"error":"The API could not be reached."}'); });
			return;
		}
		if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
			readFile(PAGE).then((html) => {
				res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
				res.end(html);
			});
			return;
		}
		res.writeHead(404, { 'Content-Type': 'text/plain' });
		res.end('Not found');
	});
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	const env = process.env;
	const server = createServer({ apiKey: env.SS_API_KEY, website: env.SS_WEBSITE, api: env.SS_API });
	const port = Number(env.PORT || 8080);
	server.listen(port, () => console.log(`live ops dashboard on :${port}`));
}
