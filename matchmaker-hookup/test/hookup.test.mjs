// The matchmaker hookup against a stand-in for the API: no account, no network. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer as httpServer } from 'node:http';
import { createServer, verifyWebhook } from '../server.mjs';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const close = (srv) => new Promise((r) => srv.close(r));

/** A stand-in API: answers starts with one game server per Idempotency-Key, as the real one does. */
async function standIn() {
	const seen = [];
	const byKey = new Map();
	const srv = httpServer((req, res) => {
		let body = '';
		req.on('data', (c) => (body += c));
		req.on('end', () => {
			seen.push({ method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null });
			if (req.method === 'POST' && req.url === '/v0/game-servers') {
				const key = req.headers['idempotency-key'];
				if (!byKey.has(key)) byKey.set(key, `gs_${byKey.size + 1}`);
				res.writeHead(201, { 'Content-Type': 'application/json' });
				res.end(JSON.stringify({ id: byKey.get(key), region: 'europe-west', status: 'starting',
					address: { ipv4: '203.0.113.7', ipv6: null, ports: { game: { port: 7777, protocol: 'udp' } } } }));
				return;
			}
			res.writeHead(404, { 'Content-Type': 'application/problem+json' });
			res.end(JSON.stringify({ code: 'not_found', detail: 'No such call.' }));
		});
	});
	return { srv, url: await listen(srv), seen };
}

const SECRET = 'whsec_' + Buffer.from('a-webhook-secret-of-enough-length').toString('base64');
function signed(body, { id = 'evt_1', ts = Math.floor(Date.now() / 1000) } = {}) {
	const key = Buffer.from(SECRET.slice('whsec_'.length), 'base64');
	const sig = createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64');
	return { 'webhook-id': id, 'webhook-timestamp': String(ts), 'webhook-signature': `v1,${sig}`, 'Content-Type': 'application/json' };
}

test('a match gets one game server, asked for with the match as the idempotency key, and only with the secret', async () => {
	const api = await standIn();
	const hookup = createServer({ apiKey: 'gsk_live_EXAMPLE', app: 'brawl', matchSecret: 'm-secret', api: api.url, webhookSecret: SECRET });
	const url = await listen(hookup);
	try {
		const ask = (headers, body) => fetch(`${url}/matches`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
		assert.equal((await ask({}, { match_id: 'm1' })).status, 401);
		assert.equal((await ask({ Authorization: 'Bearer wrong' }, { match_id: 'm1' })).status, 401);
		assert.equal((await ask({ Authorization: 'Bearer m-secret' }, { match_id: 'bad id!' })).status, 422);
		assert.equal(api.seen.length, 0, 'nothing reached the API before the checks');

		const r = await ask({ Authorization: 'Bearer m-secret' }, { match_id: 'm1', region: 'europe-west' });
		assert.equal(r.status, 200);
		const a = await r.json();
		assert.equal(a.game_server, 'gs_1');
		assert.equal(a.address.ports.game.port, 7777);
		const again = await (await ask({ Authorization: 'Bearer m-secret' }, { match_id: 'm1', region: 'europe-west' })).json();
		assert.equal(again.game_server, 'gs_1', 'asking twice for one match gives the same game server');

		const start = api.seen[0];
		assert.equal(start.headers['idempotency-key'], 'match-m1');
		assert.equal(start.headers.authorization, 'Bearer gsk_live_EXAMPLE');
		assert.deepEqual(start.body, { app: 'brawl', labels: { match: 'm1' }, placement: { regions: ['europe-west'] } });
		assert.ok(!JSON.stringify(a).includes('gsk_'), 'the key never goes back to the matchmaker');
	} finally {
		await close(hookup);
		await close(api.srv);
	}
});

test('webhooks: a good signature is handled once, a bad or old one is refused, a crash is reported', async () => {
	const crashes = [];
	const hookup = createServer({ apiKey: 'k', app: 'brawl', matchSecret: 's', api: 'http://127.0.0.1:9', webhookSecret: SECRET, onCrash: (e) => crashes.push(e.data.id) });
	const url = await listen(hookup);
	try {
		const body = JSON.stringify({ id: 'evt_1', type: 'game_server.stopped', data: { id: 'gs_9', exit: { crashed: true } } });
		const post = (headers, b = body) => fetch(`${url}/webhooks`, { method: 'POST', headers, body: b });
		assert.equal((await post(signed(body))).status, 204);
		assert.equal((await post(signed(body))).status, 204, 'a repeat is answered');
		assert.deepEqual(crashes, ['gs_9'], 'and handled once');
		assert.equal((await post(signed(body), body + ' ')).status, 401, 'a changed body');
		assert.equal((await post(signed(body, { id: 'evt_2', ts: Math.floor(Date.now() / 1000) - 600 }))).status, 401, 'ten minutes old');
		assert.equal((await post({ 'Content-Type': 'application/json' })).status, 401, 'no signature');
	} finally {
		await close(hookup);
	}
});

test('verifyWebhook takes either signature during a rotation', () => {
	const body = '{}';
	const h = signed(body);
	h['webhook-signature'] = `v1,AAAA ${h['webhook-signature']}`;
	assert.equal(verifyWebhook(SECRET, h, body), true);
	assert.equal(verifyWebhook('', h, body), false);
});
