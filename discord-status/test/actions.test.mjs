// /action against stand-ins for the API and for Discord's own answer endpoint, with a key pair made here: no Discord,
// no account, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer as httpServer } from 'node:http';
import { actionSettings, allowedMember, createServer, progressText } from '../server.mjs';

// The key the README tells a studio to make for /action: its scopes, read from the README itself, so the stand-in below
// runs every test with exactly that key and the README cannot ask for a wider one unseen.
const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const ACTIONS = README.split(/^## Saved actions from Discord$/m)[1].split(/^## /m)[0];
const KEY_SCOPES = [...(/^\s*- Scopes (.+)\.$/m.exec(ACTIONS)?.[1] ?? '').matchAll(/`([a-z_]+:[a-z]+)`/g)].map((m) => m[1]);
// What each call the template makes takes, as api/openapi/public.yaml says: any one of these scopes.
const TAKES = [
	[/^GET \/v0\/saved-actions(\/sav_\w+)?$/, ['persistent_servers:read', 'saved_actions:run']],
	[/^POST \/v0\/saved-actions\/sav_\w+\/run$/, ['persistent_servers:write', 'saved_actions:run']],
	[/^GET \/v0\/bulk-actions\/bulk_\w+$/, ['persistent_servers:read', 'saved_actions:run']],
];

const KEY = 'gsk_live_EXAMPLE_not_a_real_key';
const GUILD = '111111111111111111';
const ROLE = '222222222222222222';
const STAFF = '333333333333333333';
const OTHER = '444444444444444444';
const APP = '555555555555555555';
const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${srv.address().port}`)));
const close = (srv) => new Promise((r) => srv.close(r));
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const PUB = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('hex');
const signed = (body) => {
	const ts = String(Math.floor(Date.now() / 1000));
	return { 'Content-Type': 'application/json', 'x-signature-timestamp': ts, 'x-signature-ed25519': sign(null, Buffer.from(ts + body), privateKey).toString('hex') };
};
const bodyOf = (req) => new Promise((r) => {
	const parts = [];
	req.on('data', (c) => parts.push(c));
	req.on('end', () => r(Buffer.concat(parts).toString('utf8')));
});

const staff = (id = STAFF, roles = [ROLE]) => ({ user: { id }, roles });
let tokens = 0;
const base = (who, extra) => ({ application_id: APP, token: `tok-${++tokens}`, guild_id: GUILD, member: who, ...extra });
const command = (value, who = staff(), extra = {}) => base(who, { type: 2, data: { name: 'action', options: [{ name: 'name', type: 3, value }] }, ...extra });
const typing = (value, who = staff(), extra = {}) => base(who, { type: 4, data: { name: 'action', options: [{ name: 'name', type: 3, value, focused: true }] }, ...extra });
const press = (custom_id, who = staff(), extra = {}) => base(who, { type: 3, data: { custom_id, component_type: 2 }, ...extra });

// The API stand-in: six saved actions, and bulk actions that move on each read. It holds the key to its scopes as the
// API does: a call no scope of the key covers is refused, and a key with saved_actions:run and not
// persistent_servers:write runs only a restart or a command (any other kind, its dry run too, answers 403).
function studioStandIn(scopes = KEY_SCOPES) {
	const asked = [];
	const reads = {};
	const saved = {
		sav_double: { id: 'sav_double', name: 'Double XP weekend', action: 'command' },
		sav_restart: { id: 'sav_restart', name: 'Restart EU @here', action: 'restart' },
		sav_wipe: { id: 'sav_wipe', name: 'Monthly wipe', action: 'wipe' },
		sav_slow: { id: 'sav_slow', name: 'Slow restart', action: 'restart' },
		sav_roll: { id: 'sav_roll', name: 'Weekly rollout', action: 'rollout' },
		sav_conf: { id: 'sav_conf', name: 'PvP on', action: 'config' },
	};
	const bulk = (id, status, done) => ({ id, status, counts: { total: 12, pending: 12 - done, running: 0, succeeded: done, failed: 0, skipped: 0, cancelled: 0 } });
	const srv = httpServer(async (req, res) => {
		const raw = await bodyOf(req);
		asked.push({ method: req.method, url: req.url, auth: req.headers.authorization, key: req.headers['idempotency-key'], body: raw ? JSON.parse(raw) : null });
		const send = (code, v) => {
			res.writeHead(code, { 'Content-Type': 'application/json' });
			res.end(JSON.stringify(v));
		};
		const takes = TAKES.find(([re]) => re.test(`${req.method} ${req.url}`))?.[1];
		if (!takes || !takes.some((sc) => scopes.includes(sc))) return send(403, { detail: 'This key is missing a scope for this call.', code: 'missing_scope' });
		const narrow = !scopes.includes('persistent_servers:write');
		const ran = req.url.match(/^\/v0\/saved-actions\/(sav_\w+)\/run$/);
		if (ran && narrow && saved[ran[1]] && !['restart', 'command'].includes(saved[ran[1]].action)) {
			return send(403, { detail: 'This key runs saved restarts and commands only.', code: 'missing_scope' });
		}
		if (req.method === 'GET' && req.url === '/v0/saved-actions') return send(200, { data: Object.values(saved), next_cursor: null });
		let m = req.url.match(/^\/v0\/saved-actions\/(sav_\w+)(\/run)?$/);
		if (m) {
			const s = saved[m[1]];
			if (!s) return send(403, { detail: 'This key cannot see that saved action.', code: 'forbidden' });
			if (!m[2]) return send(200, s);
			const plan = { total: 12, players: 340 };
			if (JSON.parse(raw || '{}').dry_run) return send(200, { plan });
			// As the API does: a run with no Idempotency-Key is refused, and nothing runs.
			if (!req.headers['idempotency-key']) {
				return send(400, { code: 'bad_request', detail: 'Send this call with an Idempotency-Key header, and the same key again when you retry it, so a retry never does anything twice.' });
			}
			return send(202, { plan, bulk_action: bulk(m[1] === 'sav_slow' ? 'bulk_slow' : 'bulk_1', 'running', 0) });
		}
		m = req.url.match(/^\/v0\/bulk-actions\/(bulk_\w+)$/);
		if (m) {
			reads[m[1]] = (reads[m[1]] ?? 0) + 1;
			if (m[1] === 'bulk_slow') return send(200, bulk('bulk_slow', 'running', 3));
			return send(200, reads[m[1]] < 2 ? bulk('bulk_1', 'running', 6) : bulk('bulk_1', 'succeeded', 12));
		}
		send(404, { detail: 'no such call' });
	});
	return { srv, asked, runs: () => asked.filter((a) => a.method === 'POST' && /\/run$/.test(a.url) && !a.body?.dry_run) };
}

// Discord's answer endpoint stand-in: keeps every call, and lets a test wait for one.
function discordStandIn() {
	const got = [];
	const waiting = [];
	const srv = httpServer(async (req, res) => {
		const raw = await bodyOf(req);
		const c = { method: req.method, url: req.url, headers: req.headers, raw, body: JSON.parse(raw) };
		got.push(c);
		res.writeHead(200, { 'Content-Type': 'application/json' });
		res.end('{}');
		for (const w of waiting.splice(0)) (w.match(c) ? w.resolve(c) : waiting.push(w));
	});
	const next = (match, ms = 3000) => {
		const seen = got.find(match);
		if (seen) return Promise.resolve(seen);
		return new Promise((resolve, reject) => {
			const w = { match, resolve };
			waiting.push(w);
			setTimeout(() => reject(new Error('Discord stand-in: no such call')), ms).unref();
		});
	};
	return { srv, got, next };
}

async function rig(t, extra = {}, scopes = KEY_SCOPES) {
	const studio = studioStandIn(scopes);
	const discord = discordStandIn();
	const logs = [];
	const apiUrl = await listen(studio.srv);
	const discordUrl = await listen(discord.srv);
	const bot = createServer({
		apiKey: KEY, publicKey: PUB, api: apiUrl, panel: 'https://panel.example/app', discordApi: discordUrl,
		actionRole: ROLE, guildId: GUILD, log: (l) => logs.push(l), watchEveryMs: 20, watchForMs: 200, ...extra,
	});
	const url = await listen(bot);
	t.after(async () => {
		await close(bot);
		await close(studio.srv);
		await close(discord.srv);
	});
	const post = async (i, headers) => {
		const body = JSON.stringify(i);
		const r = await fetch(`${url}/interactions`, { method: 'POST', headers: headers ?? signed(body), body });
		return { status: r.status, json: r.status === 200 ? await r.json() : null };
	};
	const edited = (i) => discord.next((c) => c.method === 'PATCH' && c.url === `/webhooks/${APP}/${i.token}/messages/@original`);
	const followed = (i) => discord.next((c) => c.method === 'POST' && c.url === `/webhooks/${APP}/${i.token}`);
	// /action with a value, and the confirm Discord was told to show.
	const ask = async (value, who) => {
		const i = command(value, who);
		assert.deepEqual((await post(i)).json, { type: 5, data: { flags: 64 } });
		return (await edited(i)).body;
	};
	const runId = (msg) => msg.components[0].components.find((b) => b.label === 'Run').custom_id;
	return { studio, discord, logs, post, edited, followed, ask, runId };
}

// Nothing of the key, the interaction tokens or a webhook address in what Discord got, in an answer or in a log line.
function noSecrets(r, answers = []) {
	for (const c of r.discord.got) {
		assert.ok(!c.raw.includes('gsk_') && !c.url.includes('gsk_') && !c.headers.authorization, 'the key never reaches Discord');
	}
	for (const a of answers) assert.ok(!JSON.stringify(a).includes('gsk_'), 'the key is never in an answer');
	for (const l of r.logs) assert.doesNotMatch(l, /gsk_|tok-|webhooks|sa:run/, 'no secret in a log line');
	for (const a of r.studio.asked) assert.equal(a.auth, `Bearer ${KEY}`, 'the key goes in the Authorization header');
}

test('signature first: unsigned or wrongly signed /action, list and Run get 401 and nothing is called', async (t) => {
	const r = await rig(t);
	for (const i of [command('sav_double'), typing(''), press('sa:run:abc')]) {
		assert.equal((await r.post(i, { 'Content-Type': 'application/json' })).status, 401);
		const body = JSON.stringify(i);
		assert.equal((await r.post(i, { ...signed(body), 'x-signature-ed25519': '00'.repeat(64) })).status, 401);
	}
	assert.equal(r.studio.asked.length, 0);
	assert.equal(r.discord.got.length, 0);
});

test('only members of the role, in the named Discord server: everyone else is refused with no API call', async (t) => {
	const r = await rig(t);
	const outsiders = [
		{ member: staff(OTHER, ['999999999999999999']) }, // no role
		{ member: staff(STAFF, []) },
		{ guild_id: '666666666666666666' }, // another Discord server, same role ID
		{ member: undefined, guild_id: undefined, user: { id: STAFF } }, // a direct message
	];
	for (const who of outsiders) {
		const c = await r.post(command('sav_double', staff(), who));
		assert.equal(c.json.data.content, "You need this Discord server's saved actions role to use /action.");
		assert.equal(c.json.data.flags, 64, 'only the person who asked sees it');
		assert.deepEqual((await r.post(typing('', staff(), who))).json, { type: 8, data: { choices: [] } }, 'the list shows nothing');
		assert.equal((await r.post(press('sa:run:abc', staff(), who))).json.data.content, "You need this Discord server's saved actions role to use /action.");
	}
	assert.equal(r.studio.asked.length, 0, 'no call to the API for anyone without the role');
	assert.equal(r.discord.got.length, 0);
	assert.equal(allowedMember({ guild_id: GUILD, member: staff() }, { role: ROLE, guild: GUILD }), STAFF);
	assert.equal(allowedMember({ guild_id: GUILD, member: staff() }, null), null);
});

test('no run without the confirm: /action reads and plans, Run runs once, a second press and Cancel run nothing', async (t) => {
	const r = await rig(t);
	const msg = await r.ask('sav_double');
	assert.equal(msg.content, 'Run "Double XP weekend" now? It acts on 12 servers with 340 players on them now. Press Run within 2 minutes.');
	assert.deepEqual(msg.allowed_mentions, { parse: [] });
	assert.deepEqual(msg.components[0].components.map((b) => b.label), ['Run', 'Cancel']);
	assert.deepEqual(r.studio.asked.map((a) => [a.method, a.url, a.body]), [
		['GET', '/v0/saved-actions/sav_double', null],
		['POST', '/v0/saved-actions/sav_double/run', { dry_run: true }],
	], 'only a read and a dry run before Run');
	assert.equal(r.studio.runs().length, 0);

	const run = press(r.runId(msg));
	assert.deepEqual((await r.post(run)).json, { type: 6 });
	const started = await r.edited(run);
	assert.equal(started.body.content, 'Started "Double XP weekend": Running, 0 of 12 done. See it in the panel: https://panel.example/app/bulk-actions/bulk_1');
	assert.deepEqual(started.body.components, [], 'the buttons are gone');
	const end = await r.followed(run);
	assert.equal(end.body.content, '"Double XP weekend" ended: Succeeded, 12 of 12 done. https://panel.example/app/bulk-actions/bulk_1');
	assert.equal(end.body.flags, 64);
	assert.deepEqual(end.body.allowed_mentions, { parse: [] });
	assert.equal(r.studio.runs().length, 1);
	assert.deepEqual(r.studio.runs()[0].body, {}, 'the real run is not a dry run');
	// The API refuses a run with no Idempotency-Key: the run sends its confirm's own, the dry run before it none.
	assert.equal(r.studio.runs()[0].key, `discord-${r.runId(msg).split(':')[2]}`, 'the run sends its confirm\'s key');
	assert.equal(r.studio.asked.find((a) => a.body?.dry_run)?.key, undefined, 'the dry run needs no key');

	const again = await r.post(press(r.runId(msg)));
	assert.equal(again.json.data.content, 'This confirm has ended. Use /action again.');
	assert.equal(r.studio.runs().length, 1, 'a second press runs nothing');

	const other = await r.ask('sav_double');
	const cancel = other.components[0].components.find((b) => b.label === 'Cancel').custom_id;
	assert.deepEqual((await r.post(press(cancel))).json, { type: 7, data: { content: 'Not run.', components: [], allowed_mentions: { parse: [] } } });
	assert.equal((await r.post(press(r.runId(other)))).json.data.content, 'This confirm has ended. Use /action again.');
	assert.equal(r.studio.runs().length, 1, 'Cancel runs nothing and ends the confirm');

	assert.equal(r.logs.length, 2);
	assert.match(r.logs[0], new RegExp(`saved action sav_double run by Discord user ${STAFF}: bulk_1 Running, 0 of 12 done$`));
	assert.match(r.logs[1], /saved action sav_double: bulk_1 Succeeded, 12 of 12 done$/);
	noSecrets(r);
});

test('the Run button is the asker\'s, for 2 minutes, and refuses anyone else', async (t) => {
	let clock = 1_800_000_000_000;
	const r = await rig(t, { now: () => clock });
	const msg = await r.ask('sav_double');
	const byOther = await r.post(press(r.runId(msg), staff(OTHER)));
	assert.equal(byOther.json.data.content, 'Only the person who asked can press Run.');
	assert.equal(r.studio.runs().length, 0, 'another member of the role cannot run it');

	clock += 2 * 60 * 1000 + 1;
	assert.equal((await r.post(press(r.runId(msg)))).json.data.content, 'This confirm has ended. Use /action again.');
	assert.equal((await r.post(press('sa:run:made-up'))).json.data.content, 'This confirm has ended. Use /action again.');
	assert.equal(r.studio.runs().length, 0, 'an ended or made-up confirm runs nothing');
});

test('only saved restarts and commands run from Discord (what saved_actions:run runs): a wipe, rollout or config change is not listed or planned; a value not from the list is refused; names are plain text', async (t) => {
	const r = await rig(t);
	const listed = (await r.post(typing(''))).json;
	assert.equal(listed.type, 8);
	assert.deepEqual(listed.data.choices, [
		{ name: 'Double XP weekend', value: 'sav_double' },
		{ name: 'Restart EU here', value: 'sav_restart' },
		{ name: 'Slow restart', value: 'sav_slow' },
	], 'no wipe, rollout or config change in the list, no mention in a name');
	assert.deepEqual((await r.post(typing('xp'))).json.data.choices, [{ name: 'Double XP weekend', value: 'sav_double' }]);

	const wipe = await r.ask('sav_wipe');
	assert.equal(wipe.content, 'Wipes run from the panel only.');
	assert.deepEqual(wipe.components, []);
	assert.ok(!r.studio.asked.some((a) => a.url === '/v0/saved-actions/sav_wipe/run'), 'a wipe is not even planned');
	for (const id of ['sav_roll', 'sav_conf']) {
		const other = await r.ask(id);
		assert.equal(other.content, 'Only saved actions that restart servers or send a game command run from Discord. Run this one from the panel.', id);
		assert.deepEqual(other.components, [], id);
		assert.ok(!r.studio.asked.some((a) => a.url === `/v0/saved-actions/${id}/run`), `${id} is not even planned`);
	}

	const before = r.studio.asked.length;
	const typed = await r.post(command('Double XP weekend'));
	assert.equal(typed.json.data.content, 'Pick a saved action from the list.');
	assert.equal((await r.post(command('sav_../../keys'))).json.data.content, 'Pick a saved action from the list.');
	assert.equal(r.studio.asked.length, before, 'no API call for a value that is not a saved action ID');

	const denied = await r.ask('sav_unknown');
	assert.equal(denied.content, 'Could not read that saved action: This key cannot see that saved action.');
	assert.equal(r.studio.runs().length, 0);
	noSecrets(r, [listed, typed.json]);
});

test('a run still going when the watch ends says so, with the panel link', async (t) => {
	const r = await rig(t);
	const run = press(r.runId(await r.ask('sav_slow')));
	await r.post(run);
	const end = await r.followed(run);
	assert.equal(end.body.content, '"Slow restart" is still running. Follow it in the panel: https://panel.example/app/bulk-actions/bulk_slow');
	noSecrets(r);
});

test('off unless both the Discord server and the role are set', async (t) => {
	const r = await rig(t, { actionRole: undefined, guildId: undefined });
	assert.equal((await r.post(command('sav_double'))).json.data.content, 'Saved actions are off here.');
	assert.deepEqual((await r.post(typing(''))).json, { type: 8, data: { choices: [] } });
	assert.equal((await r.post(press('sa:run:abc'))).json.data.content, 'Saved actions are off here.');
	assert.equal(r.studio.asked.length, 0);

	assert.equal(actionSettings(undefined, undefined), null);
	assert.deepEqual(actionSettings(ROLE, GUILD), { role: ROLE, guild: GUILD });
	assert.throws(() => actionSettings(ROLE, undefined), /both/);
	assert.throws(() => actionSettings(undefined, GUILD), /both/);
	assert.throws(() => actionSettings('staff', GUILD), /digits/);
	assert.throws(() => actionSettings(GUILD, GUILD), /@everyone/);
	assert.throws(() => createServer({ apiKey: KEY, publicKey: PUB, actionRole: ROLE }), /both/);
});

test('the state in words', () => {
	assert.equal(progressText({ status: 'stopped', counts: { total: 9, succeeded: 4, failed: 2, skipped: 1 } }), 'Stopped, 4 of 9 done, 2 failed, 1 skipped');
	assert.equal(progressText({ status: 'made up', counts: { total: -1, succeeded: 'x' } }), 'Unknown, 0 of 0 done');
});

test('the key for /action is the narrow one: the README asks for persistent_servers:read and saved_actions:run, and no other scope', () => {
	assert.deepEqual(KEY_SCOPES, ['persistent_servers:read', 'saved_actions:run']);
	// Every scope the saved actions part names, in code font or not, in any line: only those two, so no added bullet,
	// second Scopes line or extra scope in the key's words widens the key a studio makes.
	// Anything but a letter or a digit ends a token: \b would let _keys:write_ (Markdown's italic) slip past.
	const scopeToken = /(?<![A-Za-z0-9])[a-z][a-z_]*:(?:read|write|run)(?![A-Za-z0-9])/g;
	const named = [...ACTIONS.matchAll(scopeToken)].map((m) => m[0]);
	assert.ok(named.length >= 3, `the part names its key (${named.join(', ')})`);
	assert.deepEqual([...new Set(named)].sort(), KEY_SCOPES, 'the saved actions part names no other scope');
	assert.equal([...ACTIONS.matchAll(/^\s*- Scopes /gm)].length, 1, 'one Scopes line');
	// And the whole README, every line and heading: the template's keys are those two scopes and no other, so no
	// line elsewhere (the settings table, the intro, a new part) can ask for a wider key.
	const all = [...new Set([...README.matchAll(scopeToken)].map((m) => m[0]))].sort();
	assert.deepEqual(all, KEY_SCOPES, 'the README names no other scope anywhere');
});

test('the stand-in holds the key to its scopes: with only persistent_servers:read /action plans nothing, and no run starts', async (t) => {
	const r = await rig(t, {}, ['persistent_servers:read']);
	const msg = await r.ask('sav_double');
	assert.equal(msg.content, 'Could not plan that saved action: This key is missing a scope for this call.');
	assert.deepEqual(msg.components, []);
	assert.equal(r.studio.runs().length, 0);
});
