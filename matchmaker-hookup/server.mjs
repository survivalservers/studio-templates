// Matchmaker hookup for Survival Servers Studio: your matchmaker asks this small service for a game server per match,
// and it answers with the address players join. It also takes the API's webhooks, so a crashed match is known at once.
// Node 20 or newer, no packages. Run: SS_API_KEY=... SS_APP=... MATCH_SECRET=... node server.mjs
//
//   POST /matches   {"match_id": "m-123", "region": "europe-west"}   Authorization: Bearer <MATCH_SECRET>
//     -> 200 {"match_id": "m-123", "game_server": "gs_...", "address": {...}}
//     The match ID is the start's Idempotency-Key, so asking twice for one match never starts two game servers.
//   POST /webhooks  the API's signed webhook (Standard Webhooks); a crash calls onCrash.
//
// Your API key stays here, on your backend. Never send it to a game client or a web page.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer as httpServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const MAX_BODY = 64 * 1024;

/** Reads a request's body as text, at most MAX_BODY bytes. */
function readBody(req) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const parts = [];
		req.on('data', (c) => {
			size += c.length;
			if (size > MAX_BODY) {
				reject(new Error('too large'));
				req.destroy();
				return;
			}
			parts.push(c);
		});
		req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
		req.on('error', reject);
	});
}

function send(res, status, body) {
	res.writeHead(status, { 'Content-Type': 'application/json' });
	res.end(body === undefined ? '' : JSON.stringify(body));
}

function same(a, b) {
	const x = Buffer.from(String(a));
	const y = Buffer.from(String(b));
	return x.length === y.length && timingSafeEqual(x, y);
}

/** Checks a Standard Webhooks signature: the key is the secret after whsec_, base64; the signed text is id.timestamp.body. */
export function verifyWebhook(secret, headers, body, now = Date.now()) {
	const id = headers['webhook-id'];
	const ts = headers['webhook-timestamp'];
	const sigs = headers['webhook-signature'];
	if (!secret || !id || !ts || !sigs) return false;
	if (!/^\d+$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > 5 * 60) return false;
	const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
	const want = createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64');
	return String(sigs).split(' ').some((part) => {
		const [v, sig] = part.split(',');
		return v === 'v1' && sig !== undefined && same(sig, want);
	});
}

/**
 * The hookup as a Node HTTP server (not yet listening).
 * options: apiKey, app, matchSecret (required); api (the API's address), webhookSecret, onCrash(event), fetch.
 */
export function createServer(options) {
	const { apiKey, app, matchSecret } = options;
	if (!apiKey || !app || !matchSecret) throw new Error('SS_API_KEY, SS_APP and MATCH_SECRET are all needed');
	const api = String(options.api || 'https://studio.survivalservers.com').replace(/\/+$/, '');
	const call = options.fetch || fetch;
	const onCrash = options.onCrash || ((e) => console.log(`match ${e.data?.labels?.match ?? '?'} crashed on ${e.data?.id}`));
	const seen = new Set(); // webhook IDs already handled: a repeat delivery is answered and dropped

	async function startMatch(req, res) {
		const auth = req.headers.authorization || '';
		if (!same(auth, `Bearer ${matchSecret}`)) return send(res, 401, { error: 'Send Authorization: Bearer <MATCH_SECRET>.' });
		let body;
		try {
			body = JSON.parse(await readBody(req));
		} catch {
			return send(res, 400, { error: 'Send {"match_id": "...", "region": "..."} as JSON.' });
		}
		const matchId = typeof body.match_id === 'string' ? body.match_id.trim() : '';
		if (!/^[A-Za-z0-9._:-]{1,100}$/.test(matchId)) return send(res, 422, { error: 'match_id: 1 to 100 letters, digits, dots, dashes, colons or underscores.' });
		const start = { app, labels: { match: matchId } };
		if (typeof body.region === 'string' && body.region) start.placement = { regions: [body.region] };
		const r = await call(`${api}/v0/game-servers`, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${apiKey}`,
				'Content-Type': 'application/json',
				Accept: 'application/json',
				// One match, one game server: a retry of the same match gets the same game server back.
				'Idempotency-Key': `match-${matchId}`,
			},
			body: JSON.stringify(start),
		});
		const answer = await r.json().catch(() => ({}));
		if (!r.ok) return send(res, r.status === 429 || r.status >= 500 ? 503 : 502, { error: answer.detail || `The API answered ${r.status}.`, code: answer.code });
		return send(res, 200, { match_id: matchId, game_server: answer.id, region: answer.region, address: answer.address });
	}

	async function webhook(req, res) {
		let raw;
		try {
			raw = await readBody(req);
		} catch {
			return send(res, 413);
		}
		if (!verifyWebhook(options.webhookSecret, req.headers, raw)) return send(res, 401, { error: 'bad signature' });
		const id = req.headers['webhook-id'];
		if (seen.has(id)) return send(res, 204);
		seen.add(id);
		if (seen.size > 10000) seen.delete(seen.values().next().value);
		let event;
		try {
			event = JSON.parse(raw);
		} catch {
			return send(res, 400);
		}
		if (event.type === 'game_server.stopped' && event.data?.exit?.crashed) await onCrash(event);
		return send(res, 204);
	}

	return httpServer((req, res) => {
		const path = new URL(req.url, 'http://local').pathname;
		const handle = req.method === 'POST' && path === '/matches' ? startMatch : req.method === 'POST' && path === '/webhooks' ? webhook : null;
		if (!handle) return send(res, 404, { error: 'POST /matches or POST /webhooks' });
		handle(req, res).catch((e) => {
			console.error(e);
			if (!res.headersSent) send(res, 502, { error: 'The API could not be reached.' });
		});
	});
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	const env = process.env;
	const server = createServer({
		apiKey: env.SS_API_KEY, app: env.SS_APP, matchSecret: env.MATCH_SECRET, api: env.SS_API, webhookSecret: env.SS_WEBHOOK_SECRET,
	});
	const port = Number(env.PORT || 8080);
	server.listen(port, () => console.log(`matchmaker hookup on :${port}`));
}
