import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '../solution/src/static.js';
import { stripTitles } from '../tools/sync-brand.js';
import { parseFontFaces } from '../tools/fetch-fonts.js';
import { WebSocket } from 'ws';
import { startFakeHa, FAKE_SENSORS, FAKE_SCENES, hourEnergyKwh, statisticDuringPeriod, statisticsDuringPeriod } from '../tools/fake-ha.js';

const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'solution', 'public');
const read = (rel) => fs.readFileSync(path.join(pub, rel), 'utf8');
const isRemote = (u) => /^(https?:)?\/\/|^data:|^#/.test(u);
const local = (u) => u.split(/[?#]/)[0].replace(/^\//, '');

test('assets referenced by index.html exist', () => {
  const html = read('index.html');
  const refs = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((u) => !isRemote(u));
  assert.ok(refs.length > 0);
  for (const ref of refs) assert.ok(fs.existsSync(path.join(pub, local(ref))), `missing ${ref}`);
});

test('fonts.css has no remote URLs and every font file it references exists', () => {
  const css = read('fonts.css');
  assert.ok(!/http/i.test(css), 'fonts.css must not reference http(s)');
  const urls = [...css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/g)].map((m) => m[1]);
  assert.ok(urls.length >= 4);
  for (const u of urls) assert.ok(fs.existsSync(path.join(pub, local(u))), `missing ${u}`);
  assert.ok(/font-display:\s*swap/.test(css));
});

test('every woff2 starts with the wOF2 magic', () => {
  const dir = path.join(pub, 'fonts');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.woff2'));
  assert.ok(files.length >= 4);
  for (const f of files) assert.equal(fs.readFileSync(path.join(dir, f)).subarray(0, 4).toString('latin1'), 'wOF2', f);
  assert.ok(fs.existsSync(path.join(dir, 'OFL.txt')));
});

// Table tags of a WOFF2 file, read from its table directory (W3C WOFF2 spec, section 5).
const KNOWN_TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];
function woff2Tags(buf) {
  const n = buf.readUInt16BE(12);
  let o = 48;
  const base128 = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const b = buf[o++];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new Error('bad UIntBase128');
  };
  const tags = [];
  for (let i = 0; i < n; i++) {
    const flags = buf[o++];
    const idx = flags & 0x3f;
    let tag;
    if (idx === 63) { tag = buf.toString('latin1', o, o + 4); o += 4; } else tag = KNOWN_TAGS[idx];
    const version = flags >> 6;
    base128();
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0;
    if (transformed) base128();
    tags.push(tag);
  }
  return tags;
}

test('every woff2 is a variable font (has an fvar table)', () => {
  const dir = path.join(pub, 'fonts');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.woff2'))) {
    assert.ok(woff2Tags(fs.readFileSync(path.join(dir, f))).includes('fvar'), `${f} has no fvar table`);
  }
});

test('manifest parses and its icons exist', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.name, 'Opossum Tana');
  assert.equal(m.short_name, 'Tana');
  assert.equal(m.display, 'fullscreen');
  assert.equal(m.orientation, 'landscape');
  assert.equal(m.background_color, '#3B1F3A');
  assert.equal(m.theme_color, '#3B1F3A');
  const meta = /<meta name="theme-color" content="([^"]+)">/.exec(read('index.html'));
  assert.equal(meta && meta[1], m.theme_color, 'index.html theme-color matches the manifest');
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  for (const i of m.icons) {
    const file = path.join(pub, local(i.src));
    assert.ok(fs.existsSync(file), `missing ${i.src}`);
    const png = fs.readFileSync(file);
    assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, i.sizes, `${i.src} pixel size`);
  }
});

test('brand SVGs and web icons are present and SVGs carry no <title>', () => {
  for (const f of ['lockup-opossum-tana-small-on-dark.svg', 'scene-casetta-on-dark.svg', 'scene-casetta-ospiti-on-dark.svg', 'mascot-playing-dead-on-dark.svg', 'mascot-waiting-on-dark.svg', 'favicon.svg']) {
    const svg = read(`img/${f}`);
    assert.ok(svg.includes('<svg'), f);
    assert.ok(!/<title/i.test(svg), `${f} has a <title>`);
  }
  for (const f of ['favicon.ico', 'favicon-16.png', 'favicon-32.png', 'favicon-48.png', 'apple-touch-icon.png']) {
    assert.ok(fs.existsSync(path.join(pub, 'img', f)), f);
  }
});

test('stripTitles removes <title> elements only', () => {
  assert.equal(stripTitles('<svg><title>Casa</title><g/></svg>'), '<svg><g/></svg>');
});

test('parseFontFaces reads the Google css2 shape', () => {
  const css = "/* latin */\n@font-face {\n  font-family: 'Figtree';\n  font-weight: 400;\n  src: url(https://x/y.woff2) format('woff2');\n  unicode-range: U+0000-00FF;\n}\n/* cyrillic */\n@font-face {\n  font-family: 'Figtree';\n  font-weight: 400;\n  src: url(https://x/z.woff2) format('woff2');\n}";
  const faces = parseFontFaces(css);
  assert.equal(faces.length, 2);
  assert.deepEqual([faces[0].family, faces[0].weight, faces[0].subset, faces[0].url], ['Figtree', '400', 'latin', 'https://x/y.woff2']);
});

test('fake HA statistics are deterministic, additive and respect units', () => {
  const t0 = Date.parse('2026-12-07T00:00:00Z');
  assert.equal(hourEnergyKwh(t0), hourEnergyKwh(t0));
  const q = (a, b, units) => statisticDuringPeriod({ statistic_id: FAKE_SENSORS.totalEnergy, fixed_period: { start_time: new Date(a).toISOString(), end_time: new Date(b).toISOString() }, units }).change;
  const whole = q(t0, t0 + 6 * 3600_000);
  const parts = q(t0, t0 + 3 * 3600_000) + q(t0 + 3 * 3600_000, t0 + 6 * 3600_000);
  assert.ok(Math.abs(whole - parts) < 0.002);
  assert.ok(whole > 0);
  assert.ok(Math.abs(q(t0, t0 + 6 * 3600_000, { energy: 'Wh' }) - whole * 1000) < 2);

  const res = statisticsDuringPeriod({ start_time: new Date(t0).toISOString(), end_time: new Date(t0 + 24 * 3600_000).toISOString(), statistic_ids: [FAKE_SENSORS.totalEnergy], period: 'hour', types: ['change'] });
  assert.equal(res[FAKE_SENSORS.totalEnergy].length, 24);
  assert.equal(res[FAKE_SENSORS.totalEnergy][0].start, t0);
  const means = statisticsDuringPeriod({ start_time: new Date(t0).toISOString(), end_time: new Date(t0 + 3600_000).toISOString(), statistic_ids: ['sensor.fake_temperature_sala'], period: '5minute', types: ['mean'] }, () => 'temperature');
  assert.equal(means['sensor.fake_temperature_sala'].length, 12);
  assert.ok(means['sensor.fake_temperature_sala'].every((r) => r.mean > 10 && r.mean < 30));
});

test('static server serves woff2 and webmanifest with their MIME types', async () => {
  const server = http.createServer((req, res) => serveStatic(res, pub, new URL(req.url, 'http://x').pathname));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const font = await fetch(`${base}/fonts/figtree-latin.woff2`);
    assert.equal(font.status, 200);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    await font.arrayBuffer();
    const man = await fetch(`${base}/manifest.webmanifest`);
    assert.equal(man.status, 200);
    assert.equal(man.headers.get('content-type'), 'application/manifest+json');
    await man.arrayBuffer();
  } finally {
    server.close();
  }
});

async function haClient(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/websocket`);
  const waiting = new Map();
  let id = 0;
  await new Promise((resolve, reject) => {
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: 't' }));
      else if (m.type === 'auth_ok') resolve();
      else if (m.type === 'result' || m.type === 'pong') waiting.get(m.id)?.(m);
    });
  });
  return {
    send: (msg) => new Promise((resolve) => { const i = ++id; waiting.set(i, resolve); ws.send(JSON.stringify({ ...msg, id: i })); }),
    close: () => ws.close(),
  };
}

test('fake HA: the leave script turns off group members, covers travel, bad input is rejected', async () => {
  const fake = await startFakeHa({ logger: {} });
  const c = await haClient(fake.port);
  try {
    assert.equal(fake.states.get('light.sala_rgb').state, 'on');
    const res = await c.send({ type: 'call_service', domain: 'script', service: 'turn_on', target: { entity_id: 'script.esci' } });
    assert.ok(res.success);
    for (const id of ['light.luci_sala', 'light.sala_rgb', 'light.sala_ct']) assert.equal(fake.states.get(id).state, 'off', id);

    const cover = 'cover.studio_tapparelle_studio';
    for (const position of [undefined, 'x']) {
      const bad = await c.send({ type: 'call_service', domain: 'cover', service: 'set_cover_position', target: { entity_id: cover }, service_data: { position } });
      assert.equal(bad.success, false);
    }
    const ok = await c.send({ type: 'call_service', domain: 'cover', service: 'set_cover_position', target: { entity_id: cover }, service_data: { position: 250 } });
    assert.ok(ok.success);

    const wide = await c.send({ type: 'recorder/statistics_during_period', start_time: '2020-01-01T00:00:00Z', end_time: '2026-01-01T00:00:00Z', statistic_ids: [FAKE_SENSORS.totalEnergy], period: 'hour', types: ['change'] });
    assert.equal(wide.success, false);
    const badIds = await c.send({ type: 'recorder/statistics_during_period', start_time: '2026-01-01T00:00:00Z', end_time: '2026-01-02T00:00:00Z', statistic_ids: [5], period: 'hour', types: ['change'] });
    assert.equal(badIds.success, false);
  } finally {
    c.close();
    await fake.close();
  }
});

test('fake HA recorder: unknown ids get no data, types are respected', () => {
  const win = { start_time: '2026-12-07T00:00:00Z', end_time: '2026-12-07T03:00:00Z', period: 'hour', types: ['change'] };
  assert.deepEqual(statisticsDuringPeriod({ ...win, statistic_ids: ['sensor.nope'] }), {});
  assert.equal(statisticDuringPeriod({ statistic_id: 'sensor.nope', fixed_period: { start_time: win.start_time, end_time: win.end_time } }).change, null);
  assert.deepEqual(statisticDuringPeriod({ statistic_id: FAKE_SENSORS.totalEnergy, fixed_period: { start_time: win.start_time, end_time: win.end_time }, types: ['mean'] }), {});
  assert.throws(() => statisticsDuringPeriod({ ...win, period: '5minute', end_time: '2026-03-01T00:00:00Z', start_time: '2026-01-01T00:00:00Z', statistic_ids: [FAKE_SENSORS.totalPower], types: ['mean'] }));
});

test('fake HA silentCovers: a cover reports only its final state, never opening/closing', async (t) => {
  const fake = await startFakeHa({ logger: {}, silentCovers: true });
  const c = await haClient(fake.port);
  const cover = 'cover.rolling_shutter_switch_3_window_covering';
  const seen = [];
  const orig = fake.states.set.bind(fake.states);
  fake.states.set = (id, v) => { if (id === cover) seen.push(v.state); return orig(id, v); };
  try {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const res = await c.send({ type: 'call_service', domain: 'cover', service: 'open_cover', target: { entity_id: cover } });
    assert.ok(res.success);
    assert.equal(fake.states.get(cover).state, 'closed');
    t.mock.timers.tick(5000);
    assert.deepEqual(seen, ['open']);
    assert.equal(fake.states.get(cover).attributes.current_position, 100);
  } finally {
    t.mock.timers.reset();
    c.close();
    await fake.close();
  }
});

test('fake HA answers ping with pong (the backend liveness check)', async () => {
  const fake = await startFakeHa({ logger: {} });
  const c = await haClient(fake.port);
  try {
    const res = await c.send({ type: 'ping' });
    assert.equal(res.type, 'pong');
  } finally {
    c.close();
    await fake.close();
  }
});

test('fake HA holdPower pins the power sensors until released', async () => {
  const fake = await startFakeHa({ logger: {} });
  try {
    fake.holdPower({ total: 2705, garage: 4000, lavatrice: 650, forno: 0, studio: 118 });
    const w = (id) => Number(fake.states.get(id).state);
    assert.equal(w(FAKE_SENSORS.totalPower), 2705);
    assert.equal(w(FAKE_SENSORS.garagePower), 4000);
    assert.deepEqual(FAKE_SENSORS.subMeters.map(w), [650, 0, 118]);
    assert.deepEqual(FAKE_SENSORS.subMeters.map((id) => fake.states.get(id).attributes.friendly_name), ['Lavatrice', 'Forno', 'Studio']);
    fake.holdPower(null);
    assert.notEqual(w(FAKE_SENSORS.totalPower), 2705);
  } finally {
    await fake.close();
  }
});

test('casetta scenes: both have the two windows, only the guests one has the light string', () => {
  const alone = read('img/scene-casetta-on-dark.svg');
  const guests = read('img/scene-casetta-ospiti-on-dark.svg');
  for (const svg of [alone, guests]) {
    assert.equal((svg.match(/<rect x="228" y="282"/g) || []).length, 1, 'left window');
    assert.equal((svg.match(/<rect x="516" y="282"/g) || []).length, 1, 'right window');
  }
  assert.ok(guests.includes('id="garland"'));
  assert.ok(!alone.includes('id="garland"'));
});

test('fake HA scenes: script runs set last_triggered, sala_soft lights Sala at 75 %, scene.turn_on stamps the scene', async () => {
  const fake = await startFakeHa({ logger: {} });
  const c = await haClient(fake.port);
  try {
    assert.deepEqual(FAKE_SCENES.map((s) => s.entity), ['script.sala_soft', 'script.sala_cena', 'scene.sala_film']);
    await c.send({ type: 'call_service', domain: 'script', service: 'turn_on', target: { entity_id: ['script.sala_soft'] } });
    assert.match(fake.states.get('script.sala_soft').attributes.last_triggered, /^\d{4}-\d\d-\d\dT/);
    assert.equal(fake.states.get('light.sala_ct').state, 'on');
    assert.equal(fake.states.get('light.sala_ct').attributes.brightness, 191);
    await c.send({ type: 'call_service', domain: 'scene', service: 'turn_on', target: { entity_id: ['scene.sala_film'] } });
    assert.match(fake.states.get('scene.sala_film').state, /^\d{4}-\d\d-\d\dT/);
  } finally {
    c.close();
    await fake.close();
  }
});
