// The Discord status endpoint against a stand-in for the API and a key pair made here: no Discord, no account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createServer as httpServer } from 'node:http';
import { createServer, statusText, verifyDiscord } from '../server.mjs';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const close = (srv) => new Promise((r) => srv.close(r));
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('hex');
const signed = (body, ts = String(Math.floor(Date.now() / 1000))) => ({
	'Content-Type': 'application/json', 'x-signature-timestamp': ts,
	'x-signature-ed25519': sign(null, Buffer.from(ts + body), privateKey).toString('hex'),
});

test('only a call Discord signed is answered; ping, /servers and an unknown command', async () => {
	const asked = [];
	const api = httpServer((req, res) => {
		asked.push({ url: req.url, auth: req.headers.authorization });
		res.writeHead(200, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify({ data: [
			{ id: 'ps_1', name: 'Arena EU 1 @everyone', status: 'running', region: 'europe-west', players: { count: 12 } },
			{ id: 'ps_2', name: 'Arena US 1', status: 'paused', region: 'us-east', players: { count: 0 } },
		], next_cursor: null }));
	});
	const apiUrl = await listen(api);
	const bot = createServer({ apiKey: 'gsk_live_EXAMPLE_not_a_real_key', publicKey: PUB, api: apiUrl });
	const url = await listen(bot);
	try {
		const post = (body, headers) => fetch(`${url}/interactions`, { method: 'POST', headers, body });
		const ping = JSON.stringify({ type: 1 });
		assert.equal((await post(ping, { 'Content-Type': 'application/json' })).status, 401, 'unsigned');
		assert.equal((await post(ping, { ...signed(ping), 'x-signature-ed25519': '00'.repeat(64) })).status, 401, 'wrong signature');
		const stale = String(Math.floor(Date.now() / 1000) - 301);
		assert.equal((await post(ping, signed(ping, stale))).status, 401, 'signed more than 5 minutes ago');
		assert.deepEqual(await (await post(ping, signed(ping))).json(), { type: 1 });

		const cmd = JSON.stringify({ type: 2, data: { name: 'servers' } });
		const r = await (await post(cmd, signed(cmd))).json();
		assert.equal(r.type, 4);
		assert.deepEqual(r.data.allowed_mentions, { parse: [] }, 'a name can never ping anyone');
		assert.equal(r.data.content, 'Arena EU 1 everyone: Running in europe-west, 12 playing\nArena US 1: Paused in us-east, 0 playing');
		assert.deepEqual(asked, [{ url: '/v0/persistent-servers?limit=100', auth: 'Bearer gsk_live_EXAMPLE_not_a_real_key' }]);
		assert.ok(!JSON.stringify(r).includes('gsk_'), 'the key never reaches Discord');

		const other = JSON.stringify({ type: 2, data: { name: 'restart' } });
		assert.equal((await (await post(other, signed(other))).json()).data.content, 'Unknown command.');
	} finally {
		await close(bot);
		await close(api);
	}
});

test('the status text and the signature check', () => {
	assert.equal(statusText([]), 'No persistent servers yet.');
	assert.match(statusText(Array.from({ length: 23 }, (_, i) => ({ id: `ps_${i}`, name: `S${i}`, status: 'running', region: 'eu' }))), /and 3 more$/);
	assert.equal(verifyDiscord('nothex', 'ab', '1', '{}'), false);
	// The timestamp: a correct signature counts only within 5 minutes of now, either way.
	const at = 1_800_000_000;
	const sig = (ts) => sign(null, Buffer.from(ts + '{}'), privateKey).toString('hex');
	assert.equal(verifyDiscord(PUB, sig(String(at)), String(at), '{}', at * 1000 + 299_000), true, 'fresh');
	assert.equal(verifyDiscord(PUB, sig(String(at)), String(at), '{}', at * 1000 + 301_000), false, 'stale');
	assert.equal(verifyDiscord(PUB, sig(String(at)), String(at), '{}', at * 1000 - 301_000), false, 'ahead');
	assert.equal(verifyDiscord(PUB, sig('1e9'), '1e9', '{}'), false, 'not a plain number');
});
