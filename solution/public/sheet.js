// "Regola" sheet: per-room light controls, modal over Casa. One "Tutte" row (with at least two
// dimmable lights) and one row per light: brightness slider (or "solo acceso/spento"), colour swatch
// opening the preset row, on/off button. State logic lives in sheet-model.js; this file builds the
// DOM when the sheet opens and patches it in place on every render (drags survive view updates).
//
// The layer carries data-owns-drag (no page swipe) and data-cursor-active (idle timer paused) while
// open. It closes on "Chiudi", a tap outside, the auto-close timer (10 s idle, 20 s with a preset
// row open, any touch inside resets), going offline, a page change, or its room leaving the view.
// Must run on the Android 11 system WebView (Chromium ~90).

import { bulb } from './icons.js';
import { t } from './i18n.js';
import {
  ALL_KEY, briKey, togKey, colKey, pctFromX, newThrottle, throttleInput, throttleWake, throttleRelease, throttleForget, endsDrag,
  sheetModel, sceneChips, sceneKey, reconcileSheet, dropOnError, nextSheetDeadline, allOnPct, autoClose, addSheetPending, colourBase, labelOnFill, labelInsetOnFill,
} from './sheet-model.js';

const BUMP_EVERY_MS = 300; // re-arm the auto-close at most this often while dragging

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
function setAttr(el, name, value) {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function rowHtml(row) {
  const name = esc(row.name);
  const ctl = row.dimmable
    ? `<div class="trk" data-trk role="slider" aria-label="${name}" aria-valuemin="0" aria-valuemax="100"><i></i><span class="trk-v num"></span></div>`
    : `<span class="srow-nd">${esc(t('sheet.onOffOnly'))}</span>`;
  const sw = row.colorMode ? `<button class="swatch" type="button" data-col aria-label="${esc(t('sheet.colourOf', { name: row.name }))}"></button>` : '';
  return `<div class="srow" data-key="${esc(row.key)}"><span class="srow-name">${name}</span>${ctl}${sw}` +
    '<button class="lb" type="button" data-lb></button></div>' +
    (row.colorMode ? `<div class="psets" data-psets="${esc(row.key)}" hidden></div>` : '');
}

export function createSheet({ send, toast }) {
  let layer = null;
  let roomName = null; // open room, null when closed
  let els = null; // { title, body, bar, sig, rows: Map key -> { row, trk, fill, label, sw, lb, psets, psig } }
  let last = null; // latest store
  let model = null;
  let pending = {};
  let seenErrorAt = 0;
  let pendingTimer = null;
  let openCol = null; // key of the row whose preset row is open
  let drag = null; // { key, el, pointerId, value }
  const throttles = new Map(); // key -> throttle state
  const wakeTimers = new Map();
  let lastRoomBri = null;
  let closeTimer = null;
  let lastBump = 0;

  function build() {
    layer = document.createElement('div');
    layer.className = 'sheet-layer';
    layer.hidden = true;
    layer.setAttribute('data-owns-drag', '');
    layer.innerHTML = '<div class="sheet-scrim"></div>' +
      '<div class="sheet" role="dialog" aria-modal="true"><div class="sheet-bar" aria-hidden="true"><i></i></div>' +
      '<div class="sheet-body"><div class="sheet-head"><h2 class="disp sheet-title"></h2>' +
      `<button class="sheet-close" type="button">${esc(t('sheet.close'))}</button></div>` +
      `<div class="scn" hidden><span class="scn-l">${esc(t('sheet.scenes'))}</span><div class="scn-row"></div></div>` +
      '<div class="sheet-rows"></div></div></div>';
    document.body.appendChild(layer);
    const q = (s) => layer.querySelector(s);
    els = { scn: q('.scn'), scnRow: q('.scn-row'), scnSig: '', dialog: q('.sheet'), title: q('.sheet-title'), rowsEl: q('.sheet-rows'), body: q('.sheet-body'), bar: q('.sheet-bar i'), sig: '', rows: new Map() };
    els.rowsEl.style.display = 'contents';

    q('.sheet-scrim').addEventListener('click', close);
    q('.sheet-close').addEventListener('click', close);
    els.dialog.addEventListener('pointerdown', () => bump(), true);
    els.body.addEventListener('scroll', () => { bump(); updateFade(); }, { passive: true });
    els.dialog.addEventListener('click', onClick);
    els.dialog.addEventListener('pointerdown', onTrackDown);
    els.dialog.addEventListener('pointermove', onTrackMove);
    els.dialog.addEventListener('pointerup', onTrackUp);
    els.dialog.addEventListener('pointercancel', onTrackCancel);
    els.dialog.addEventListener('lostpointercapture', onTrackCancel);
    window.addEventListener('resize', () => { if (roomName !== null) redraw(); }); // label side uses measured widths
  }

  // ---------- open / close / auto-close ----------

  function open(name) {
    if (!last || last.offline || !last.view || last.page !== 0) return;
    if (!roomOf(name)) return;
    if (!layer) build();
    if (roomName !== null) close();
    roomName = name;
    openCol = null;
    pending = {};
    seenErrorAt = last.lastError ? last.lastError.at : 0; // errors from before opening are not ours
    lastRoomBri = null;
    els.sig = '';
    setAttr(els.dialog, 'aria-label', name);
    setText(els.title, name);
    layer.hidden = false;
    layer.setAttribute('data-cursor-active', '');
    els.body.scrollTop = 0;
    render(last);
    bump(true);
  }

  function close() {
    if (roomName === null) return;
    roomName = null;
    openCol = null;
    drag = null;
    pending = {};
    clearTimeout(closeTimer);
    clearTimeout(pendingTimer);
    for (const t of wakeTimers.values()) clearTimeout(t);
    wakeTimers.clear();
    throttles.clear();
    layer.hidden = true;
    layer.removeAttribute('data-cursor-active');
    els.rowsEl.textContent = '';
    els.rows.clear();
    els.sig = '';
    els.scnSig = '';
    els.scnRow.textContent = '';
  }

  // Re-arms the auto-close (bar shrinks linearly over the remaining time).
  function bump(force = false) {
    if (roomName === null) return;
    const now = Date.now();
    if (!force && drag && now - lastBump < BUMP_EVERY_MS) return;
    lastBump = now;
    const s = autoClose(now, openCol !== null);
    clearTimeout(closeTimer);
    closeTimer = setTimeout(onAutoClose, s.total);
    const bar = els.bar;
    bar.style.transition = 'none';
    bar.style.transform = 'scaleX(1)';
    bar.getBoundingClientRect(); // commit the reset before starting the transition
    bar.style.transition = `transform ${s.total}ms linear`;
    bar.style.transform = 'scaleX(0)';
  }

  function onAutoClose() {
    if (drag) bump(true); // a finger still on a slider is not idle
    else close();
  }

  // ---------- helpers ----------

  function roomOf(name) {
    const rooms = last && last.view && Array.isArray(last.view.rooms) ? last.view.rooms : [];
    return rooms.find((r) => r.name === name) || null;
  }

  function rowOf(key) {
    if (!model) return null;
    if (key === ALL_KEY) return model.all;
    return model.lights.find((r) => r.key === key) || null;
  }

  function canAct() {
    return roomName !== null && last && !last.offline && last.view;
  }

  // Optimistic send: record the entry, send, drop it at once when the socket is closed (the shell
  // toasts). No redraw here: every caller redraws once afterwards.
  function sendPending(key, entry, intent) {
    pending = addSheetPending(pending, key, entry);
    const ok = send(intent);
    if (!ok) {
      const next = { ...pending };
      delete next[key];
      pending = next;
    }
    return ok;
  }

  // The throttle key of a pending brightness key ('bri:<id>' -> id, ALL_KEY -> ALL_KEY).
  const throttleKeyOf = (k) => (k === ALL_KEY ? ALL_KEY : k.startsWith('bri:') ? k.slice(4) : null);
  function forget(key) {
    const t = throttles.get(key);
    if (t) throttles.set(key, throttleForget(t));
  }

  function sendBrightness(key, pct) {
    const now = Date.now();
    if (key === ALL_KEY) {
      sendPending(ALL_KEY, { intent: 'room_brightness', target: roomName, value: pct, since: now }, { type: 'room_brightness', room: roomName, pct });
    } else {
      sendPending(briKey(key), { intent: 'light_brightness', target: key, value: pct, since: now }, { type: 'light_brightness', entityId: key, pct });
    }
  }

  // ---------- slider ----------

  function setDragValue(e) {
    const rc = drag.el.getBoundingClientRect();
    drag.value = pctFromX(e.clientX, rc.left, rc.width);
    const now = Date.now();
    const r = throttleInput(throttles.get(drag.key) || newThrottle(), drag.value, now);
    throttles.set(drag.key, r.t);
    if (r.send !== null) sendBrightness(drag.key, r.send);
    if (r.wakeAt !== null) armWake(drag.key, r.wakeAt - now);
    redraw();
  }

  function armWake(key, ms) {
    if (wakeTimers.has(key)) return;
    wakeTimers.set(key, setTimeout(() => {
      wakeTimers.delete(key);
      if (roomName === null) return;
      const now = Date.now();
      const r = throttleWake(throttles.get(key) || newThrottle(), now);
      throttles.set(key, r.t);
      if (r.send !== null) {
        sendBrightness(key, r.send);
        redraw();
      }
      if (r.wakeAt !== null) armWake(key, r.wakeAt - now);
    }, Math.max(0, ms)));
  }

  function onTrackDown(e) {
    const trk = e.target.closest('[data-trk]');
    if (!trk || !e.isPrimary || !canAct()) return;
    if (drag) dropDrag(); // a lost pointerup must not wedge the sliders: the old drag ends silently
    const key = trk.closest('[data-key]').dataset.key;
    forget(key); // a new drag may end on the value sent last time: send it again
    drag = { key, el: trk, pointerId: e.pointerId, value: null };
    try { trk.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
    e.preventDefault();
    bump(true);
    setDragValue(e);
  }

  function dropDrag() {
    const d = drag;
    drag = null;
    clearTimeout(wakeTimers.get(d.key));
    wakeTimers.delete(d.key);
    forget(d.key);
  }

  function onTrackMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    bump();
    setDragValue(e);
  }

  function onTrackUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    clearTimeout(wakeTimers.get(d.key));
    wakeTimers.delete(d.key);
    if (canAct() && d.value !== null) {
      const r = throttleRelease(throttles.get(d.key) || newThrottle(), d.value, Date.now());
      throttles.set(d.key, r.t);
      if (r.send !== null) sendBrightness(d.key, r.send);
      else if (pendingFor(d.key)) pending = restamp(pending, d.key); // the confirmation window starts now
    }
    bump(true);
    redraw();
  }

  // pointercancel / lostpointercapture: only the current drag's own track and pointer end it.
  function onTrackCancel(e) {
    if (endsDrag(drag, e)) onTrackUp(e);
  }

  const pendingFor = (key) => pending[briKey(key)];
  function restamp(p, key) {
    const k = briKey(key);
    return { ...p, [k]: { ...p[k], since: Date.now() } };
  }

  // ---------- taps ----------

  function onClick(e) {
    if (!canAct()) return;
    const rowEl = e.target.closest('[data-key]');
    const sbtn = e.target.closest('[data-scene]');
    if (sbtn) {
      onScene(sbtn.dataset.scene);
      return;
    }
    const pbtn = e.target.closest('[data-preset]');
    if (pbtn) {
      onPreset(pbtn.closest('[data-psets]').dataset.psets, pbtn.dataset.preset);
      return;
    }
    if (!rowEl) return;
    const key = rowEl.dataset.key;
    const row = rowOf(key);
    if (!row || !row.available) return;
    if (e.target.closest('[data-col]')) {
      openCol = openCol === key ? null : key;
      bump(true);
      redraw();
    } else if (e.target.closest('[data-lb]')) {
      onToggle(key, row);
    }
  }

  // A scene chip: pending until the room reports that scene lit (or SCENE_PENDING_MS).
  function onScene(entity) {
    if (!model.scenes.some((c) => c.entity === entity)) return;
    sendPending(sceneKey(roomName), { intent: 'run_scene', target: entity, since: Date.now() },
      { type: 'run_scene', room: roomName, entity });
    schedule();
    redraw();
  }

  function onToggle(key, row) {
    const now = Date.now();
    if (key === ALL_KEY) {
      if (pending[ALL_KEY]) return;
      const pct = row.on ? 0 : allOnPct(lastRoomBri);
      forget(ALL_KEY);
      sendPending(ALL_KEY, { intent: 'room_brightness', target: roomName, value: pct, since: now }, { type: 'room_brightness', room: roomName, pct });
      redraw();
      return;
    }
    if (pending[togKey(key)]) return; // one on/off at a time per light
    sendPending(togKey(key), { intent: 'light_toggle', target: key, expected: !row.on, since: now }, { type: 'light_toggle', entityId: key });
    redraw();
  }

  function onPreset(key, presetId) {
    const row = rowOf(key);
    if (!row) return;
    const p = row.presets.find((x) => x.id === presetId);
    if (!p) return;
    const now = Date.now();
    const room = roomOf(roomName);
    const lights = room && Array.isArray(room.lights) ? room.lights : [];
    bump(true);
    if (key === ALL_KEY) {
      sendPending(colKey(ALL_KEY), { intent: 'light_color', target: roomName, preset: p.id, white: p.white, base: colourBase(lights), since: now },
        { type: 'light_color', room: roomName, preset: p.id });
    } else {
      sendPending(colKey(key), { intent: 'light_color', target: key, preset: p.id, white: p.white, base: colourBase(lights.filter((l) => l.entityId === key)), since: now },
        { type: 'light_color', entityId: key, preset: p.id });
    }
    redraw();
  }

  // ---------- render ----------

  function schedule() {
    clearTimeout(pendingTimer);
    pendingTimer = null;
    const d = nextSheetDeadline(pending, drag ? [briKey(drag.key)] : []);
    if (d !== null) pendingTimer = setTimeout(redraw, Math.max(0, d - Date.now()) + 20);
  }

  function redraw() {
    if (last) render(last);
  }

  function render(store) {
    last = store;
    if (roomName === null) return;
    const room = roomOf(roomName);
    if (store.offline || !store.view || store.page !== 0 || !room) {
      close();
      return;
    }
    const err = store.lastError;
    if (err && err.at > seenErrorAt) {
      seenErrorAt = err.at;
      const kept = dropOnError(pending, err); // the shell already toasted it
      for (const k of Object.keys(pending)) {
        const tk = throttleKeyOf(k);
        if (!kept[k] && tk !== null && !(drag && drag.key === tk)) forget(tk); // not mid-drag: no duplicates
      }
      pending = kept;
    }
    const held = drag ? [briKey(drag.key)] : [];
    const r = reconcileSheet(pending, room, Date.now(), held);
    for (const k of Object.keys(pending)) {
      // confirmed or dropped: the throttle may send that value again
      const tk = throttleKeyOf(k);
      if (!r.pending[k] && tk !== null && !(drag && drag.key === tk)) forget(tk); // not mid-drag: no duplicates
    }
    pending = r.pending;
    if (r.timedOut) toast(t('common.noResponse'), r.timedOutIntents);
    schedule();
    if (typeof room.brightness === 'number' && room.brightness > 0) lastRoomBri = room.brightness;
    model = sheetModel(room, store.view.presets, pending);
    model.scenes = sceneChips(room, pending);
    draw();
  }

  // Scene chips (picks P2=A, D3=B): rebuilt when the list changes, state patched in place.
  function drawScenes(chips) {
    els.scn.hidden = chips.length === 0;
    const sig = chips.map((c) => `${c.entity}|${c.name}|${c.default}`).join('\n');
    if (sig !== els.scnSig) {
      els.scnSig = sig;
      els.scnRow.innerHTML = chips.map((c) => `<button class="scn-c" type="button" data-scene="${esc(c.entity)}">` +
        `<span class="sp" aria-hidden="true"></span><span class="scn-n">${esc(c.name)}</span>` +
        `${c.default ? '<span class="scn-dot" aria-hidden="true"></span>' : ''}</button>`).join('');
    }
    chips.forEach((c, i) => {
      const b = els.scnRow.children[i];
      setAttr(b, 'aria-pressed', String(c.lit));
      b.classList.toggle('pend', c.pending);
      setAttr(b, 'aria-label', c.default ? t('sheet.sceneDefault', { name: c.name }) : c.name);
    });
  }

  function draw() {
    drawScenes(model.scenes || []);
    const rows = (model.all ? [model.all] : []).concat(model.lights);
    if (openCol !== null && !rows.some((r) => r.key === openCol && r.colorMode)) openCol = null;
    const sig = rows.map((r) => `${r.key}|${r.name}|${r.dimmable}|${r.colorMode}`).join('\n');
    if (sig !== els.sig) {
      els.sig = sig;
      if (drag) dropDrag(); // the row under the finger is gone
      els.rowsEl.innerHTML = rows.map(rowHtml).join('');
      els.rows.clear();
      for (const row of rows) {
        const el = els.rowsEl.querySelector(`[data-key="${CSS.escape(row.key)}"]`);
        const q = (s) => el.querySelector(s);
        els.rows.set(row.key, {
          el, trk: q('[data-trk]'), fill: q('[data-trk] i'), label: q('.trk-v'), sw: q('[data-col]'), lb: q('[data-lb]'),
          psets: row.colorMode ? els.rowsEl.querySelector(`[data-psets="${CSS.escape(row.key)}"]`) : null, psig: '',
        });
      }
    }
    const dragAll = drag && drag.key === ALL_KEY && drag.value !== null ? drag.value : null;
    for (const row of rows) {
      let value = row.value;
      let on = row.on;
      if (drag && drag.key === row.key && drag.value !== null) value = drag.value;
      else if (dragAll !== null && row.key !== ALL_KEY && row.dimmable) value = dragAll;
      if (value !== row.value) on = value > 0;
      drawRow(els.rows.get(row.key), row, value, on);
    }
    updateFade();
  }

  // Bottom fade while more rows sit below the fold (the scrollbar is hidden on the panel).
  function updateFade() {
    const b = els.body;
    els.dialog.classList.toggle('more', b.scrollTop + b.clientHeight < b.scrollHeight - 2);
  }

  function drawRow(c, row, value, on) {
    c.el.classList.toggle('na', !row.available);
    if (c.trk) {
      const v = on && typeof value === 'number' ? value : 0;
      c.fill.style.width = `${v}%`;
      c.fill.style.background = row.key !== ALL_KEY && row.swatch ? row.swatch : '';
      setText(c.label, on && typeof value === 'number' ? `${value}%` : on ? '' : '0%');
      const trkW = c.trk.clientWidth;
      const hi = labelOnFill(v, trkW, c.label.offsetWidth);
      c.trk.classList.toggle('hi', hi);
      c.label.style.right = hi ? `${labelInsetOnFill(v, trkW)}px` : '';
      c.trk.classList.toggle('pend', row.pending);
      setAttr(c.trk, 'aria-valuenow', String(v));
    }
    if (c.sw) {
      c.sw.classList.toggle('neutral', !row.swatch);
      c.sw.style.background = row.swatch || '';
      c.sw.classList.toggle('open', openCol === row.key);
      setAttr(c.sw, 'aria-expanded', openCol === row.key ? 'true' : 'false');
    }
    c.lb.classList.toggle('on', on);
    c.lb.classList.toggle('pend', row.pending);
    setAttr(c.lb, 'aria-label', t(on ? 'sheet.turnOff' : 'sheet.turnOn', { name: row.name }));
    setAttr(c.lb, 'aria-pressed', on ? 'true' : 'false');
    const bkey = on ? '1' : '0';
    if (c.lb.dataset.k !== bkey) {
      c.lb.dataset.k = bkey;
      c.lb.innerHTML = bulb(on, 28);
    }
    if (c.psets) {
      const show = openCol === row.key;
      c.psets.hidden = !show;
      if (show) {
        const psig = row.presets.map((p) => `${p.id}|${p.name}|${p.color}`).join(',');
        if (psig !== c.psig) {
          c.psig = psig;
          c.psets.innerHTML = row.presets.map((p) =>
            `<div class="pset"><button type="button" data-preset="${esc(p.id)}" aria-label="${esc(p.name)}" style="background:${p.color}"></button>` +
            `<small>${esc(p.name)}</small></div>`).join('');
        }
        for (const b of c.psets.querySelectorAll('[data-preset]')) {
          const cur = b.dataset.preset === row.preset;
          b.classList.toggle('cur', cur);
          setAttr(b, 'aria-pressed', cur ? 'true' : 'false');
        }
      }
    }
  }

  return { open, close, render, isOpen: () => roomName !== null };
}
