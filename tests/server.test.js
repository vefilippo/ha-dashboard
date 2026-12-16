import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import WebSocket from 'ws';
import { createApp, lockPath } from '../solution/src/server.js';
import { sampleConfig } from '../tools/sample-config.js';
import { defaultConfig } from '../solution/src/default-config.js';

const silent = { log() {}, warn() {}, error() {}, info() {} };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const UNIT = 20; // test undo unit: 1 "second" = 20 ms (default undoSeconds 10 -> 200 ms window)

class FakeHa extends EventEmitter {
  constructor() {
    super();
    this.isConnected = true;
    this.states = [];
    this.calls = [];
    this.failCalls = false;
    this.wsCommands = [];
  }
  start() {}
  stop() {}
  async getStates() { return this.states; }
  async wsCommand(msg) { this.wsCommands.push(msg); return {}; }
  async callService(domain, service, opts) {
    this.calls.push({ domain, service, ...opts });
    if (this.failCalls) throw new Error('ha down');
    return {};
  }
}

const st = (entity_id, state, attributes = {}) => ({ entity_id, state, attributes });
const baseStates = () => [
  st('light.switch_2_lightbulb', 'on'),
  st('group.residenti', 'home', { entity_id: ['person.a', 'person.b'] }),
  st('person.a', 'home', { friendly_name: 'Alice' }),
  st('person.b', 'not_home', { friendly_name: 'Bob' }),
  st('light.zeta', 'off', { friendly_name: 'Zeta' }),
  st('light.alpha', 'off', { friendly_name: 'Alpha' }),
];

let dir, publicDir, configPath, ha, app, base, port;

async function start(opts = {}, cfgPatch = {}) {
  fs.writeFileSync(configPath, JSON.stringify({ ...sampleConfig(), ...cfgPatch }));
  ha = new FakeHa();
  ha.states = baseStates();
  app = createApp({ configPath, ha, publicDir, logger: silent, heartbeatMs: 50, weatherEveryMs: 3600000, undoUnitMs: UNIT, version: '1.2.3', haUrl: 'http://ha.local:8123', ...opts });
  const addr = await app.listen(0, '127.0.0.1');
  port = addr.port;
  base = `http://127.0.0.1:${port}`;
  ha.emit('connected');
  await new Promise((r) => setTimeout(r, 20));
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingresso-srv-'));
  publicDir = path.join(dir, 'public');
  fs.mkdirSync(publicDir);
  fs.writeFileSync(path.join(publicDir, 'index.html'), '<h1>panel</h1>');
  fs.writeFileSync(path.join(publicDir, 'settings.html'), '<h1>settings</h1>');
  fs.writeFileSync(path.join(publicDir, 'app.js'), 'console.log(1)');
  // The real language files: the server lists them and validates config.language against them.
  fs.cpSync(new URL('../solution/public/i18n/', import.meta.url), path.join(publicDir, 'i18n'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'SECRET');
  configPath = path.join(dir, 'config.json');
});

afterEach(async () => {
  await app?.close();
  app = null;
  fs.rmSync(dir, { recursive: true, force: true });
});

function connectWs(p = '/ws') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${p}`, { origin: `http://127.0.0.1:${port}` });
  const queue = [];
  const waiters = [];
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString());
    const w = waiters.findIndex((x) => x.pred(m));
    if (w >= 0) waiters.splice(w, 1)[0].resolve(m);
    else queue.push(m);
  });
  ws.next = (pred = () => true, ms = 2000) => new Promise((resolve, reject) => {
    const i = queue.findIndex(pred);
    if (i >= 0) return resolve(queue.splice(i, 1)[0]);
    const w = { pred, resolve: (m) => { clearTimeout(t); resolve(m); } };
    // A timed-out wait unregisters, so it cannot swallow a later message.
    const t = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); reject(new Error('ws timeout')); }, ms);
    waiters.push(w);
  });
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

const JSON_H = { 'content-type': 'application/json' };
const get = (p) => fetch(base + p);

test('GET / and /settings serve html with no-cache; unknown -> 404', async () => {
  await start();
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  assert.equal(await r.text(), '<h1>panel</h1>');
  assert.equal(await (await get('/settings')).text(), '<h1>settings</h1>');
  const js = await get('/app.js');
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal((await get('/nope.css')).status, 404);
});

test('path traversal -> 404', async () => {
  await start();
  for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/%2e%2e%2fsecret.txt']) {
    const raw = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port, path: p }, (res) => { res.resume(); resolve(res.statusCode); });
    });
    assert.equal(raw, 404, p);
  }
});

test('healthz: 200 connected with version, 503 when down', async () => {
  await start();
  let r = await get('/healthz');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.ha, 'connected');
  assert.equal(j.version, '1.2.3');
  assert.equal(typeof j.lastEventAgeS, 'number');
  ha.isConnected = false;
  r = await get('/healthz');
  assert.equal(r.status, 503);
  assert.equal((await r.json()).ha, 'down');
});

test('healthz: lastEventAgeS null before any event', async () => {
  fs.writeFileSync(configPath, JSON.stringify(sampleConfig()));
  ha = new FakeHa();
  ha.isConnected = false;
  app = createApp({ configPath, ha, publicDir, logger: silent });
  port = (await app.listen(0, '127.0.0.1')).port;
  base = `http://127.0.0.1:${port}`;
  const r = await get('/healthz');
  assert.equal(r.status, 503);
  assert.equal((await r.json()).lastEventAgeS, null);
});

test('GET /api/settings returns config, residenti, version; no token', async () => {
  process.env.HA_TOKEN = 'tok-should-not-leak';
  await start();
  const r = await get('/api/settings');
  assert.equal(r.status, 200);
  const text = await r.text();
  assert.ok(!text.includes('tok-should-not-leak'));
  const j = JSON.parse(text);
  assert.equal(j.version, '1.2.3');
  assert.equal(j.haUrl, 'http://ha.local:8123');
  assert.equal(j.config.weather, sampleConfig().weather);
  assert.deepEqual(j.residenti, [
    { entity_id: 'person.a', name: 'Alice', state: 'home' },
    { entity_id: 'person.b', name: 'Bob', state: 'not_home' },
  ]);
  delete process.env.HA_TOKEN;
});

test('tablet IP gets 403 on settings, api/settings (GET+PUT), api/entities', async () => {
  await start({}, { tabletIp: '127.0.0.1' });
  assert.equal((await get('/settings')).status, 403);
  assert.equal((await get('/settings.html')).status, 403);
  assert.equal((await get('/api/settings')).status, 403);
  assert.equal((await get('/api/entities?domain=light')).status, 403);
  const put = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: JSON.stringify(sampleConfig()) });
  assert.equal(put.status, 403);
  assert.equal((await get('/')).status, 200);
  assert.equal((await get('/healthz')).status, 200);
});

test('tablet lock-out compares the decoded, normalized path', async () => {
  await start({}, { tabletIp: '127.0.0.1' });
  const raw = (p) => new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: p }, (res) => { res.resume(); resolve(res.statusCode); });
  });
  for (const p of ['/%73ettings.html', '/%73ettings', '/settings.html/', '/.//settings.html', '/x/../settings.html', '/Settings.html', '/api/%73ettings', '/%61pi/entities?domain=light']) {
    assert.equal(await raw(p), 403, p);
  }
  assert.equal(await raw('/index.html'), 200);
  assert.equal(await raw('/%69ndex.html'), 200);
});

test('lockPath decodes and normalizes; undecodable -> null', () => {
  assert.equal(lockPath('/%73ettings.html'), '/settings.html');
  assert.equal(lockPath('/a/..//settings/'), '/settings');
  assert.equal(lockPath('/'), '/');
  assert.equal(lockPath('/%E0%A4%A'), null);
});

test('tabletIp null -> no lock-out; other tabletIp -> allowed', async () => {
  await start({}, { tabletIp: '10.9.9.9' });
  assert.equal((await get('/api/settings')).status, 200);
});

test('PUT invalid -> 400 with errors; config unchanged', async () => {
  await start();
  const r = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: JSON.stringify({ rooms: 'x' }) });
  assert.equal(r.status, 400);
  assert.ok((await r.json()).errors.length > 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(configPath, 'utf8')), sampleConfig());
  const bad = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: '{not json' });
  assert.equal(bad.status, 400);
  assert.deepEqual((await bad.json()).errors, [{ code: 'request.invalidJson', params: {} }]);
});

test('PUT body over 64 KB -> 413', async () => {
  await start();
  const r = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: 'x'.repeat(70 * 1024) }).catch((e) => e);
  if (r instanceof Response) {
    assert.equal(r.status, 413);
    assert.deepEqual((await r.json()).errors, [{ code: 'request.tooLarge', params: {} }]);
  } else assert.ok(r); // connection reset is acceptable for oversized body
});

test('PUT valid saves, broadcasts new view to ws clients', async () => {
  await start();
  const ws = await connectWs();
  const first = await ws.next((m) => m.type === 'view');
  assert.equal(first.view.rooms.length, 8);
  const cfg = { ...sampleConfig(), rooms: [{ name: 'Solo', lights: ['light.zeta'], covers: [] }] };
  const r = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: JSON.stringify(cfg) });
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).config.rooms, cfg.rooms.map((x) => ({ ...x, scenes: [], temperature: null, humidity: null })));
  const next = await ws.next((m) => m.type === 'view');
  assert.deepEqual(next.view.rooms.map((x) => x.name), ['Solo']);
  assert.deepEqual(JSON.parse(fs.readFileSync(configPath, 'utf8')).rooms, cfg.rooms.map((x) => ({ ...x, scenes: [], temperature: null, humidity: null })));
  ws.close();
});

test('PUT old-shape config (no v2 sections) is accepted and defaulted', async () => {
  await start();
  const old = sampleConfig();
  delete old.outside; delete old.energy; delete old.presets; delete old.ui;
  for (const r of old.rooms) { delete r.temperature; delete r.humidity; }
  const r = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: JSON.stringify(old) });
  assert.equal(r.status, 200);
  const d = defaultConfig();
  const want = { ...sampleConfig(), outside: d.outside, energy: d.energy, presets: d.presets, ui: d.ui };
  assert.deepEqual((await r.json()).config, want);
  assert.deepEqual(JSON.parse(fs.readFileSync(configPath, 'utf8')), want);
});

test('GET /api/entities filters by domain, sorted by name; bogus -> 400', async () => {
  await start();
  const r = await get('/api/entities?domain=light');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(j.map((e) => e.name), ['Alpha', 'Zeta', 'light.switch_2_lightbulb'].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(j.find((e) => e.name === 'Alpha'), { entity_id: 'light.alpha', name: 'Alpha' });
  const bogus = await get('/api/entities?domain=bogus');
  assert.equal(bogus.status, 400);
  assert.match((await bogus.json()).errors[0], /^domain deve essere uno tra: light, /);
  assert.equal((await get('/api/entities')).status, 400);
});

test('ws: view on connect and after state_changed (only when changed)', async () => {
  await start();
  const ws = await connectWs();
  const m = await ws.next((x) => x.type === 'view');
  assert.equal(m.haConnected, true);
  assert.equal(m.view.roomsOnCount, 1);
  ha.emit('state_changed', 'light.switch_2_lightbulb', st('light.switch_2_lightbulb', 'off'));
  const m2 = await ws.next((x) => x.type === 'view');
  assert.equal(m2.view.roomsOnCount, 0);
  // irrelevant change: no view broadcast
  ha.emit('state_changed', 'light.alpha', st('light.alpha', 'on'));
  await assert.rejects(ws.next((x) => x.type === 'view', 150), /timeout/);
  // removal
  ha.emit('state_changed', 'light.switch_2_lightbulb', null);
  ws.close();
});

test('ws: the first message is hello with the backend version', async () => {
  await start();
  const ws = await connectWs();
  const first = await ws.next();
  assert.deepEqual(first, { type: 'hello', version: '1.2.3' });
  assert.equal((await ws.next()).type, 'view');
  ws.close();
});

test('ws: an unversioned (dev) build says hello with its start time, so each deploy differs', async () => {
  await start({ version: 'dev' });
  const ws = await connectWs();
  const first = await ws.next();
  assert.equal(first.type, 'hello');
  assert.match(first.version, /^dev\+\d+$/);
  const again = await connectWs();
  assert.equal((await again.next()).version, first.version); // stable for the life of the process
  ws.close();
  again.close();
});

test('ws: state-driven views are coalesced (at most one per viewEveryMs), the last state always arrives', async () => {
  await start({ viewEveryMs: 200 });
  await wait(250); // past the window of the view broadcast at connect
  const ws = await connectWs();
  await ws.next((x) => x.type === 'view'); // on-connect view
  const views = [];
  const collect = async (ms) => {
    const end = Date.now() + ms;
    for (;;) {
      const left = end - Date.now();
      if (left <= 0) return;
      try { views.push(await ws.next((x) => x.type === 'view', left)); } catch { return; }
    }
  };
  const t0 = Date.now();
  // 10 changes in quick succession: 1 view at once (leading edge), 1 at the end of the window
  for (let i = 0; i < 10; i++) {
    ha.emit('state_changed', 'light.switch_2_lightbulb', st('light.switch_2_lightbulb', i % 2 ? 'on' : 'off'));
    await wait(5);
  }
  await collect(450);
  assert.equal(views.length, 2, `views: ${views.length}`);
  assert.equal(views[0].view.roomsOnCount, 0); // first change, sent at once
  assert.equal(views[1].view.roomsOnCount, 1); // last change (i = 9: on), sent on the trailing edge
  assert.ok(Date.now() - t0 >= 180);
  ws.close();
});

test('ws: view re-sent when HA connection state changes; heartbeat arrives', async () => {
  await start();
  const ws = await connectWs();
  await ws.next((x) => x.type === 'view');
  const hb = await ws.next((x) => x.type === 'heartbeat');
  assert.equal(hb.haConnected, true);
  ha.isConnected = false;
  ha.emit('disconnected');
  const v = await ws.next((x) => x.type === 'view');
  assert.equal(v.haConnected, false);
  ws.close();
});

test('ws: wrong path rejected', async () => {
  await start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/other`, { origin: `http://127.0.0.1:${port}` });
  await new Promise((resolve) => { ws.on('error', resolve); ws.on('close', resolve); });
  assert.notEqual(ws.readyState, WebSocket.OPEN);
});

test('ws: toggle_room intent calls HA service', async () => {
  await start();
  const ws = await connectWs();
  await ws.next((x) => x.type === 'view');
  ws.send(JSON.stringify({ type: 'intent', intent: { type: 'toggle_room', room: 'Ingresso' } }));
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(ha.calls.filter((c) => c.domain !== 'weather'), [
    { domain: 'light', service: 'turn_off', target: { entity_id: ['light.switch_2_lightbulb'] }, data: undefined },
  ]);
  ws.close();
});

test('ws: IntentError, bad JSON, wrong type and HA failure -> error to that client', async () => {
  await start();
  const ws = await connectWs();
  const other = await connectWs();
  await ws.next((x) => x.type === 'view');
  await other.next((x) => x.type === 'view');
  ws.send(JSON.stringify({ type: 'intent', intent: { type: 'toggle_room', room: 'Nope' } }));
  assert.equal((await ws.next((x) => x.type === 'error')).type, 'error');
  ws.send('{oops');
  assert.equal((await ws.next((x) => x.type === 'error')).type, 'error');
  ws.send(JSON.stringify({ type: 'hello' }));
  assert.equal((await ws.next((x) => x.type === 'error')).type, 'error');
  ha.failCalls = true;
  ws.send(JSON.stringify({ type: 'intent', intent: { type: 'toggle_room', room: 'Ingresso' } }));
  assert.equal((await ws.next((x) => x.type === 'error')).type, 'error');
  await assert.rejects(other.next((x) => x.type === 'error', 150), /timeout/);
  ws.close();
  other.close();
});

const rawGet = (p, headers) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p, headers }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
});

test('Host guard: foreign hostname -> 403; IPs, localhost, single-label, .local ok', async () => {
  await start();
  assert.equal(await rawGet('/healthz', { host: 'evil.example.com' }), 403);
  assert.equal(await rawGet('/healthz', { host: 'evil.example.com:8125' }), 403);
  for (const h of ['localhost:8125', '192.168.1.5:8125', '[::1]:8125', 'nas', 'panel.local:8125']) {
    assert.equal(await rawGet('/healthz', { host: h }), 200, h);
  }
});

test('ws: foreign or missing Origin rejected, matching Origin works', async () => {
  await start();
  for (const origin of ['http://evil.example.com', 'null', undefined]) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, origin ? { origin } : {});
    await new Promise((resolve) => { ws.on('error', resolve); ws.on('close', resolve); });
    assert.notEqual(ws.readyState, WebSocket.OPEN, String(origin));
  }
  const ok = await connectWs();
  assert.equal((await ok.next((x) => x.type === 'view')).type, 'view');
  ok.close();
});

test('Host guard: rejected Host explains to open the panel by IP', async () => {
  await start();
  const body = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/healthz', headers: { host: 'nas.home.arpa:8125' } }, (res) => {
      let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, b }));
    }).on('error', reject);
  });
  assert.equal(body.status, 403);
  assert.match(body.b, /Host non consentito: apri il pannello tramite indirizzo IP \(es\. http:\/\/192\.168\.1\.10:8125\/\)/);
});

test('PUT: foreign Origin -> 403, non-JSON content type -> 415', async () => {
  await start();
  const body = JSON.stringify(sampleConfig());
  let r = await fetch(base + '/api/settings', { method: 'PUT', headers: { ...JSON_H, origin: 'http://evil.example.com' }, body });
  assert.equal(r.status, 403);
  r = await fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'text/plain' }, body });
  assert.equal(r.status, 415);
  assert.deepEqual((await r.json()).errors, [{ code: 'request.contentType', params: {} }]);
  r = await fetch(base + '/api/settings', { method: 'PUT', headers: { ...JSON_H, origin: base }, body });
  assert.equal(r.status, 200);
});

test('failed getStates: haConnected false and healthz 503 until retry succeeds', async () => {
  fs.writeFileSync(configPath, JSON.stringify(sampleConfig()));
  ha = new FakeHa();
  ha.states = baseStates();
  let n = 0;
  ha.getStates = async () => { if (n++ === 0) throw new Error('timeout'); return ha.states; };
  app = createApp({ configPath, ha, publicDir, logger: silent, refillRetryMs: 30, weatherEveryMs: 3600000 });
  port = (await app.listen(0, '127.0.0.1')).port;
  base = `http://127.0.0.1:${port}`;
  ha.emit('connected');
  const ws = await connectWs();
  const first = await ws.next((x) => x.type === 'view');
  assert.equal(first.haConnected, false);
  assert.equal((await get('/healthz')).status, 503);
  const healed = await ws.next((x) => x.type === 'view' && x.haConnected === true);
  assert.equal(healed.view.roomsOnCount, 1);
  assert.equal((await get('/healthz')).status, 200);
  ws.close();
});

const svc = (calls) => calls.filter((c) => c.domain !== 'weather');
const intent = (ws, i) => ws.send(JSON.stringify({ type: 'intent', intent: i }));
// connect and drain the on-connect undo snapshot, so later waits see only changes
async function connectReady() {
  const ws = await connectWs();
  await ws.next((x) => x.type === 'undo');
  return ws;
}
const ESCI = { domain: 'script', service: 'turn_on', target: { entity_id: ['script.esci'] }, data: { variables: { max_home: 1 } } };

test('ws: presence_button -> undo broadcast to every client; script called only after the window', async () => {
  await start();
  const ws = await connectWs();
  const other = await connectWs();
  assert.deepEqual((await ws.next((x) => x.type === 'undo')).items, []);
  assert.deepEqual((await other.next((x) => x.type === 'undo')).items, []);
  intent(ws, { type: 'presence_button' });
  for (const c of [ws, other]) {
    const before = Date.now();
    const u = await c.next((x) => x.type === 'undo' && x.items.length === 1);
    assert.equal(typeof u.now, 'number'); // server clock at send time: panels measure their offset from it
    assert.ok(u.now <= Date.now() && u.now >= before - 1000);
    assert.ok(u.items[0].expiresAt > u.now);
    assert.equal(u.items[0].key, 'presence');
    assert.deepEqual(u.items[0].meta, { kind: 'leave' });
    assert.equal(typeof u.items[0].expiresAt, 'number');
  }
  await wait(100);
  assert.deepEqual(svc(ha.calls), []);
  assert.deepEqual((await other.next((x) => x.type === 'undo', 1000)).items, []);
  await wait(20);
  assert.deepEqual(svc(ha.calls), [ESCI]);
  ws.close();
  other.close();
});

test('ws: undo_cancel from a second client cancels; unknown key is a silent no-op', async () => {
  await start();
  const ws = await connectReady();
  const other = await connectReady();
  intent(ws, { type: 'presence_button' });
  const u = await other.next((x) => x.type === 'undo' && x.items.length === 1);
  other.send(JSON.stringify({ type: 'undo_cancel', key: u.items[0].key }));
  assert.deepEqual((await ws.next((x) => x.type === 'undo' && x.items.length === 0)).items, []);
  other.send(JSON.stringify({ type: 'undo_cancel', key: 'nope' }));
  other.send(JSON.stringify({ type: 'undo_cancel', key: { x: 1 } }));
  other.send(JSON.stringify({ type: 'undo_cancel' }));
  await wait(300);
  assert.deepEqual(svc(ha.calls), []);
  await assert.rejects(other.next((x) => x.type === 'error', 50), /timeout/);
  ws.close();
  other.close();
});

test('ws: second presence_button during the window adds no undo item and never double-calls', async () => {
  await start();
  const ws = await connectReady();
  intent(ws, { type: 'presence_button' });
  await ws.next((x) => x.type === 'undo' && x.items.length === 1);
  intent(ws, { type: 'presence_button' });
  await assert.rejects(ws.next((x) => x.type === 'undo' && x.items.length === 1, 100), /timeout/);
  await wait(200);
  assert.deepEqual(svc(ha.calls), [ESCI]);
  ws.close();
});

test('ws: all_lights_off acts at once; undo_cancel turns on exactly the lights that were on', async () => {
  await start();
  ha.emit('state_changed', 'light.switch_7_lightbulb', st('light.switch_7_lightbulb', 'on'));
  const ws = await connectReady();
  intent(ws, { type: 'all_lights_off' });
  const u = await ws.next((x) => x.type === 'undo' && x.items.length === 1);
  assert.deepEqual(u.items[0].meta, { kind: 'lights_off' });
  assert.equal(u.items[0].key, 'lights_off');
  await wait(30);
  const off = svc(ha.calls);
  assert.equal(off.length, 1);
  assert.equal(off[0].service, 'turn_off');
  assert.equal(off[0].target.entity_id.length, sampleConfig().rooms.flatMap((r) => r.lights).length);
  ws.send(JSON.stringify({ type: 'undo_cancel', key: 'lights_off' }));
  await ws.next((x) => x.type === 'undo' && x.items.length === 0);
  await wait(30);
  assert.deepEqual(svc(ha.calls).slice(1), [
    { domain: 'light', service: 'turn_on', target: { entity_id: ['light.switch_2_lightbulb', 'light.switch_7_lightbulb'] }, data: undefined },
  ]);
  await wait(250);
  assert.equal(svc(ha.calls).length, 2);
  ws.close();
});

test('ws: all_covers close is deferred under covers_close', async () => {
  await start();
  const ws = await connectReady();
  intent(ws, { type: 'all_covers', action: 'close' });
  const u = await ws.next((x) => x.type === 'undo' && x.items.length === 1);
  assert.deepEqual(u.items[0], { key: 'covers_close', expiresAt: u.items[0].expiresAt, meta: { kind: 'covers', action: 'close' } });
  assert.deepEqual(svc(ha.calls), []);
  await ws.next((x) => x.type === 'undo' && x.items.length === 0, 1000);
  await wait(20);
  const calls = svc(ha.calls);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].service, 'close_cover');
  ws.close();
});

test('settings PUT changes the undo duration for the next action and refreshes stats', async () => {
  await start({}, { ui: { ...sampleConfig().ui, undoSeconds: 30 } });
  const ws = await connectReady();
  let t0 = Date.now();
  intent(ws, { type: 'presence_button' });
  let u = await ws.next((x) => x.type === 'undo' && x.items.length === 1);
  assert.ok(u.items[0].expiresAt - t0 >= 30 * UNIT, '30 units');
  const before = ha.wsCommands.length;
  const cfg = { ...sampleConfig(), ui: { ...sampleConfig().ui, undoSeconds: 3 }, energy: { ...sampleConfig().energy, totalEnergy: 'sensor.energia' } };
  const r = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: JSON.stringify(cfg) });
  assert.equal(r.status, 200);
  const v = await ws.next((x) => x.type === 'view' && x.view.ui?.undoSeconds === 3);
  assert.equal(v.view.ui.undoSeconds, 3);
  await wait(20);
  assert.ok(ha.wsCommands.length > before, 'stats refreshed on save');
  t0 = Date.now();
  intent(ws, { type: 'all_covers', action: 'open' });
  u = await ws.next((x) => x.type === 'undo' && x.items.some((i) => i.key === 'covers_open'));
  const d = u.items.find((i) => i.key === 'covers_open').expiresAt - t0;
  assert.ok(d >= 3 * UNIT && d < 25 * UNIT, `3 units, got ${d} ms`);
  ws.close();
});

test('GET /api/entities?domain=sensor filters by device_class; bad class -> 400', async () => {
  await start();
  ha.emit('state_changed', 'sensor.p', st('sensor.p', '12', { device_class: 'power', friendly_name: 'Potenza' }));
  ha.emit('state_changed', 'sensor.t', st('sensor.t', '21', { device_class: 'temperature', friendly_name: 'Temp' }));
  ha.emit('state_changed', 'sensor.x', st('sensor.x', '1', { friendly_name: 'Altro' }));
  let r = await get('/api/entities?domain=sensor&device_class=power');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), [{ entity_id: 'sensor.p', name: 'Potenza' }]);
  r = await get('/api/entities?domain=sensor&device_class=temperature');
  assert.deepEqual((await r.json()).map((e) => e.entity_id), ['sensor.t']);
  r = await get('/api/entities?domain=sensor');
  assert.deepEqual((await r.json()).map((e) => e.entity_id), ['sensor.x', 'sensor.p', 'sensor.t']);
  const battery = await get('/api/entities?domain=sensor&device_class=battery');
  assert.equal(battery.status, 400);
  assert.match((await battery.json()).errors[0], /^device_class deve essere uno tra: /);
  assert.equal((await get('/api/entities?domain=sensor&device_class=')).status, 400);
});

test('ws: IntentError -> its message, HA failure -> no_response, both with intentType, to that client only', async () => {
  await start();
  const ws = await connectWs();
  const other = await connectWs();
  intent(ws, { type: 'toggle_room', room: 'Nope' });
  assert.deepEqual(await ws.next((x) => x.type === 'error'), { type: 'error', message: 'unknown room: Nope', intentType: 'toggle_room' });
  ha.failCalls = true;
  intent(ws, { type: 'light_toggle', entityId: 'light.switch_2_lightbulb' });
  assert.deepEqual(await ws.next((x) => x.type === 'error'), { type: 'error', message: 'no_response', intentType: 'light_toggle' });
  await assert.rejects(other.next((x) => x.type === 'error', 100), /timeout/);
  ws.close();
  other.close();
});

test('ws: a new client gets view, last energy, last climate and the current undo list', async () => {
  await start();
  const ws = await connectWs();
  intent(ws, { type: 'presence_button' });
  await ws.next((x) => x.type === 'undo' && x.items.length === 1);
  const late = await connectWs();
  assert.equal((await late.next((x) => x.type === 'view')).haConnected, true);
  const e = await late.next((x) => x.type === 'energy');
  assert.equal(e.energy.todayKwh, null);
  assert.equal(e.energy.hourly.length, 24);
  assert.deepEqual((await late.next((x) => x.type === 'climate')).climate, { resolution: '5minute', rooms: [] });
  assert.deepEqual((await late.next((x) => x.type === 'undo')).items.map((i) => i.key), ['presence']);
  ws.close();
  late.close();
});

test('stats: refreshed after every HA (re)connect refill, not before; energy broadcast', async () => {
  const cfg = sampleConfig();
  cfg.energy.totalEnergy = 'sensor.energia';
  fs.writeFileSync(configPath, JSON.stringify(cfg));
  ha = new FakeHa();
  ha.states = baseStates();
  app = createApp({ configPath, ha, publicDir, logger: silent, weatherEveryMs: 3600000, undoUnitMs: UNIT });
  port = (await app.listen(0, '127.0.0.1')).port;
  await wait(20);
  assert.equal(ha.wsCommands.length, 0, 'no refresh before HA is synced');
  const ws = await connectWs();
  const atStart = ha.wsCommands.length;
  ha.emit('connected');
  await ws.next((x) => x.type === 'energy');
  assert.ok(ha.wsCommands.length > atStart, 'refresh after (re)connect');
  const afterFirst = ha.wsCommands.length;
  ha.isConnected = false;
  ha.emit('disconnected');
  ha.isConnected = true;
  ha.emit('connected');
  await ws.next((x) => x.type === 'energy');
  assert.ok(ha.wsCommands.length > afterFirst, 'refresh after reconnect');
  ws.close();
});

test('ws: undoable intent while HA is down -> no_response to that client, nothing starts', async () => {
  await start();
  const ws = await connectReady();
  ha.isConnected = false;
  ha.emit('disconnected');
  for (const type of ['all_lights_off', 'presence_button']) {
    intent(ws, { type });
    assert.deepEqual(await ws.next((x) => x.type === 'error'), { type: 'error', message: 'no_response', intentType: type });
  }
  intent(ws, { type: 'toggle_room', room: 'Ingresso' });
  ha.failCalls = true;
  assert.deepEqual(await ws.next((x) => x.type === 'error'), { type: 'error', message: 'no_response', intentType: 'toggle_room' });
  await assert.rejects(ws.next((x) => x.type === 'undo', 50), /timeout/);
  assert.deepEqual(svc(ha.calls).map((c) => c.service), ['turn_off']);
  ws.close();
});

test('ws: a queued call failing at expiry -> no_response with key to every client', async () => {
  await start();
  const ws = await connectReady();
  const other = await connectReady();
  intent(ws, { type: 'presence_button' });
  await ws.next((x) => x.type === 'undo' && x.items.length === 1);
  ha.failCalls = true;
  const want = { type: 'error', message: 'no_response', intentType: 'presence_button', key: 'presence' };
  assert.deepEqual(await ws.next((x) => x.type === 'error', 1000), want);
  assert.deepEqual(await other.next((x) => x.type === 'error', 1000), want);
  ws.close();
  other.close();
});

test('ws: all_lights_off with no light on turns off at once without an undo item', async () => {
  await start();
  ha.emit('state_changed', 'light.switch_2_lightbulb', st('light.switch_2_lightbulb', 'off'));
  const ws = await connectReady();
  intent(ws, { type: 'all_lights_off' });
  await assert.rejects(ws.next((x) => x.type === 'undo', 100), /timeout/);
  assert.deepEqual(svc(ha.calls).map((c) => c.service), ['turn_off']);
  ws.close();
});

test('ws: all_covers open replaces a pending close; only open_cover is sent', async () => {
  await start();
  const ws = await connectReady();
  intent(ws, { type: 'all_covers', action: 'close' });
  await ws.next((x) => x.type === 'undo' && x.items.length === 1);
  intent(ws, { type: 'all_covers', action: 'open' });
  await ws.next((x) => x.type === 'undo' && x.items.length === 0); // close cancelled
  await ws.next((x) => x.type === 'undo' && x.items.length === 1 && x.items[0].key === 'covers_open');
  await ws.next((x) => x.type === 'undo' && x.items.length === 0, 1000); // open expired
  await wait(20);
  assert.deepEqual(svc(ha.calls).map((c) => c.service), ['open_cover']);
  ws.close();
});

test('close() with a pending item never fires its deferred call', async () => {
  await start();
  const ws = await connectReady();
  intent(ws, { type: 'presence_button' });
  await ws.next((x) => x.type === 'undo' && x.items.length === 1);
  await app.close();
  app = null;
  await wait(300);
  assert.deepEqual(svc(ha.calls), []);
});

test('R23 (c): an invalid config file is reported by GET /api/settings until a good save', async () => {
  await start({}, { rooms: 'x' });
  const j = await (await get('/api/settings')).json();
  assert.deepEqual(j.configError.errors.map((e) => e.code), ['room.list']);
  assert.ok(j.configError.backup.startsWith(`${configPath}.invalid-`));
  assert.ok(fs.existsSync(j.configError.backup));
  assert.deepEqual(j.config, { ...defaultConfig(), language: 'it' });
  const bad = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: JSON.stringify({ rooms: 'x' }) });
  assert.equal(bad.status, 400);
  assert.notEqual((await (await get('/api/settings')).json()).configError, null, 'a failed save keeps the error');
  const ok = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: JSON.stringify(sampleConfig()) });
  assert.equal(ok.status, 200);
  assert.equal((await (await get('/api/settings')).json()).configError, null);
});

test('R23 (b): an invalid config file keeps its tablet lock-out', async () => {
  await start({}, { tabletIp: '127.0.0.1', rooms: 'x' });
  assert.equal((await get('/api/settings')).status, 403);
});

test('GET /api/settings: configError null for a valid file', async () => {
  await start();
  assert.equal((await (await get('/api/settings')).json()).configError, null);
});

test('lightHold: a held light shows a new state only once it lasted; a flap back is never broadcast', async () => {
  await start({ holdUnitMs: 20 }, { lightHold: { 'light.switch_2_lightbulb': 5 } }); // 100 ms hold
  const ws = await connectWs();
  assert.equal((await ws.next((x) => x.type === 'view')).view.roomsOnCount, 1);
  ha.emit('state_changed', 'light.switch_2_lightbulb', st('light.switch_2_lightbulb', 'off'));
  await new Promise((r) => setTimeout(r, 40));
  ha.emit('state_changed', 'light.switch_2_lightbulb', st('light.switch_2_lightbulb', 'on'));
  await assert.rejects(ws.next((x) => x.type === 'view', 200), /timeout/);
  ha.emit('state_changed', 'light.switch_2_lightbulb', st('light.switch_2_lightbulb', 'off'));
  await assert.rejects(ws.next((x) => x.type === 'view', 60), /timeout/);
  assert.equal((await ws.next((x) => x.type === 'view', 1000)).view.roomsOnCount, 0);
  ws.close();
});

test('lightHold: after a panel command the light confirms at once (no hold)', async () => {
  await start({ holdUnitMs: 1000 }, { lightHold: { 'light.switch_2_lightbulb': 30 } });
  const ws = await connectWs();
  await ws.next((x) => x.type === 'view');
  ws.send(JSON.stringify({ type: 'intent', intent: { type: 'toggle_room', room: 'Ingresso' } }));
  await new Promise((r) => setTimeout(r, 50));
  ha.emit('state_changed', 'light.switch_2_lightbulb', st('light.switch_2_lightbulb', 'off'));
  assert.equal((await ws.next((x) => x.type === 'view' && x.view.roomsOnCount === 0, 1000)).view.roomsOnCount, 0); // views are coalesced to 2/s
  ws.close();
});

test('lightHold: a tap while a flap is held shows the latest HA state without a new event', async () => {
  await start({ holdUnitMs: 1000 }, { lightHold: { 'light.switch_2_lightbulb': 30 } });
  const ws = await connectWs();
  assert.equal((await ws.next((x) => x.type === 'view')).view.roomsOnCount, 1);
  ha.emit('state_changed', 'light.switch_2_lightbulb', st('light.switch_2_lightbulb', 'off')); // held
  await new Promise((r) => setTimeout(r, 50));
  ws.send(JSON.stringify({ type: 'intent', intent: { type: 'toggle_room', room: 'Ingresso' } }));
  // turn_off lands on the state HA already has: no state_changed follows, the view must still say off
  assert.equal((await ws.next((x) => x.type === 'view' && x.view.roomsOnCount === 0, 1000)).view.roomsOnCount, 0);
  ws.close();
});

test('scenes: tap on an off room runs its default scene, the run lights it, a panel light change clears it', async () => {
  const scenes = [{ entity: 'script.sala_soft', name: 'Soft' }];
  const rooms = sampleConfig().rooms.map((r) => (r.name === 'Sala' ? { ...r, lights: ['light.alpha', 'light.zeta'], scenes } : r));
  await start({}, { rooms });
  ha.states.push(st('script.sala_soft', 'off', { last_triggered: '2026-12-15T10:00:00Z' }));
  ha.emit('connected'); // HA already has the script: refill the cache
  await wait(30);
  const ws = await connectWs();
  await ws.next((x) => x.type === 'view');
  ws.send(JSON.stringify({ type: 'intent', intent: { type: 'toggle_room', room: 'Sala' } }));
  await wait(50);
  assert.deepEqual(ha.calls.at(-1), { domain: 'script', service: 'turn_on', target: { entity_id: ['script.sala_soft'] }, data: undefined });
  ha.emit('state_changed', 'script.sala_soft', st('script.sala_soft', 'on', { last_triggered: '2026-12-15T11:00:00Z' }));
  ha.emit('state_changed', 'light.alpha', st('light.alpha', 'on'));
  const lit = await ws.next((x) => x.type === 'view' && x.view.rooms.find((r) => r.name === 'Sala').scene === 'script.sala_soft', 1500);
  assert.deepEqual(lit.view.rooms.find((r) => r.name === 'Sala').scenes, [{ entity: 'script.sala_soft', name: 'Soft', default: true }]);
  ws.send(JSON.stringify({ type: 'intent', intent: { type: 'light_toggle', entityId: 'light.zeta' } }));
  await wait(50);
  ha.emit('state_changed', 'light.zeta', st('light.zeta', 'on')); // the room stays on: only the panel change clears it
  await ws.next((x) => x.type === 'view' && x.view.rooms.find((r) => r.name === 'Sala').scene === null, 1500);
  ws.send(JSON.stringify({ type: 'intent', intent: { type: 'run_scene', room: 'Sala', entity: 'script.esci' } }));
  assert.equal((await ws.next((x) => x.type === 'error')).message, 'unknown scene: script.esci');
  ws.close();
});

test('scenes: /api/entities lists scene entities', async () => {
  await start();
  ha.states.push(st('scene.sala_cena', '2026-12-15T10:00:00Z', { friendly_name: 'Cena' }));
  ha.emit('connected'); // refill the cache with the new state
  await wait(30);
  const r = await fetch(`${base}/api/entities?domain=scene`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), [{ entity_id: 'scene.sala_cena', name: 'Cena' }]);
});

test('scenes: a scene run skips the per-light wait of the lights of its rooms', async () => {
  const scenes = [{ entity: 'script.sala_soft', name: 'Soft' }];
  const rooms = sampleConfig().rooms.map((r) => (r.name === 'Sala' ? { ...r, lights: ['light.alpha'], scenes } : r));
  await start({ holdUnitMs: 1000 }, { rooms, lightHold: { 'light.alpha': 30 } });
  const ws = await connectWs();
  await ws.next((x) => x.type === 'view');
  ws.send(JSON.stringify({ type: 'intent', intent: { type: 'toggle_room', room: 'Sala' } }));
  await wait(50);
  ha.emit('state_changed', 'light.alpha', st('light.alpha', 'on'));
  await ws.next((x) => x.type === 'view' && x.view.rooms.find((r) => r.name === 'Sala').on, 1000);
  ws.close();
});

test('offScript: turning a room off runs its off script and its lights skip the per-light wait', async () => {
  const rooms = sampleConfig().rooms.map((r) => (r.name === 'Sala' ? { ...r, lights: ['light.alpha'], offScript: 'script.sala_spegni' } : r));
  await start({ holdUnitMs: 1000 }, { rooms, lightHold: { 'light.alpha': 30 } });
  ha.states.push(st('light.alpha', 'on'));
  ha.emit('connected');
  await wait(30);
  const ws = await connectWs();
  await ws.next((x) => x.type === 'view' && x.view.rooms.find((r) => r.name === 'Sala').on, 1000);
  ws.send(JSON.stringify({ type: 'intent', intent: { type: 'toggle_room', room: 'Sala' } }));
  await wait(50);
  assert.deepEqual(ha.calls.at(-1), { domain: 'script', service: 'turn_on', target: { entity_id: ['script.sala_spegni'] }, data: undefined });
  ha.emit('state_changed', 'light.alpha', st('light.alpha', 'off'));
  await ws.next((x) => x.type === 'view' && !x.view.rooms.find((r) => r.name === 'Sala').on, 1000);
  ws.close();
});

// ---------- languages ----------

test('languages: GET /api/settings lists them; a PUT with another language reaches every panel view', async () => {
  await start();
  const j = await (await get('/api/settings')).json();
  assert.deepEqual(j.languages.map((l) => l.code), ['en', 'it']);
  assert.equal(j.config.language, 'it');
  const ws = await connectWs();
  assert.equal((await ws.next((x) => x.type === 'view')).view.language, 'it');
  const r = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: JSON.stringify({ ...sampleConfig(), language: 'en' }) });
  assert.equal(r.status, 200);
  assert.equal((await ws.next((x) => x.type === 'view' && x.view.language === 'en', 1500)).view.language, 'en');
  ws.close();
});

test('languages: an unknown language is refused with its code', async () => {
  await start();
  const r = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: JSON.stringify({ ...sampleConfig(), language: 'xx' }) });
  assert.equal(r.status, 400);
  assert.deepEqual((await r.json()).errors, [{ code: 'language.unknown', params: { value: 'xx' } }]);
});

test('languages: request errors of PUT /api/settings are codes too', async () => {
  await start();
  const a = await fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'text/plain' }, body: '{}' });
  assert.deepEqual((await a.json()).errors, [{ code: 'request.contentType', params: {} }]);
  const b = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: '{oops' });
  assert.deepEqual((await b.json()).errors, [{ code: 'request.invalidJson', params: {} }]);
});

const hostText = (host) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: '/healthz', headers: { host } }, (res) => {
    let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => resolve({ status: res.statusCode, b }));
  }).on('error', reject);
});

test('languages: the foreign-host 403 is in the configured language', async () => {
  await start({}, { language: 'en' });
  const r = await hostText('nas.home.arpa:8125');
  assert.equal(r.status, 403);
  assert.match(r.b, /Host not allowed: open the panel by its IP address \(e\.g\. http:\/\/192\.168\.1\.10:8125\/\)/);
});

test('empty install: no weather entity -> no forecast polling and no weather in the view', async () => {
  await start({}, { weather: null });
  const ws = await connectWs();
  const v = (await ws.next((x) => x.type === 'view')).view;
  assert.equal(v.weather, null);
  await wait(50);
  assert.ok(!ha.calls.some((c) => c.domain === 'weather'), 'no get_forecasts call');
  ws.close();
});

test('languages: with no language files readable the server still loads and saves the config', async () => {
  fs.rmSync(path.join(publicDir, 'i18n'), { recursive: true, force: true });
  await start();
  const j = await (await get('/api/settings')).json();
  assert.equal(j.configError, null);
  assert.equal(j.config.rooms.length, sampleConfig().rooms.length);
  const r = await fetch(base + '/api/settings', { method: 'PUT', headers: JSON_H, body: JSON.stringify(sampleConfig()) });
  assert.equal(r.status, 200);
});
