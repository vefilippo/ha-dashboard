// Casa page: little-house scene + presence line, big button, "Ospiti in casa" switch, 2 x 4 room cards
// with shutter chip and "regola", bulk actions, energy strip. State logic lives in casa-model.js;
// this file only builds the DOM once and patches it in place on every render (taps must survive the
// view updates that arrive every few seconds, so cards are never rebuilt while their rooms stay).
//
// The scene/mascot and the presence headline sit outside .pin, so they stay readable offline
// (playing dead + the offline line); everything inside .pin is greyed and untouchable offline.
// Must run on the Android 11 system WebView (Chromium ~90).

import { casaStrip } from './format.js';
import { bulb, shutter, sliders, drop, bolt, chevronRight, arrowUp, arrowDown } from './icons.js';
import {
  addPending, reconcile, dropForIntent, nextDeadline, cardModel, guestsModel, guestsIntent, presenceModel,
  bulkOffLabel, roomKey, coverKey, GUESTS_KEY, presenceIntent, sceneArt, residentsModel, roomTapEntry,
  casaEmptyModel,
} from './casa-model.js';
import { emptyHtml, showEmpty } from './empty-state.js';
import { t } from './i18n.js';
const SHUTTER_ICON = { open: 'open', half: 'half', closed: 'closed', moving: 'moving' };

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
// innerHTML only when the markup really changes (keeps SVG animations and pressed states alive).
function setHtml(el, key, html) {
  if (el.dataset.k !== key) {
    el.dataset.k = key;
    el.innerHTML = html;
  }
}

// Built on use: the texts come from the language loaded before the first render.
const cardHtml = () => '<button class="card-main" type="button"><span class="card-bulb"></span>' +
  '<span class="txt"><span class="nm"></span><span class="st"><span class="scn-tag" hidden></span><span class="st-t"></span></span></span></button>' +
  '<div class="acts">' +
  '<button class="hit" type="button" data-act="cover" hidden><span class="chipv"><span class="chip-ic"></span><span class="chip-w"></span></span></button>' +
  `<button class="hit" type="button" data-act="regola" aria-label="${esc(t('casa.adjustLights'))}" hidden><span class="adjv">${sliders(22)}</span></button>` +
  '</div><div class="bar" hidden><i></i></div>' +
  `<div class="badge num" hidden><span class="b-t"></span><span class="hum">${drop(14)}<span class="b-h"></span></span></div>`;

export function createCasaPage({ goPage, toast }) {
  let els = null;
  let names = ''; // room names the grid was built for
  let cards = [];
  let pending = {};
  let seenErrorAt = 0;
  let timer = null;
  let last = null; // { store, send } of the latest render
  let shownButton = null; // the big button's { label, kind } as on screen

  const page = { id: 'casa', title: t('page.casa'), stamp: false, root: null, section: null, render };

  function build() {
    const section = page.section;
    section.classList.add('casa');
    const hero = document.createElement('div');
    hero.className = 'casa-hero';
    hero.innerHTML =
      '<div class="casa-art">' +
      '<img class="art-casa" src="img/scene-casetta-on-dark.svg" alt="" aria-hidden="true">' +
      '<img class="art-ospiti" src="img/scene-casetta-ospiti-on-dark.svg" alt="" aria-hidden="true" hidden>' +
      '<img class="art-dead" src="img/mascot-playing-dead-on-dark.svg" alt="" aria-hidden="true" hidden>' +
      '</div><h1 class="disp casa-line"></h1><p class="casa-sub num"></p><div class="casa-res" hidden></div>';
    section.insertBefore(hero, page.root);

    page.root.innerHTML =
      `<button class="estrip" type="button" hidden>${bolt(22)}<span class="estrip-text num"></span>` +
      `<span class="estrip-go">${esc(t('page.energia'))}${chevronRight(20)}</span></button>` +
      '<div class="casa-ctrl"><button class="big" type="button" hidden></button>' +
      `<div class="guests"><button class="g-on" type="button" aria-pressed="false">${esc(t('guests.button'))}</button>` +
      `<div class="g-box" role="group" aria-label="${esc(t('guests.title'))}" hidden><div class="g-txt"><b>${esc(t('guests.title'))}</b>` +
      `<small>${esc(t('guests.paused'))}</small></div><button class="g-end" type="button">${esc(t('guests.end'))}</button></div></div></div>` +
      `<div class="casa-right">${emptyHtml({ art: false })}<div class="grid"></div><div class="bulk">` +
      '<button type="button" data-bulk="off"></button>' +
      `<button type="button" data-bulk="open">${arrowUp(22)}<span>${esc(t('casa.openAll'))}</span></button>` +
      `<button type="button" data-bulk="close">${arrowDown(22)}<span>${esc(t('casa.closeAll'))}</span></button>` +
      '</div></div>';

    const q = (sel, root = section) => root.querySelector(sel);
    els = {
      empty: q('.empty-state'), bulk: q('.bulk'),
      artCasa: q('.art-casa'), artOspiti: q('.art-ospiti'), artDead: q('.art-dead'), line: q('.casa-line'), sub: q('.casa-sub'),
      res: q('.casa-res'), strip: q('.estrip'), stripText: q('.estrip-text'), big: q('.big'),
      guests: q('.guests'), gOn: q('.g-on'), gBox: q('.g-box'),
      grid: q('.grid'), bulkOff: q('[data-bulk="off"]'),
    };

    els.strip.addEventListener('click', () => goPage('energia'));
    els.big.addEventListener('click', () => act(() => last.send(presenceIntent(shownButton))));
    q('.g-on').addEventListener('click', onGuests);
    q('.g-end').addEventListener('click', onGuests);
    q('.bulk').addEventListener('click', (e) => {
      const b = e.target.closest('[data-bulk]');
      if (!b) return;
      const kind = b.dataset.bulk;
      act(() => last.send(kind === 'off' ? { type: 'all_lights_off' } : { type: 'all_covers', action: kind }));
    });
    els.grid.addEventListener('click', onGridClick);
  }

  // Undo-held intents (presence, bulk) are not optimistic: the undo bar is their feedback.
  function act(fn) {
    if (!last || last.store.offline || !last.store.view) return;
    fn();
  }

  function roomByName(name) {
    const rooms = last && last.store.view ? last.store.view.rooms || [] : [];
    return rooms.find((r) => r.name === name) || null;
  }

  // Optimistic send: record the entry, send, drop it at once if the socket was closed (the shell toasts).
  function sendPending(key, entry, intent) {
    pending = addPending(pending, key, entry);
    if (!last.send(intent)) {
      const next = { ...pending };
      delete next[key];
      pending = next;
    }
    redraw();
  }

  function onGridClick(e) {
    const card = e.target.closest('.card');
    if (!card || !last || last.store.offline) return;
    const room = roomByName(card.dataset.name);
    if (!room) return;
    const actBtn = e.target.closest('[data-act]');
    if (actBtn) {
      e.stopPropagation();
      if (actBtn.dataset.act === 'regola') {
        if (typeof window.tanaOpenRegola === 'function') window.tanaOpenRegola(room.name);
      } else {
        onCover(room);
      }
      return;
    }
    if (e.target.closest('.acts')) return; // the action zone never toggles the room
    const m = cardModel(room, pending);
    if (m.pending) return; // one command at a time per room
    sendPending(roomKey(room.name), roomTapEntry(room, m.on, Date.now()),
      { type: 'toggle_room', room: room.name });
  }

  function onCover(room) {
    const m = cardModel(room, pending);
    const chip = m.cover;
    const cover = room.covers[0];
    if (!chip || !chip.action || !cover) return;
    const key = coverKey(cover.entityId);
    const now = Date.now();
    const base = { intent: 'cover', entityId: cover.entityId, baseState: cover.state, basePos: cover.position, since: now };
    let entry;
    if (chip.action !== 'stop') {
      entry = { ...base, action: chip.action };
    } else {
      // Stopping a move HA never reported (open/closed-only cover): keep showing it until HA changes.
      const move = pending[key];
      const haMoving = cover.state === 'opening' || cover.state === 'closing';
      entry = move && !haMoving ? { ...base, action: 'stop', dir: move.action } : { intent: 'cover', entityId: cover.entityId, action: 'stop', since: now };
    }
    sendPending(key, entry, { type: 'cover', entityId: cover.entityId, action: chip.action });
  }

  function onGuests() {
    if (!last || last.store.offline || !last.store.view) return;
    const g = guestsModel(last.store.view, pending);
    if (g.pending || g.hidden) return;
    const intent = guestsIntent(g);
    sendPending(GUESTS_KEY, { intent: 'presence_automations', expected: intent.on, since: Date.now() }, intent);
  }

  // Re-render on our own when a pending entry reaches its deadline (no store change may come).
  function schedule() {
    clearTimeout(timer);
    timer = null;
    const d = nextDeadline(pending);
    if (d !== null) timer = setTimeout(redraw, Math.max(0, d - Date.now()) + 20);
  }

  function redraw() {
    if (last) render(last.store, last.send);
  }

  function render(store, send) {
    last = { store, send };
    if (!els) build();
    const err = store.lastError;
    if (err && err.at > seenErrorAt) {
      seenErrorAt = err.at;
      pending = dropForIntent(pending, err.intentType, err.message); // the shell already toasted it
    }
    const r = reconcile(pending, store.view, Date.now());
    pending = r.pending;
    if (r.timedOut) toast(t('common.noResponse'), r.timedOutIntents);
    schedule();
    draw(store);
  }

  function draw(store) {
    const view = store.view;
    // No rooms (an empty install): the "not set up" block replaces the grid and the bulk buttons.
    const empty = casaEmptyModel(view, location.origin);
    showEmpty(els.empty, empty);
    els.grid.hidden = Boolean(empty);
    els.bulk.hidden = Boolean(empty);
    const offline = store.offline;

    const p = presenceModel(view, offline, store.lastDataAt);
    const g = guestsModel(view, pending);
    const art = sceneArt(p, g);
    els.artCasa.hidden = art !== 'casa';
    els.artOspiti.hidden = art !== 'ospiti';
    els.artDead.hidden = art !== 'dead';
    setText(els.line, p.line);
    setText(els.sub, p.sub);
    drawResidents(residentsModel(view, offline));

    const strip = !offline && view ? casaStrip(view) : null;
    els.strip.hidden = !strip;
    if (strip) {
      els.strip.classList.toggle('over', strip.tier === 'over');
      setText(els.stripText, strip.message);
    }

    els.big.hidden = !p.button;
    shownButton = p.button;
    if (p.button) setText(els.big, p.button.label);

    els.guests.hidden = g.hidden || offline || !view;
    els.gOn.hidden = g.on;
    els.gOn.setAttribute('aria-pressed', g.on ? 'true' : 'false');
    els.gBox.hidden = !g.on;
    els.guests.classList.toggle('pend', g.pending);

    const label = bulkOffLabel(view);
    setHtml(els.bulkOff, label, `${bulb(false, 24)}<span class="num">${esc(label)}</span>`);

    drawGrid(view ? view.rooms || [] : []);
  }

  // Resident chips; names come from HA, so they only ever go through textContent.
  let resSig = null;
  function drawResidents(list) {
    const sig = list ? JSON.stringify(list) : '';
    if (sig === resSig) return;
    resSig = sig;
    els.res.hidden = !list;
    els.res.textContent = '';
    for (const r of list || []) {
      const chip = document.createElement('span');
      chip.className = r.home ? 'res home' : 'res';
      chip.setAttribute('role', 'img');
      chip.setAttribute('aria-label', r.label); // read as "Marco, a casa", also when the word is hidden
      const name = document.createElement('span');
      name.className = 'res-n';
      name.textContent = r.name;
      const state = document.createElement('em');
      state.textContent = r.text;
      chip.append(document.createElement('i'), name, state);
      els.res.appendChild(chip);
    }
  }

  function drawGrid(rooms) {
    const sig = rooms.map((r) => r.name).join('\n');
    if (sig !== names) {
      names = sig;
      els.grid.textContent = '';
      cards = rooms.map((r) => {
        const el = document.createElement('div');
        el.className = 'card';
        el.dataset.name = r.name;
        el.innerHTML = cardHtml();
        els.grid.appendChild(el);
        const q = (s) => el.querySelector(s);
        return {
          el, main: q('.card-main'), bulb: q('.card-bulb'), nm: q('.nm'), st: q('.st-t'), tag: q('.scn-tag'),
          cover: q('[data-act="cover"]'), chip: q('.chipv'), chipIc: q('.chip-ic'), chipW: q('.chip-w'),
          regola: q('[data-act="regola"]'), bar: q('.bar'), barFill: q('.bar i'),
          badge: q('.badge'), bt: q('.b-t'), bh: q('.b-h'), hum: q('.hum'),
        };
      });
    }
    rooms.forEach((room, i) => drawCard(cards[i], cardModel(room, pending)));
  }

  function drawCard(c, m) {
    c.el.classList.toggle('on', m.on);
    c.el.classList.toggle('pend', m.pending);
    c.main.setAttribute('aria-pressed', m.on ? 'true' : 'false');
    setHtml(c.bulb, `${m.on}|${m.color}`, bulb(m.on, 30, m.on ? (m.color || null) : undefined));
    setText(c.nm, m.name);
    setText(c.st, m.state);
    c.tag.hidden = !m.tag;
    c.st.parentElement.classList.toggle('tagged', Boolean(m.tag));
    setText(c.tag, m.tag || '');

    c.cover.hidden = !m.cover;
    if (m.cover) {
      const ch = m.cover;
      c.chip.className = `chipv ${ch.tone}${ch.pending ? ' pend' : ''}`;
      setHtml(c.chipIc, `${ch.icon}|${ch.dir}`, shutter(SHUTTER_ICON[ch.icon], 20, ch.dir === 'up' ? 'up' : 'down'));
      setText(c.chipW, ch.word);
      c.cover.setAttribute('aria-label', t('casa.coverLabel', { name: m.name, state: ch.word }));
      c.cover.disabled = !ch.action;
    }
    c.regola.hidden = !m.regola;

    c.bar.hidden = m.bar === null;
    if (m.bar !== null) c.barFill.style.width = `${Math.max(0, Math.min(100, m.bar))}%`;

    c.badge.hidden = !m.badge;
    if (m.badge) {
      setText(c.bt, m.badge.temp);
      c.hum.hidden = m.badge.hum === null;
      setText(c.bh, m.badge.hum || '');
    }
  }

  return page;
}
