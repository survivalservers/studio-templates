// The live ops dashboard's backend against a stand-in for the API: no account, no network. Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer as httpServer } from 'node:http';
import { createServer } from '../server.mjs';

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const close = (srv) => new Promise((r) => srv.close(r));
const KEY = 'gsk_live_EXAMPLE_not_a_real_key';

test('the page gets a browser token for its own website, and nothing of the key', async () => {
	const asked = [];
	const api = httpServer((req, res) => {
		let body = '';
		req.on('data', (c) => (body += c));
		req.on('end', () => {
			asked.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body || '{}') });
			res.writeHead(201, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify({ token: 'gsb_TEST_not_a_real_token', api_base: 'https://americas.studio.example',
				website: 'https://ops.brawl.example', scopes: ['game_servers:read'], apps: [], expires_at: '2026-11-13T16:15:00Z' }));
		});
	});
	const apiUrl = await listen(api);
	const dash = createServer({ apiKey: KEY, website: 'https://ops.brawl.example', api: apiUrl });
	const url = await listen(dash);
	try {
		const r = await fetch(`${url}/token`);
		assert.equal(r.status, 200);
		assert.equal(r.headers.get('cache-control'), 'no-store');
		const t = await r.json();
		assert.match(t.token, /^gsb_/);
		assert.deepEqual(Object.keys(t).sort(), ['api', 'expires_at', 'token']);
		// The page goes to the location that made the token, which only accepts it there.
		assert.equal(t.api, 'https://americas.studio.example');
		assert.deepEqual(asked, [{ url: '/v0/browser-tokens', auth: `Bearer ${KEY}`, body: { website: 'https://ops.brawl.example' } }]);
		const page = await (await fetch(`${url}/`)).text();
		// The page carries the starter kit, whose own guard names a key's first letters (gsk_), but never a key.
		assert.doesNotMatch(page, /gsk_[A-Za-z0-9]/, 'no key reaches the page');
		assert.ok(!JSON.stringify(t).includes('gsk_'), 'nothing of the key in the token\'s answer');
		assert.equal((await fetch(`${url}/anything`)).status, 404);
	} finally {
		await close(dash);
		await close(api);
	}
});

test('the page draws game-made text as text, and carries the starter kit inside it, loading nothing from an address', () => {
	const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
	assert.doesNotMatch(page, /innerHTML|insertAdjacentHTML|document\.write/);
	// Its empty state and error line are hidden with the hidden attribute, which must beat the kit's display rules,
	// or they show under a full list.
	assert.match(page, /\[hidden\] \{ display: none !important; \}/);
	// The starter kit inside the page (studio.css and studio.js, between the comments that start and end it), and the
	// page's own code around it.
	const KIT = /<!-- The Survival Servers starter kit[\s\S]*?<!-- End of the starter kit\. -->\n/;
	const own = page.replace(KIT, '');
	assert.ok(KIT.test(page), 'the starter kit is inside the page');
	assert.match(page, /\n\troot\.StudioKit = StudioKit;\n/, 'studio.js');
	assert.deepEqual([...own.matchAll(/\s(?:src|href)="([^"]*)"/g)].map((m) => m[1]), [], 'nothing loaded by a tag');
	assert.deepEqual([...page.matchAll(/url\(\s*['"]?([^'")\s]*)/g)].map((m) => m[1]).filter((u) => !u.startsWith('data:')), [], 'no picture from an address');
	assert.doesNotMatch(page, /@import|@font-face/, 'no stylesheet or typeface from an address');
	assert.doesNotMatch(own, /StudioKit\.flag\(/, 'the kit\'s flag pictures are not in the page');
	// Pinned to the token's location, with one new token from the backend if that location stops answering.
	assert.match(page, /StudioKit\.api\(\{ token: t\.token, base: t\.api, renew \}\)/);
});

test('it will not start without a key and an https website', () => {
	assert.throws(() => createServer({ website: 'https://ops.brawl.example' }));
	assert.throws(() => createServer({ apiKey: KEY, website: 'http://ops.brawl.example' }));
});
