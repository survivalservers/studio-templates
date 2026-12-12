// Discord status for Survival Servers Studio: a slash command, /servers, that answers in your Discord channel with
// your persistent servers, their state and players, and /action, that lets your staff run one of your saved actions
// ("double XP weekend") after a confirm. It is a Discord "interactions endpoint": Discord sends each command here over
// HTTPS, signed, and this answers. No bot process, no packages: Node 20 or newer.
// Run: SS_API_KEY=... DISCORD_PUBLIC_KEY=... node server.mjs, and give Discord https://your-host/interactions.
//
// The API key needs only persistent_servers:read for /servers. /action is off until you name the Discord server and
// the role whose members may run saved actions (DISCORD_GUILD_ID and DISCORD_ACTION_ROLE); its key also needs
// saved_actions:run, which runs saved actions that restart servers or send a game command and nothing else, so /action
// offers only those. The key stays here: Discord never sees it.
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { createServer as httpServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const MAX_BODY = 64 * 1024;
// A call Discord signed more than this long ago, or this far ahead, is refused, so a recorded call cannot be sent again.
const MAX_AGE_S = 5 * 60;
const STATE = { running: 'Running', starting: 'Starting', stopping: 'Stopping', stopped: 'Stopped', moving: 'Moving', failed: 'Failed', paused: 'Paused', resuming: 'Resuming' };

// /action. A Run button works for 2 minutes, once, and only for the person who asked.
const CONFIRM_MS = 2 * 60 * 1000;
const MAX_CONFIRMS = 50;
// A started run is watched for its end, so the second message can say how it went: at most this many at once, read
// every 15 seconds for at most 13 minutes (Discord lets an answer be changed for 15).
const MAX_WATCHES = 5;
const WATCH_EVERY_MS = 15 * 1000;
const WATCH_FOR_MS = 13 * 60 * 1000;
// Discord waits 3 seconds for the list it shows while someone types; every other call is answered first and then
// finished in the background.
const LIST_MS = 2500;
const CALL_MS = 10 * 1000;
const BULK_STATE = { scheduled: 'Scheduled', warning: 'Sending warnings', running: 'Running', paused: 'Paused', stopped: 'Stopped', succeeded: 'Succeeded', failed: 'Failed', cancelled: 'Cancelled' };
const ENDED_STATES = new Set(['succeeded', 'failed', 'cancelled', 'stopped']);
const SNOWFLAKE = /^\d{16,20}$/;
const SAVED_ID = /^sav_[0-9A-Za-z]{1,60}$/;
const BULK_ID = /^bulk_[0-9A-Za-z]{1,60}$/;
const NO_MENTIONS = { parse: [] };
// The saved actions a key with saved_actions:run may run: every other kind (a rollout, a config change, a wipe) stays
// in the panel, so /action never lists or plans one.
const RUNS = new Set(['restart', 'command']);

const OFF = 'Saved actions are off here.';
const NO_ROLE = "You need this Discord server's saved actions role to use /action.";
const PICK = 'Pick a saved action from the list.';
const WIPE = 'Wipes run from the panel only.';
const PANEL_ONLY = 'Only saved actions that restart servers or send a game command run from Discord. Run this one from the panel.';
const ENDED = 'This confirm has ended. Use /action again.';
const NOT_YOURS = 'Only the person who asked can press Run.';
const FULL = 'Too many confirms are waiting. Try again in a minute.';
const UNREACHABLE = 'Could not reach Survival Servers Studio.';
const NO_ANSWER = 'Could not answer this one. Try again.';

/** Checks Discord's Ed25519 signature: the key is the application's public key (hex); the signed text is timestamp + body,
 *  and the timestamp (seconds) is within 5 minutes of now. */
export function verifyDiscord(publicKeyHex, signatureHex, timestamp, body, now = Date.now()) {
	if (!/^[0-9a-f]{64}$/i.test(publicKeyHex || '') || !/^[0-9a-f]{128}$/i.test(signatureHex || '') || !/^\d{1,12}$/.test(timestamp || '')) return false;
	if (Math.abs(now / 1000 - Number(timestamp)) > MAX_AGE_S) return false;
	// An Ed25519 public key as SPKI DER: the fixed 12-byte prefix, then the 32 key bytes.
	const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(publicKeyHex, 'hex')]);
	try {
		return verify(null, Buffer.from(timestamp + body), createPublicKey({ key: der, format: 'der', type: 'spki' }), Buffer.from(signatureHex, 'hex'));
	} catch {
		return false;
	}
}

// Text from the API as plain Discord text: no markdown, no mentions, no links.
const plain = (v) => String(v).replace(/[`*_~|<>@#\\]/g, '');
// The same on one line, with no masked links either, at most max characters.
const oneLine = (v, max = 100) => plain(v ?? '').replace(/[[\]\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const num = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// The text in a command's "name" option (what was picked, or what is typed so far).
const picked = (i) => String((Array.isArray(i.data?.options) ? i.data.options : []).find((o) => o?.name === 'name')?.value ?? '');

/** Discord's answer text for a list of persistent servers: one line each, names as plain text (no mentions, no links). */
export function statusText(servers) {
	if (servers.length === 0) return 'No persistent servers yet.';
	const lines = servers.slice(0, 20).map((s) => {
		const name = plain(s.name ?? s.id);
		const players = s.players ? `, ${s.players.count} playing` : '';
		return `${name}: ${STATE[s.status] ?? s.status} in ${s.region}${players}`;
	});
	if (servers.length > 20) lines.push(`and ${servers.length - 20} more`);
	return lines.join('\n');
}

/** A bulk action's state and counts in words: "Running, 6 of 12 done, 1 failed". */
export function progressText(b) {
	const c = b?.counts || {};
	let s = `${BULK_STATE[b?.status] ?? 'Unknown'}, ${num(c.succeeded)} of ${num(c.total)} done`;
	if (num(c.failed)) s += `, ${num(c.failed)} failed`;
	if (num(c.skipped)) s += `, ${num(c.skipped)} skipped`;
	return s;
}

/** The /action settings: null (off) unless both the Discord server and the role are set, as Discord IDs. */
export function actionSettings(role, guild) {
	if (!role && !guild) return null;
	if (!SNOWFLAKE.test(role || '') || !SNOWFLAKE.test(guild || '')) {
		throw new Error('DISCORD_ACTION_ROLE and DISCORD_GUILD_ID must both be Discord IDs (digits), or both be left out');
	}
	// A server's @everyone role has the server's own ID: naming it would let everyone run saved actions.
	if (role === guild) throw new Error('DISCORD_ACTION_ROLE is the @everyone role: name a role only your staff have');
	return { role, guild };
}

/** Who may use /action, from Discord's own member data in the signed call: the person's Discord user ID when they are
 *  in the named Discord server and have the named role, otherwise null. A direct message has no member: null. */
export function allowedMember(i, actions) {
	if (!actions || i.guild_id !== actions.guild) return null;
	const roles = i.member?.roles;
	const user = i.member?.user?.id;
	if (!Array.isArray(roles) || !roles.includes(actions.role)) return null;
	return typeof user === 'string' && SNOWFLAKE.test(user) ? user : null;
}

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

/** The endpoint as a Node HTTP server (not yet listening). options: apiKey, publicKey (required); actionRole and
 *  guildId (both, to turn /action on); api, panel, fetch, log; for tests: discordApi, now, watchEveryMs, watchForMs. */
export function createServer(options) {
	const { apiKey, publicKey } = options;
	if (!apiKey || !publicKey) throw new Error('SS_API_KEY and DISCORD_PUBLIC_KEY are both needed');
	const actions = actionSettings(options.actionRole, options.guildId);
	const api = String(options.api || 'https://studio.survivalservers.com').replace(/\/+$/, '');
	const panel = String(options.panel || 'https://studio.survivalservers.com/app').replace(/\/+$/, '');
	const discord = String(options.discordApi || 'https://discord.com/api/v10').replace(/\/+$/, '');
	const call = options.fetch || fetch;
	const log = options.log || ((line) => console.log(line));
	const now = options.now || Date.now;
	const watchEvery = options.watchEveryMs ?? WATCH_EVERY_MS;
	const watchPolls = Math.max(1, Math.floor((options.watchForMs ?? WATCH_FOR_MS) / watchEvery));
	const confirms = new Map(); // one-time Run token -> { id, name, user, guild, ends }
	const timers = new Set();
	let watching = 0;
	let closed = false;

	const reply = (res, body) => {
		res.writeHead(200, { 'Content-Type': 'application/json' });
		res.end(JSON.stringify(body));
	};
	// An answer only the person who asked sees.
	const own = (res, content) => reply(res, { type: 4, data: { content, flags: 64, allowed_mentions: NO_MENTIONS } });
	const stamp = () => new Date(now()).toISOString();

	// Our API, with the key in the Authorization header and nowhere else. A run sends an Idempotency-Key (the API
	// refuses a saved action's run without one), so the same press sent twice runs once.
	const studio = async (method, path, body, ms, idempotencyKey) => {
		const headers = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
		if (body) headers['Content-Type'] = 'application/json';
		if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
		const r = await call(`${api}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(ms) });
		let a = {};
		try {
			a = (await r.json()) ?? {};
		} catch {}
		return { ok: r.ok, status: r.status, a };
	};
	const why = (r) => oneLine(r.a?.detail, 300) || `HTTP ${r.status}`;

	// Discord's own endpoint for changing this answer and sending a second one. It needs no bot token: the
	// interaction's token (good for 15 minutes) is in the address, so the address is never logged.
	const canAnswer = (i) => SNOWFLAKE.test(String(i.application_id ?? '')) && typeof i.token === 'string' && i.token.length > 0 && i.token.length <= 1000;
	const hook = (i) => `${discord}/webhooks/${i.application_id}/${encodeURIComponent(i.token)}`;
	const toDiscord = (url, method, data) =>
		call(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...data, allowed_mentions: NO_MENTIONS }), signal: AbortSignal.timeout(CALL_MS) })
			.then((r) => {
				if (!r.ok) throw new Error(`Discord answered ${r.status}`);
			});
	const edit = (i, content) => toDiscord(`${hook(i)}/messages/@original`, 'PATCH', { content, components: [] });
	const second = (i, content) => toDiscord(hook(i), 'POST', { content, flags: 64 });
	const later = (job, what) => job.catch(() => log(`${stamp()} saved action ${what}: could not update the Discord message`));

	// A Run token counts only until its end time.
	const live = (c) => Boolean(c) && c.ends >= now();
	const prune = () => {
		for (const [k, c] of confirms) if (!live(c)) confirms.delete(k);
	};

	// The list Discord shows while someone types /action: the studio's saved restarts and commands only.
	async function list(i, res) {
		const typed = picked(i).toLowerCase();
		let saved = [];
		try {
			const r = await studio('GET', '/v0/saved-actions', null, LIST_MS);
			if (r.ok && Array.isArray(r.a.data)) saved = r.a.data;
		} catch {}
		const choices = saved
			.filter((s) => s && RUNS.has(s.action) && SAVED_ID.test(String(s.id)))
			.map((s) => ({ name: oneLine(s.name) || s.id, value: s.id }))
			.filter((c) => c.name.toLowerCase().includes(typed))
			.slice(0, 25);
		return reply(res, { type: 8, data: { choices } });
	}

	// /action <name>: reads the saved action and its plan (a dry run, nothing done), then shows Run and Cancel.
	async function confirm(i, user, id) {
		let content;
		let components = [];
		try {
			const g = await studio('GET', `/v0/saved-actions/${id}`, null, CALL_MS);
			if (!g.ok) content = `Could not read that saved action: ${why(g)}`;
			else if (!RUNS.has(g.a.action)) content = g.a.action === 'wipe' ? WIPE : PANEL_ONLY;
			else {
				const d = await studio('POST', `/v0/saved-actions/${id}/run`, { dry_run: true }, CALL_MS);
				prune();
				if (!d.ok) content = `Could not plan that saved action: ${why(d)}`;
				else if (confirms.size >= MAX_CONFIRMS) content = FULL;
				else {
					const name = oneLine(g.a.name) || id;
					const token = randomBytes(16).toString('base64url');
					// The run's Idempotency-Key is this confirm's own: one confirm, one run, however often it is sent.
					confirms.set(token, { id, name, user, guild: i.guild_id, ends: now() + CONFIRM_MS, key: `discord-${token}` });
					content = `Run "${name}" now? It acts on ${count(num(d.a.plan?.total), 'server')} with ${count(num(d.a.plan?.players), 'player')} on them now. Press Run within 2 minutes.`;
					components = [{ type: 1, components: [
						{ type: 2, style: 4, label: 'Run', custom_id: `sa:run:${token}` },
						{ type: 2, style: 2, label: 'Cancel', custom_id: `sa:no:${token}` },
					] }];
				}
			}
		} catch {
			content = UNREACHABLE;
		}
		await toDiscord(`${hook(i)}/messages/@original`, 'PATCH', { content, components });
	}

	// Run pressed: the one real run, then the bulk action's state, then its end.
	async function run(i, c, user) {
		let r;
		try {
			r = await studio('POST', `/v0/saved-actions/${c.id}/run`, {}, CALL_MS, c.key);
		} catch {
			log(`${stamp()} saved action ${c.id} run by Discord user ${user}: could not reach the API`);
			return edit(i, `${UNREACHABLE} "${c.name}" may have started: check Bulk actions in the panel.`);
		}
		const b = r.a?.bulk_action;
		if (!r.ok || !b || !BULK_ID.test(String(b.id))) {
			log(`${stamp()} saved action ${c.id} run by Discord user ${user}: not started (HTTP ${r.status})`);
			return edit(i, `"${c.name}" did not start: ${why(r)}`);
		}
		const link = `${panel}/bulk-actions/${b.id}`;
		log(`${stamp()} saved action ${c.id} run by Discord user ${user}: ${b.id} ${progressText(b)}`);
		await edit(i, `Started "${c.name}": ${progressText(b)}. See it in the panel: ${link}`);
		if (ENDED_STATES.has(b.status)) return second(i, `"${c.name}" ended: ${progressText(b)}. ${link}`);
		if (watching >= MAX_WATCHES) return; // the first answer has the link
		watching++;
		let polls = 0;
		const done = (text, last) => {
			watching--;
			if (last) log(`${stamp()} saved action ${c.id}: ${b.id} ${progressText(last)}`);
			return later(second(i, text), c.id);
		};
		const tick = async () => {
			polls++;
			let cur = null;
			try {
				const g = await studio('GET', `/v0/bulk-actions/${b.id}`, null, CALL_MS);
				if (g.ok) cur = g.a;
			} catch {}
			if (closed) return void watching--;
			if (cur && ENDED_STATES.has(cur.status)) {
				const stop = cur.stop_reason ? ` ${oneLine(cur.stop_reason, 300)}` : '';
				return done(`"${c.name}" ended: ${progressText(cur)}.${stop} ${link}`, cur);
			}
			if (polls >= watchPolls) {
				const state = (BULK_STATE[cur?.status] ?? 'Running').toLowerCase();
				return done(`"${c.name}" is still ${state}. Follow it in the panel: ${link}`, null);
			}
			wait();
		};
		const wait = () => {
			const h = setTimeout(() => {
				timers.delete(h);
				tick().catch(() => {});
			}, watchEvery);
			timers.add(h);
		};
		wait();
	}

	// Everything about /action: off unless set up; then the Discord server and the role, before any call to our API.
	function action(i, res) {
		const autocomplete = i.type === 4;
		if (!actions) return autocomplete ? reply(res, { type: 8, data: { choices: [] } }) : own(res, OFF);
		const user = allowedMember(i, actions);
		if (!user) return autocomplete ? reply(res, { type: 8, data: { choices: [] } }) : own(res, NO_ROLE);
		if (autocomplete) return list(i, res);
		const id = picked(i);
		if (!SAVED_ID.test(id)) return own(res, PICK);
		if (!canAnswer(i)) return own(res, NO_ANSWER);
		reply(res, { type: 5, data: { flags: 64 } }); // "thinking", seen only by the person who asked
		later(confirm(i, user, id), id);
	}

	// A press on Run or Cancel. The role is checked again: it may have been taken away since the confirm.
	function press(i, res) {
		if (!actions) return own(res, OFF);
		const user = allowedMember(i, actions);
		if (!user) return own(res, NO_ROLE);
		const [, verb, token] = i.data.custom_id.split(':');
		const c = confirms.get(token);
		if (verb === 'no') {
			if (c && c.user === user) confirms.delete(token);
			return reply(res, { type: 7, data: { content: 'Not run.', components: [], allowed_mentions: NO_MENTIONS } });
		}
		if (verb !== 'run' || !live(c)) return own(res, ENDED);
		if (c.user !== user || c.guild !== i.guild_id) return own(res, NOT_YOURS);
		if (!canAnswer(i)) return own(res, NO_ANSWER);
		confirms.delete(token); // once: a second press, or two at the same moment, finds nothing
		reply(res, { type: 6 }); // Discord keeps the message; it is changed in a moment
		later(run(i, c, user), c.id);
	}

	const server = httpServer(async (req, res) => {
		if (req.method !== 'POST' || new URL(req.url, 'http://local').pathname !== '/interactions') {
			res.writeHead(404);
			res.end();
			return;
		}
		let raw;
		try {
			raw = await readBody(req);
		} catch {
			res.writeHead(413);
			res.end();
			return;
		}
		if (!verifyDiscord(publicKey, req.headers['x-signature-ed25519'], req.headers['x-signature-timestamp'], raw)) {
			res.writeHead(401);
			res.end('bad signature');
			return;
		}
		let i;
		try {
			i = JSON.parse(raw);
		} catch {}
		if (!i || typeof i !== 'object') {
			res.writeHead(400);
			res.end();
			return;
		}
		if (i.type === 1) return reply(res, { type: 1 }); // Discord's ping
		if (i.type === 2 && i.data?.name === 'servers') {
			// allowed_mentions empty: nothing in a server's name can ping anyone.
			const msg = (content) => reply(res, { type: 4, data: { content, allowed_mentions: NO_MENTIONS } });
			try {
				const r = await call(`${api}/v0/persistent-servers?limit=100`, { headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' } });
				const a = await r.json();
				return msg(r.ok ? statusText(a.data) : `Could not read the persistent servers: ${a.detail || r.status}`);
			} catch {
				return msg('Could not reach Survival Servers Studio.');
			}
		}
		if ((i.type === 2 || i.type === 4) && i.data?.name === 'action') return action(i, res);
		if (i.type === 3 && typeof i.data?.custom_id === 'string' && i.data.custom_id.startsWith('sa:')) return press(i, res);
		return reply(res, { type: 4, data: { content: 'Unknown command.', flags: 64 } });
	});
	server.on('close', () => {
		closed = true;
		for (const h of timers) clearTimeout(h);
		timers.clear();
	});
	return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
	const env = process.env;
	const server = createServer({
		apiKey: env.SS_API_KEY, publicKey: env.DISCORD_PUBLIC_KEY, api: env.SS_API, panel: env.SS_PANEL,
		actionRole: env.DISCORD_ACTION_ROLE, guildId: env.DISCORD_GUILD_ID,
	});
	const port = Number(env.PORT || 8080);
	const on = env.DISCORD_ACTION_ROLE ? 'on for one role' : 'off';
	server.listen(port, () => console.log(`Discord status on :${port}/interactions (/action ${on})`));
}
