// The admin tab as a studio gets it: one page with the starter kit inside it, that sets the game's text as text, loads
// nothing from any address, makes no request of its own, and asks the panel only for calls a custom tab may list, the
// ones its README names.
// Run: node --test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

// The starter kit inside the page (studio.css, studio.js and tab.js, between the comments that start and end it), and
// the page's own code around it, which the checks below read where the kit's own words would trip them.
const KIT = /<!-- The Survival Servers starter kit[\s\S]*?<!-- End of the starter kit\. -->\n/;
const kit = KIT.exec(page)?.[0] ?? '';
const own = page.replace(KIT, '');

// The biggest file the panel takes for a custom tab: 1 MB.
const MAX_TAB_FILE = 1 << 20;

// The calls a custom tab may list (the panel's own list), by the API's names.
const TAB_CALLS = [
	'listRegions', 'getRegion', 'listGameServers', 'getGameServerStats', 'listPersistentServers', 'listSavedActions',
	'getSavedAction', 'getVersionProfile', 'getGameServer', 'getGameServerPlayers', 'listGameServerLogs',
	'streamGameServerLogs', 'listGameServerEvents', 'getGameServerMetrics', 'sendGameServerCommand', 'stopGameServer',
	'getPersistentServer', 'getPersistentServerPlayers', 'listPersistentServerRuns', 'listPersistentServerBackups',
	'listPersistentServerPlayerSessions', 'sendPersistentServerCommand', 'startPersistentServer', 'stopPersistentServer',
	'restartPersistentServer', 'createPersistentServerBackup', 'getBulkAction', 'listBulkActionTargets', 'getApp',
];

test('player names and every other text from the game are set as text, never as markup', () => {
	assert.doesNotMatch(page, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment|srcdoc|\.html\(/);
	assert.match(own, /if \(text != null\) e\.textContent = text;/);
});

test('the starter kit is inside the page, which loads nothing from any address and makes no request of its own', () => {
	// A custom tab is one file, and its page cannot load anything from another address (the tabs host's policy).
	assert.ok(kit, 'the starter kit is inside the page');
	assert.match(kit, /<style>\n[\s\S]*\n\.ss-page \{/, 'studio.css');
	assert.match(kit, /<script>\n[\s\S]*\n\troot\.StudioKit = StudioKit;\n/, 'studio.js');
	assert.match(kit, /<script>\n[\s\S]*\n\troot\.StudioTab = StudioTab;\n/, 'tab.js');
	assert.ok(Buffer.byteLength(page) <= MAX_TAB_FILE, `${Buffer.byteLength(page)} bytes: over the ${MAX_TAB_FILE} a custom tab's file may be`);
	assert.deepEqual([...own.matchAll(/\s(?:src|href)="([^"]*)"/g)].map((m) => m[1]), [], 'nothing loaded by a tag');
	assert.deepEqual([...page.matchAll(/url\(\s*['"]?([^'")\s]*)/g)].map((m) => m[1]).filter((u) => !u.startsWith('data:')), [], 'no picture or typeface from an address');
	assert.doesNotMatch(page, /@import|@font-face/, 'no stylesheet or typeface from an address');
	assert.doesNotMatch(own, /https?:\/\//, 'no address in the page\'s own code');
	assert.doesNotMatch(own, /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|\.cookie\b|window\.open|\blocation\b|\bgsk_|Authorization/);
	assert.doesNotMatch(own, /\b(top|parent)\.|postMessage/, 'only tab.js talks to the panel');
});

test('every call it asks the panel for is one a custom tab may list, and the README lists exactly those', () => {
	const calls = new Set([...own.matchAll(/studio\.(?:call|can)\('(\w+)'/g)].map((m) => m[1]));
	assert.match(own, /studio\.command\(/);
	calls.add('sendPersistentServerCommand'); // what studio.command() sends on a persistent server
	for (const c of calls) assert.ok(TAB_CALLS.includes(c), `${c} is not a call a tab may list`);
	assert.doesNotMatch(own, /studio\.get\(/, 'calls by name, so the list above is the whole list');
	const listed = new Set([...readme.matchAll(/^\s*\| `(\w+)` \|/gm)].map((m) => m[1]));
	assert.deepEqual([...listed].sort(), [...calls].sort());
});

test('every change goes through the panel: Kick, Ban, Message, Save and console lines are commands, and nothing else writes', () => {
	const writes = [...own.matchAll(/studio\.call\('(\w+)'/g)].map((m) => m[1]).filter((c) => !/^(get|list|stream)/.test(c));
	assert.deepEqual(writes, [], 'no write by call(): every change is a command the panel confirms');
	for (const action of ['kick', 'ban', 'message', 'save']) assert.match(own, new RegExp(`\\b${action}: '[^']+'`), `LINES.${action}`);
	assert.doesNotMatch(page, /\bconfirm\(|\balert\(|\bprompt\(/, 'the panel asks; the page draws no question of its own');
});

test('a console line never carries ; | " or a line break from a player\'s name or a message', () => {
	assert.match(own, /const safe = \(v\) => !\/\[;\|"\\x00-\\x1f\\x7f\]\/\.test\(v\);/);
	const send = own.slice(own.indexOf('async function send('), own.indexOf('function remember('));
	assert.ok(send.indexOf('every(safe)') > 0 && send.indexOf('every(safe)') < send.indexOf('studio.command({ line'), 'checked before the line is sent');
});
