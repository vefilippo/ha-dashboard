// Opossum Tana panel shell: WebSocket client, store, pages + pager + swipe, idle return to Casa
// (with the edge ring), offline state, undo bar and toast.
//
// Pages: each entry of PAGES is { id, title, stamp, root, render(store, send) }. The shell creates
// <section class="page"><div class="pin"></div><div class="stamp"></div></section> per page, sets
// page.root to the .pin element and calls page.render(store, send) after every store change, for the
// page on screen only (the others render when they are shown).
// While offline the shell greys and disables every .pin (content placed outside .pin stays live).
// Elements marked data-owns-drag own their horizontal drags (no page swipe); an element with
// data-cursor-active pauses the idle timer and hides the ring.
//
// Must run on the Android 11 system WebView (Chromium ~90).

import { fmtClock, fmtDate, weatherLine, undoText, lastDataLine } from './format.js';
import { weather as weatherIcon } from './icons.js';
import { createCasaPage } from './casa.js';
import { createSheet } from './sheet.js';
import { createEnergiaPage } from './energia.js';
import { createClimaPage } from './clima.js';
import { versionCheck, languageCheck, clockOffset, undoLeftMs, noteTimeouts, errorToast } from './shell-model.js';
import { loadLanguage, applyTexts, t } from './i18n.js';

const STALE_MS = 15000; // no WS message for this long = offline (server heartbeat every 5 s)
const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 10000;
const TOAST_MS = 4000;
const UNDO_HIDE_DELAY_MS = 150; // covers replacing each other send [] then the new list in one tick
const SWIPE_MIN_PX = 60;
const SWIPE_RATIO = 1.5;
const CLICK_SUPPRESS_MS = 300; // the click right after the swipe's pointerup (every primary pointerdown clears it)
const DEFAULT_HOME_AFTER_S = 60;
const DEFAULT_UNDO_S = 10;
const LANGUAGE_WAIT_MS = 8000;
const LANGUAGE_RETRY_MS = 3000;

const $ = (id) => document.getElementById(id);

export const store = {
  view: null,
  haConnected: false,
  energy: null,
  climate: null,
  undo: [],
  undoOffset: 0, // server clock - tablet clock, measured when the last 'undo' message arrived
  lastMessageAt: 0,
  page: 0,
  // shell-derived, read-only for pages:
  offline: false,
  lastDataAt: null, // last message received while HA was connected (for "Ultimo dato: HH:MM")
  lastError: null, // { message, intentType, key, at } of the last server error
};

// Created in buildPages(), once the language is loaded (titles and markup carry its texts).
const PAGES = [];

// "Regola" sheet (modal over Casa); casa.js opens it through window.tanaOpenRegola(roomName).
const sheet = createSheet({ send: (intent) => send(intent), toast: (text, timedOutIntents) => toast(text, timedOutIntents) });
window.tanaOpenRegola = (roomName) => sheet.open(roomName);

// ---------- WebSocket ----------

let ws = null;
let wsOpen = false;
let everClosed = false;
let reconnectMs = RECONNECT_MIN_MS;
let reconnectTimer = null;
let seenVersion = null; // backend version of the first 'hello' this page got
let loadedLanguage = null; // the language whose texts this page shows (set before the first render)
let languageLoading = false;
let timeoutToasts = {}; // { intentType: at } of pages' own "no response" toasts (see shell-model.js)

function wsUrl() {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
}

function connect() {
  clearTimeout(reconnectTimer);
  let sock;
  try {
    sock = new WebSocket(wsUrl());
  } catch (e) {
    scheduleReconnect();
    return;
  }
  ws = sock;
  sock.onopen = () => {
    if (ws !== sock) return;
    wsOpen = true; // backoff resets on the first message, not here (a socket that opens and dies stays backed off)
    store.lastMessageAt = Date.now();
    update();
  };
  sock.onmessage = (ev) => {
    if (ws !== sock) return;
    reconnectMs = RECONNECT_MIN_MS;
    let msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    onMessage(msg);
  };
  sock.onclose = () => {
    if (ws !== sock) return; // a socket we already dropped: ignore its late close
    dropSocket();
    update();
  };
  sock.onerror = () => {};
}

// Forgets the current socket (closed, or stale and possibly half-open) and reconnects with backoff.
function dropSocket() {
  const sock = ws;
  ws = null;
  wsOpen = false;
  everClosed = true;
  store.haConnected = false;
  if (sock) {
    try { sock.close(); } catch (e) { /* already closing */ }
  }
  scheduleReconnect();
}

function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connect, reconnectMs);
  reconnectMs = Math.min(reconnectMs * 2, RECONNECT_MAX_MS);
}

function onMessage(msg) {
  const now = Date.now();
  store.lastMessageAt = now;
  switch (msg && msg.type) {
    case 'hello': {
      const v = versionCheck(seenVersion, msg.version);
      seenVersion = v.seen;
      if (v.reload) location.reload(); // a deploy happened: load the new frontend
      return;
    }
    case 'view':
      store.view = msg.view || null;
      store.haConnected = msg.haConnected === true;
      if (store.view && languageCheck(loadedLanguage, store.view.language).reload) {
        location.reload(); // Settings switched the language: load the page in the new one
        return;
      }
      if (!loadedLanguage && store.view) startLanguage(store.view.language || 'en');
      break;
    case 'heartbeat':
      store.haConnected = msg.haConnected === true;
      break;
    case 'energy':
      store.energy = msg.energy || null;
      break;
    case 'climate':
      store.climate = msg.climate || null;
      break;
    case 'undo':
      store.undo = Array.isArray(msg.items) ? msg.items : [];
      store.undoOffset = clockOffset(msg.now, now);
      break;
    case 'error':
      store.lastError = { message: msg.message, intentType: msg.intentType || null, key: msg.key || null, at: now };
      if (msg.message !== 'no_response') console.warn(`intent rejected: ${msg.message}`);
      {
        const et = errorToast(timeoutToasts, msg, now); // the page may have toasted this failure already
        timeoutToasts = et.recent;
        if (et.toast) toast(t('common.noResponse'));
      }
      break;
    default:
      return;
  }
  if (store.haConnected) store.lastDataAt = now;
  update();
}

// Sends an intent; false when the socket is not open (the page should treat it as no response).
export function send(intent) {
  if (!ws || !wsOpen) {
    toast(t('common.noResponse'));
    return false;
  }
  ws.send(JSON.stringify({ type: 'intent', intent }));
  return true;
}

export function sendUndoCancel(key) {
  if (!ws || !wsOpen) return false;
  ws.send(JSON.stringify({ type: 'undo_cancel', key }));
  return true;
}

// ---------- store updates and rendering ----------

function computeOffline(now) {
  if (!wsOpen) return everClosed || now - store.lastMessageAt > STALE_MS; // boot: give the first connect a chance
  if (store.view && !store.haConnected) return true;
  return now - store.lastMessageAt > STALE_MS;
}

let renderQueued = false;
// Recomputes the offline state; renders when forced (store changed) or when offline flipped.
// The texts of the view's language load once, before the first render (update() waits for them).
function startLanguage(code) {
  if (languageLoading) return;
  languageLoading = true;
  loadLanguage(code).then((tr) => {
    if (!tr) {
      // Download failed (Wi-Fi blip, backend restarting): try again shortly, never render raw keys.
      languageLoading = false;
      setTimeout(() => { if (!loadedLanguage) startLanguage(store.view?.language || code); }, LANGUAGE_RETRY_MS);
      return;
    }
    loadedLanguage = code;
    document.documentElement.lang = code;
    applyTexts(document);
    bootUi();
    update();
  });
}

function update(force = true) {
  if (!loadedLanguage) return;
  const now = Date.now();
  if (wsOpen && now - store.lastMessageAt > STALE_MS) dropSocket(); // stale, maybe half-open: reconnect now
  const offline = computeOffline(now);
  const flipped = offline !== store.offline;
  if (flipped) {
    store.offline = offline;
    armIdle();
  }
  if ((!force && !flipped) || renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

function render() {
  document.body.classList.toggle('is-offline', store.offline);
  $('banner').hidden = !store.offline;
  const stamp = lastDataLine(store.lastDataAt ? new Date(store.lastDataAt) : null);
  for (const p of PAGES) {
    p.section.querySelector('.stamp').textContent = stamp;
    setInert(p.section, store.offline || PAGES[store.page] !== p);
  }
  renderWeather();
  renderUndo();
  if (homeAfterMs() !== armedMs) armIdle();
  const p = PAGES[store.page]; // off-screen pages render when goPage() shows them
  try {
    p.render(store, send);
  } catch (e) {
    console.error(`page ${p.id} failed to render`, e);
  }
  try {
    sheet.render(store); // closes itself offline, off Casa, or when its room is gone
  } catch (e) {
    console.error('sheet failed to render', e);
  }
}

function setInert(el, on) {
  if (on) el.setAttribute('inert', '');
  else el.removeAttribute('inert');
  el.setAttribute('aria-hidden', on ? 'true' : 'false');
}

// ---------- header ----------

function renderWeather() {
  const w = store.view && store.view.weather;
  const text = weatherLine(w, Boolean(store.view && store.view.ui && store.view.ui.showRain));
  const show = Boolean(w && (w.condition || text));
  $('wx').hidden = !show;
  if (!show) return;
  const cond = w.condition || '';
  const icon = $('wx-icon');
  if (icon.dataset.cond !== cond) {
    icon.dataset.cond = cond;
    icon.innerHTML = weatherIcon(w.condition, 30);
    // The condition in words for screen readers; an unknown HA condition reads as HA's own name.
    const key = `weather.cond.${cond}`;
    const said = t(key);
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', said === key ? cond : said);
  }
  $('wx-text').textContent = text;
}

let clockTimer = null;
function tickClock() {
  clearTimeout(clockTimer);
  const d = new Date();
  $('clock').textContent = fmtClock(d);
  $('date').textContent = fmtDate(d);
  clockTimer = setTimeout(tickClock, 60000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 20);
}

// ---------- pages, pager, swipe ----------

function buildPages() {
  PAGES.push(
    createCasaPage({ goPage: (id) => goPage(PAGES.findIndex((p) => p.id === id)), toast }),
    createEnergiaPage(),
    createClimaPage(),
  );
  const pages = $('pages');
  const pager = $('pager');
  document.documentElement.style.setProperty('--pages', String(PAGES.length));
  PAGES.forEach((p, i) => {
    const section = document.createElement('section');
    section.className = 'page';
    section.id = `page-${p.id}`;
    section.setAttribute('role', 'tabpanel');
    section.setAttribute('aria-labelledby', `tab-${p.id}`);
    if (p.stamp) section.dataset.stamp = '';
    section.innerHTML = '<div class="pin"></div><div class="stamp num"></div>';
    pages.appendChild(section);
    p.section = section;
    p.root = section.querySelector('.pin');

    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `tab-${p.id}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', section.id);
    tab.textContent = p.title;
    tab.addEventListener('click', () => goPage(i));
    pager.appendChild(tab);
    p.tab = tab;
  });
}

export function goPage(n) {
  const page = Math.max(0, Math.min(PAGES.length - 1, n));
  store.page = page;
  $('pages').style.transform = `translateX(${(-100 / PAGES.length) * page}%)`;
  PAGES.forEach((p, i) => p.tab.setAttribute('aria-selected', i === page ? 'true' : 'false'));
  armIdle();
  update();
}

let swipe = null; // { id, x, y, dx, active }
let suppressClickUntil = 0;

function onSwipeDown(e) {
  if (!e.isPrimary) return;
  suppressClickUntil = 0;
  swipe = null; // a new primary pointer always starts over (a lost pointerup must not wedge swipes)
  if (e.target.closest && e.target.closest('[data-owns-drag]')) return;
  swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, active: false };
}

function onSwipeMove(e) {
  if (!swipe || e.pointerId !== swipe.id) return;
  const dx = e.clientX - swipe.x;
  const dy = e.clientY - swipe.y;
  swipe.dx = dx;
  if (!swipe.active && Math.abs(dx) >= SWIPE_MIN_PX && Math.abs(dx) > SWIPE_RATIO * Math.abs(dy)) swipe.active = true;
}

function onSwipeUp(e) {
  if (!swipe || e.pointerId !== swipe.id) return;
  const s = swipe;
  swipe = null;
  if (!s.active) return;
  suppressClickUntil = Date.now() + CLICK_SUPPRESS_MS; // the swipe cancels the tap it started on
  goPage(store.page + (s.dx < 0 ? 1 : -1));
}

function onClickCapture(e) {
  if (Date.now() < suppressClickUntil) {
    suppressClickUntil = 0;
    e.stopPropagation();
    e.preventDefault();
  }
}

// ---------- idle: return to Casa, edge ring ----------

let idleTimer = null;
let armedMs = null;
let cursorActive = false;

function homeAfterMs() {
  const s = store.view && store.view.ui && store.view.ui.homeAfterSeconds;
  return (typeof s === 'number' && s > 0 ? s : DEFAULT_HOME_AFTER_S) * 1000;
}

function ringPath() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const i = 2; // half the 4 px stroke
  const r = 20; // inside the 22 px panel corner
  $('idle-ring').setAttribute('viewBox', `0 0 ${w} ${h}`);
  const d = `M${w / 2} ${i}H${w - i - r}A${r} ${r} 0 0 1 ${w - i} ${i + r}V${h - i - r}A${r} ${r} 0 0 1 ${w - i - r} ${h - i}` +
    `H${i + r}A${r} ${r} 0 0 1 ${i} ${h - i - r}V${i + r}A${r} ${r} 0 0 1 ${i + r} ${i}Z`;
  $('idle-track').setAttribute('d', d);
  $('idle-fill').setAttribute('d', d);
}

function armIdle() {
  clearTimeout(idleTimer);
  idleTimer = null;
  const ms = homeAfterMs();
  armedMs = ms;
  const fill = $('idle-fill');
  fill.style.transition = 'none';
  fill.style.strokeDashoffset = '1000';
  const run = store.page !== 0 && !store.offline && !cursorActive;
  $('idle-ring').classList.toggle('on', run);
  if (!run) return;
  fill.getBoundingClientRect(); // commit the reset before starting the transition
  fill.style.transition = `stroke-dashoffset ${ms}ms linear`;
  fill.style.strokeDashoffset = '0';
  idleTimer = setTimeout(() => goPage(0), ms);
}

function watchCursor() {
  const check = () => {
    const active = Boolean(document.querySelector('[data-cursor-active]'));
    if (active !== cursorActive) {
      cursorActive = active;
      armIdle();
    }
  };
  new MutationObserver(check).observe(document.body, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['data-cursor-active'],
  });
}

// ---------- undo bar ----------

let undoHideTimer = null;
let undoShown = null; // `${key}@${expiresAt}` of the item on screen
let undoTicker = null;

function undoTotalMs() {
  const s = store.view && store.view.ui && store.view.ui.undoSeconds;
  return (typeof s === 'number' && s > 0 ? s : DEFAULT_UNDO_S) * 1000;
}

// Countdown from the server's epoch expiresAt on the server's clock: the tablet clock plus the offset
// measured from the 'undo' message (Android keeps a skew of a few seconds). Clamped to the window.
function leftMs(item) {
  return undoLeftMs(item.expiresAt, store.undoOffset, Date.now(), undoTotalMs());
}

function renderUndo() {
  const item = !store.offline && store.undo.length ? store.undo[0] : null;
  const bar = $('undo');
  if (!item) {
    if (store.offline) hideUndo();
    else if (!bar.hidden && !undoHideTimer) undoHideTimer = setTimeout(hideUndo, UNDO_HIDE_DELAY_MS);
    return;
  }
  clearTimeout(undoHideTimer);
  undoHideTimer = null;
  bar.hidden = false;
  $('toast').classList.add('above-undo');
  const id = `${item.key}@${item.expiresAt}`;
  if (id !== undoShown) {
    undoShown = id;
    const left = leftMs(item);
    const fill = $('undo-fill');
    fill.style.transition = 'none';
    fill.style.transform = `scaleX(${Math.min(1, left / undoTotalMs())})`;
    fill.getBoundingClientRect();
    fill.style.transition = `transform ${left}ms linear`;
    fill.style.transform = 'scaleX(0)';
  }
  const text = undoText(item.meta, leftMs(item) / 1000);
  const el = $('undo-text');
  if (el.textContent !== text) el.textContent = text;
  if (!undoTicker) undoTicker = setInterval(renderUndo, 250);
}

function hideUndo() {
  clearTimeout(undoHideTimer);
  undoHideTimer = null;
  clearInterval(undoTicker);
  undoTicker = null;
  undoShown = null;
  $('undo').hidden = true;
  $('toast').classList.remove('above-undo');
}

// ---------- toast ----------

let toastTimer = null;

// One toast at a time: a new one replaces the current one. timedOutIntents: a page toasting its own
// "no response" timeout names the intent types, so the server's later no_response is not toasted again.
export function toast(text, timedOutIntents) {
  if (timedOutIntents) timeoutToasts = noteTimeouts(timeoutToasts, timedOutIntents, Date.now());
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, TOAST_MS);
}

// ---------- boot ----------

// The parts that show text: built once the language is loaded (see startLanguage).
function bootUi() {
  buildPages();
  ringPath();
  window.addEventListener('resize', ringPath);
  tickClock();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tickClock(); });
  goPage(0);
}

function boot() {
  document.addEventListener('pointerdown', () => armIdle(), true);
  document.addEventListener('pointerdown', onSwipeDown, true);
  document.addEventListener('pointermove', onSwipeMove, true);
  document.addEventListener('pointerup', onSwipeUp, true);
  document.addEventListener('pointercancel', () => { swipe = null; }, true);
  document.addEventListener('click', onClickCapture, true);
  $('undo-cancel').addEventListener('click', () => {
    const item = store.undo[0];
    if (item) sendUndoCancel(item.key);
  });
  watchCursor();
  store.lastMessageAt = Date.now();
  connect();
  setInterval(() => update(false), 1000); // staleness check
  // No view yet after a while (backend unreachable over WS): show the offline state in English rather
  // than a blank page; the first view in another language then reloads the page once.
  setTimeout(() => { if (!loadedLanguage) startLanguage('en'); }, LANGUAGE_WAIT_MS);
}

boot();
