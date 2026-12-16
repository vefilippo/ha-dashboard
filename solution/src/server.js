import http from 'node:http';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { loadConfigWithStatus, saveConfig, validateConfig, withDefaults, setServerEnglish } from './config.js';
import { listLanguages, readCatalog } from './languages.js';
import { createTranslator } from '../public/i18n.js';
import { buildView } from './view-model.js';
import { resolveIntent, IntentError, undoPlan, scenesTouched } from './intents.js';
import { createSceneMemory } from './scene-memory.js';
import { summarizeWeather, startWeatherPolling } from './weather.js';
import { createStatsPoller } from './stats.js';
import { createUndoQueue } from './undo.js';
import { createLightHold } from './light-hold.js';
import { sendJson, sendText, serveStatic, readJson } from './static.js';

const ENTITY_DOMAINS = ['light', 'switch', 'cover', 'weather', 'script', 'scene', 'person', 'automation', 'group', 'sensor'];
const DEVICE_CLASSES = ['power', 'energy', 'temperature', 'humidity'];
const OPPOSITE = { covers_open: 'covers_close', covers_close: 'covers_open' };
const intentTypeOfKey = (key) =>
  key === 'presence' ? 'presence_button' : key === 'lights_off' ? 'all_lights_off' : key.startsWith('covers_') ? 'all_covers' : null;
const LOCKED_PATHS = new Set(['/settings', '/settings.html', '/api/settings', '/api/entities']);

// DNS-rebinding guard: only IP literals, localhost, single-label and *.local hosts.
const HOST_OK = [
  /^\[[0-9a-f:.]+\](:\d+)?$/i,
  /^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/,
  /^[a-z0-9-]+(:\d+)?$/i,
  /^[a-z0-9-]+(\.[a-z0-9-]+)*\.local(:\d+)?$/i,
];
const hostAllowed = (host) => typeof host === 'string' && HOST_OK.some((re) => re.test(host));

function originMatchesHost(origin, host) {
  try {
    return new URL(origin).host.toLowerCase() === String(host).toLowerCase();
  } catch {
    return false;
  }
}

const normalizeIp = (ip) => (typeof ip === 'string' ? ip.replace(/^::ffff:/i, '') : ip);

// The path as serveStatic resolves it (decoded; dot segments, repeated and trailing slashes folded;
// lower case for case-insensitive dev file systems), so a variant such as /%73ettings.html cannot
// slip past the tablet lock-out. Undecodable -> null (serveStatic answers 404 to those anyway).
export function lockPath(pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch { return null; }
  p = path.posix.normalize(p.replace(/\\/g, '/'));
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p.toLowerCase();
}

export function createApp({
  configPath,
  ha,
  publicDir,
  version = process.env.APP_VERSION ?? 'dev',
  haUrl = null,
  logger = console,
  heartbeatMs = 5000,
  weatherEveryMs = 1800000,
  refillRetryMs = 1000,
  undoUnitMs = 1000, // ms per configured undo "second" (tests shrink it)
  viewEveryMs = 500, // state-driven view broadcasts are coalesced to at most one per this period
  holdUnitMs = 1000, // ms per configured lightHold "second" (tests shrink it)
}) {
  // Sent in the first WS message; a panel reloads when it changes (deploy). Unversioned builds ('dev',
  // VERSION 0.0.0) add the start time, so their deploys reload the panel too (as does a restart).
  const frontendVersion = version === 'dev' ? `dev+${Date.now()}` : String(version);
  // Interface languages: the catalogs in <publicDir>/i18n (read once; a new file needs a restart).
  const i18nDir = path.join(publicDir, 'i18n');
  const languages = listLanguages(i18nDir);
  // No readable language file at all: do not let that reject every config (no check rather than none allowed).
  const languageCodes = languages.length ? languages.map((l) => l.code) : undefined;
  const englishCatalog = readCatalog(i18nDir, 'en');
  const translators = new Map();
  const translator = (code) => {
    if (!translators.has(code)) translators.set(code, createTranslator({ code, catalog: readCatalog(i18nDir, code) ?? englishCatalog, fallback: englishCatalog }));
    return translators.get(code);
  };
  setServerEnglish(translator('en')); // logs and thrown errors word validation codes in English
  const loaded = loadConfigWithStatus(configPath, { warn: (m) => logger.warn?.(m), languages: languageCodes });
  let config = loaded.config;
  let configError = loaded.error; // ruling R23: shown on the settings page until a good save
  const cache = new Map();
  let lastForecast = null;
  let lastEventAt = null;
  let lastSent = null;
  let lastViewAt = 0;
  let viewTimer = null;
  let weather = null;
  let lastEnergy = null;
  let lastClimate = null;

  const states = () => Object.fromEntries(cache);
  let synced = false;
  let refillGen = 0;
  let refillTimer = null;
  const haConnected = () => Boolean(ha.isConnected) && synced;

  function safeBroadcast(force = false) {
    try { broadcastView(force); } catch (e) { logger.error?.(`broadcast failed: ${e.message}`); }
  }

  async function refill(gen, delay) {
    try {
      const all = await ha.getStates();
      if (gen !== refillGen) return;
      cache.clear();
      lightHold.reset();
      sceneMemory.reset();
      for (const st of all) cache.set(st.entity_id, st);
      lastEventAt = Date.now();
      synced = true;
      safeBroadcast(true);
      weather?.refresh();
      stats.refresh();
    } catch (e) {
      if (gen !== refillGen) return;
      logger.error?.(`getStates failed: ${e.message}; retrying in ${delay} ms`);
      refillTimer = setTimeout(() => refill(gen, Math.min(delay * 2, 30000)), delay);
    }
  }

  function currentView() {
    const summary = config.weather ? summarizeWeather(cache.get(config.weather), lastForecast) : null; // none configured: no weather
    const view = buildView(config, states(), summary);
    sceneMemory.apply(view.rooms);
    return view;
  }

  const wss = new WebSocketServer({ noServer: true });
  const send = (ws, msg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const broadcast = (msg) => wss.clients.forEach((c) => send(c, msg));

  function broadcastView(force = false) {
    const msg = { type: 'view', view: currentView(), haConnected: haConnected() };
    const key = JSON.stringify(msg);
    if (!force && key === lastSent) return;
    lastSent = key;
    lastViewAt = Date.now();
    broadcast(msg);
  }

  // Power sensors change every few seconds: broadcast at once when the last view is older than
  // viewEveryMs, else once at the end of the period with the state as it is then (the last change
  // is never dropped, only merged with the ones before it).
  function scheduleView() {
    if (viewTimer) return;
    const wait = lastViewAt + viewEveryMs - Date.now();
    if (wait <= 0) { safeBroadcast(); return; }
    viewTimer = setTimeout(() => { viewTimer = null; safeBroadcast(); }, wait);
  }

  function startWeather() {
    weather?.stop();
    lastForecast = null;
    weather = null;
    if (!config.weather) return; // an empty install has no weather entity: nothing to poll
    weather = startWeatherPolling(ha, config.weather, (forecast) => {
      lastForecast = forecast;
      broadcastView();
    }, weatherEveryMs, logger);
  }

  ha.on('connected', () => {
    refillGen += 1;
    clearTimeout(refillTimer);
    synced = false;
    safeBroadcast(true);
    refill(refillGen, refillRetryMs);
  });
  const onDown = () => {
    refillGen += 1;
    clearTimeout(refillTimer);
    synced = false;
    safeBroadcast(true);
  };
  ha.on('disconnected', onDown);
  ha.on('auth_invalid', onDown);
  // A light with a hold in Settings shows a new state only once it has lasted (light-hold.js).
  const sceneMemory = createSceneMemory({ rooms: () => config.rooms });
  const lightHold = createLightHold({
    holdMsFor: (id) => (config.lightHold?.[id] ?? 0) * holdUnitMs,
    shownState: (id) => cache.get(id),
    apply: (id, st) => {
      if (st === null || st === undefined) cache.delete(id);
      else cache.set(id, st);
      scheduleView();
    },
  });
  ha.on('state_changed', (entityId, newState) => {
    lastEventAt = Date.now();
    const before = cache.get(entityId); // scripts/scenes are never held: this is HA's previous state
    lightHold.onChange(entityId, newState);
    sceneMemory.onState(entityId, newState, before);
  });

  const heartbeat = setInterval(() => broadcast({ type: 'heartbeat', haConnected: haConnected() }), heartbeatMs);
  startWeather();

  const stats = createStatsPoller({
    ha,
    getConfig: () => config,
    onEnergy: (energy) => { lastEnergy = energy; broadcast({ type: 'energy', energy }); },
    onClimate: (climate) => { lastClimate = climate; broadcast({ type: 'climate', climate }); },
    logger,
  });

  // Runs a batch of ServiceCalls in order; the first failure rejects.
  async function runCalls(calls) {
    for (const call of calls) {
      const ids = [call.target?.entity_id ?? []].flat();
      lightHold.commanded(ids);
      // A scene or off-script run commands the lights of every room that lists it: they confirm without the wait.
      if (call.domain === 'script' || call.domain === 'scene') {
        const rooms = currentView().rooms.filter((r) => r.scenes.some((sc) => ids.includes(sc.entity)) || ids.includes(r.offScript));
        lightHold.commanded(rooms.flatMap((r) => r.lights.map((l) => l.entityId)));
      }
      await ha.callService(call.domain, call.service, { target: call.target, data: call.data });
    }
  }
  const undoMs = () => config.ui.undoSeconds * undoUnitMs;
  // now: the server clock at send time; panels measure their offset from it, so the countdown to
  // expiresAt (server epoch) is right even when the tablet clock is a few seconds off.
  const undoMsg = () => ({ type: 'undo', items: undo.list(), now: Date.now() });
  // A queued batch that fails is reported to every panel (the presence script
  // has no entity state to watch), then rethrown so the queue logs it.
  async function runQueued(calls, ctx) {
    try {
      await runCalls(calls);
    } catch (e) {
      broadcast({ type: 'error', message: 'no_response', intentType: intentTypeOfKey(ctx.key), key: ctx.key });
      throw e;
    }
  }
  // A pending item keeps the calls resolved when it started, even if settings change meanwhile.
  const undo = createUndoQueue({ undoMs: undoMs(), run: runQueued, onChange: () => broadcast(undoMsg()), logger });

  async function handleMessage(ws, raw) {
    let msg;
    try {
      try { msg = JSON.parse(raw.toString()); } catch { throw new IntentError('invalid JSON'); }
      if (msg?.type === 'undo_cancel') {
        if (typeof msg.key === 'string') undo.cancel(msg.key);
        return;
      }
      if (!msg || msg.type !== 'intent') throw new IntentError('unsupported message');
      const view = currentView();
      const calls = resolveIntent(config, view, msg.intent);
      sceneMemory.touch(scenesTouched(msg.intent, calls, view));
      const plan = undoPlan(msg.intent, calls, view);
      if (plan) {
        if (!haConnected()) throw new Error('Home Assistant not connected');
        const { key, ...opts } = plan;
        if (OPPOSITE[key]) undo.cancel(OPPOSITE[key]); // "Apri tutte" replaces a pending "Chiudi tutte" (no revert)
        undo.start(key, opts); // null when already pending: a second tap does nothing
        return;
      }
      await runCalls(calls);
    } catch (e) {
      if (!(e instanceof IntentError)) logger.error?.(`intent failed: ${e?.message ?? String(e)}`);
      const intentType = typeof msg?.intent?.type === 'string' ? msg.intent.type : null;
      send(ws, { type: 'error', message: e instanceof IntentError ? e.message : 'no_response', intentType });
    }
  }

  wss.on('connection', (ws) => {
    // First message: the backend version. A panel that saw another version reloads itself (deploy).
    send(ws, { type: 'hello', version: frontendVersion });
    send(ws, { type: 'view', view: currentView(), haConnected: haConnected() });
    if (lastEnergy) send(ws, { type: 'energy', energy: lastEnergy });
    if (lastClimate) send(ws, { type: 'climate', climate: lastClimate });
    send(ws, undoMsg());
    ws.on('error', () => {});
    ws.on('message', (raw) => handleMessage(ws, raw));
  });

  function entityName(s) {
    return s.attributes?.friendly_name ?? s.entity_id;
  }

  function residenti() {
    const members = cache.get(config.residentiGroup)?.attributes?.entity_id;
    if (!Array.isArray(members)) return [];
    return members.map((id) => ({ entity_id: id, name: cache.get(id) ? entityName(cache.get(id)) : id, state: cache.get(id)?.state ?? 'unknown' }));
  }

  async function handleApi(req, res, url) {
    if (url.pathname === '/api/settings') {
      if (req.method === 'GET') return sendJson(res, 200, { config, residenti: residenti(), version, haUrl, configError, languages });
      if (req.method === 'PUT') {
        if (req.headers.origin !== undefined && !originMatchesHost(req.headers.origin, req.headers.host)) {
          return sendText(res, 403, 'Forbidden');
        }
        if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) {
          return sendJson(res, 415, { errors: [{ code: 'request.contentType', params: {} }] });
        }
        const body = await readJson(req);
        if (body.tooLarge) { res.setHeader('connection', 'close'); return sendJson(res, 413, { errors: [{ code: 'request.tooLarge', params: {} }] }); }
        if (body.invalid) return sendJson(res, 400, { errors: [{ code: 'request.invalidJson', params: {} }] });
        const next = withDefaults(body.value);
        const errors = validateConfig(next, { languages: languageCodes });
        if (errors.length) return sendJson(res, 400, { errors });
        saveConfig(configPath, next, { languages: languageCodes });
        const prevWeather = config.weather;
        config = next;
        configError = null;
        if (config.weather !== prevWeather) startWeather();
        undo.setUndoMs(undoMs());
        lightHold.flush();
        stats.refresh();
        safeBroadcast(true);
        return sendJson(res, 200, { config });
      }
      return sendText(res, 405, 'Method not allowed');
    }
    // /api/entities
    const domain = url.searchParams.get('domain');
    if (!ENTITY_DOMAINS.includes(domain)) return sendJson(res, 400, { errors: [`domain deve essere uno tra: ${ENTITY_DOMAINS.join(', ')}`] });
    const deviceClass = url.searchParams.get('device_class');
    if (deviceClass !== null && !DEVICE_CLASSES.includes(deviceClass)) {
      return sendJson(res, 400, { errors: [`device_class deve essere uno tra: ${DEVICE_CLASSES.join(', ')}`] });
    }
    const list = [...cache.values()]
      .filter((s) => s.entity_id.startsWith(`${domain}.`))
      .filter((s) => deviceClass === null || s.attributes?.device_class === deviceClass)
      .map((s) => ({ entity_id: s.entity_id, name: entityName(s) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return sendJson(res, 200, list);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const { pathname } = url;
      if (!hostAllowed(req.headers.host)) {
        return sendText(res, 403, translator(config.language)('server.hostRejected', { example: 'http://192.168.1.10:8125/' }));
      }
      if (config.tabletIp && LOCKED_PATHS.has(lockPath(pathname)) && normalizeIp(req.socket.remoteAddress) === config.tabletIp) {
        return sendText(res, 403, 'Forbidden');
      }
      if (pathname === '/healthz' && req.method === 'GET') {
        const up = haConnected();
        return sendJson(res, up ? 200 : 503, {
          ha: up ? 'connected' : 'down',
          lastEventAgeS: lastEventAt === null ? null : Math.round((Date.now() - lastEventAt) / 1000),
          version,
        });
      }
      if (pathname === '/api/settings' || pathname === '/api/entities') {
        if (pathname === '/api/entities' && req.method !== 'GET') return sendText(res, 405, 'Method not allowed');
        return await handleApi(req, res, url);
      }
      if (req.method !== 'GET') return sendText(res, 405, 'Method not allowed');
      return serveStatic(res, publicDir, pathname);
    } catch (e) {
      logger.error?.(`request failed: ${e.message}`);
      if (!res.headersSent) sendText(res, 500, 'Internal error');
      else res.end();
    }
  });

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const { origin, host } = req.headers;
    if (!hostAllowed(host) || !origin || !originMatchesHost(origin, host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  return {
    server,
    listen(port, host) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve(server.address());
        });
      });
    },
    close() {
      clearInterval(heartbeat);
      clearTimeout(refillTimer);
      clearTimeout(viewTimer);
      refillGen += 1;
      weather?.stop();
      stats.stop();
      undo.dispose(); // pending undo items are dropped on shutdown
      lightHold.reset();
      sceneMemory.reset();
      for (const c of wss.clients) c.terminate();
      wss.close();
      return new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
        if (!server.listening) resolve();
      });
    },
  };
}
