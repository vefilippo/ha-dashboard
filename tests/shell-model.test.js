import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  versionCheck,
  languageCheck,
  clockOffset,
  undoLeftMs,
  noteTimeouts,
  errorToast,
  TIMEOUT_TOAST_WINDOW_MS,
} from '../solution/public/shell-model.js';
import { useLanguage } from './helpers/lang.js';

useLanguage('it'); // these tests pin the Italian texts (tests/panel-english.test.js covers English)

test('versionCheck: remembers the first version, reloads when a later hello reports another', () => {
  let r = versionCheck(null, '1.4.0');
  assert.deepEqual(r, { seen: '1.4.0', reload: false });
  r = versionCheck(r.seen, '1.4.0'); // reconnect, same backend
  assert.deepEqual(r, { seen: '1.4.0', reload: false });
  r = versionCheck(r.seen, '1.5.0'); // reconnect after a deploy
  assert.deepEqual(r, { seen: '1.4.0', reload: true });
});

test('versionCheck: a missing or empty version never reloads nor replaces the remembered one', () => {
  assert.deepEqual(versionCheck(null, undefined), { seen: null, reload: false });
  assert.deepEqual(versionCheck('1.4.0', ''), { seen: '1.4.0', reload: false });
  assert.deepEqual(versionCheck('1.4.0', 7), { seen: '1.4.0', reload: false });
});

test('undo countdown runs on the server clock: a tablet 4 s ahead still shows the full window', () => {
  const total = 10000;
  const serverNow = 1_000_000;
  const expiresAt = serverNow + total;
  const tablet = serverNow + 4000; // tablet clock 4 s ahead
  const offset = clockOffset(serverNow, tablet);
  assert.equal(offset, -4000);
  assert.equal(undoLeftMs(expiresAt, offset, tablet, total), 10000);
  assert.equal(undoLeftMs(expiresAt, offset, tablet + 2500, total), 7500);
  assert.equal(undoLeftMs(expiresAt, offset, tablet + 12000, total), 0);
  // without the offset the old computation would read 6 s at once
  assert.equal(undoLeftMs(expiresAt, 0, tablet, total), 6000);
});

test('undo countdown: a tablet behind is clamped to the window; bad inputs are safe', () => {
  const total = 10000;
  const serverNow = 5_000_000;
  const tablet = serverNow - 7000; // 7 s behind
  const offset = clockOffset(serverNow, tablet);
  assert.equal(undoLeftMs(serverNow + total, offset, tablet, total), 10000);
  assert.equal(undoLeftMs(serverNow + total, 0, tablet, total), 10000); // clamp to <= undoSeconds
  assert.equal(clockOffset(undefined, tablet), 0); // older servers: no now -> tablet clock
  assert.equal(undoLeftMs(undefined, 0, tablet, total), 0);
  assert.equal(undoLeftMs(serverNow + 3000, NaN, serverNow, total), 3000);
});

test('errorToast: the server no_response after the page already toasted its timeout is swallowed once', () => {
  let recent = noteTimeouts({}, ['toggle_room'], 1000);
  const err = { message: 'no_response', intentType: 'toggle_room' };
  let r = errorToast(recent, err, 1000 + 7000);
  assert.equal(r.toast, false);
  recent = r.recent;
  r = errorToast(recent, err, 1000 + 8000); // consumed: a second failure toasts again
  assert.equal(r.toast, true);
});

test('errorToast: other intent types, other messages and old timeouts still toast', () => {
  const recent = noteTimeouts({}, ['toggle_room', 'light_brightness'], 0);
  assert.equal(errorToast(recent, { message: 'no_response', intentType: 'cover' }, 1000).toast, true);
  assert.equal(errorToast(recent, { message: 'unknown room: X', intentType: 'toggle_room' }, 1000).toast, true);
  assert.equal(errorToast(recent, { message: 'no_response', intentType: 'toggle_room' }, TIMEOUT_TOAST_WINDOW_MS + 1).toast, true);
  assert.equal(errorToast(recent, { message: 'no_response', intentType: null }, 1000).toast, true);
  assert.equal(errorToast(recent, { message: 'no_response', intentType: 'light_brightness' }, TIMEOUT_TOAST_WINDOW_MS).toast, false);
  assert.deepEqual(noteTimeouts(recent, null, 5), recent);
});

test('languageCheck: reload only when a loaded language differs from the view', () => {
  assert.deepEqual(languageCheck('it', 'it'), { reload: false });
  assert.deepEqual(languageCheck('it', 'en'), { reload: true });
  assert.deepEqual(languageCheck(null, 'en'), { reload: false });
  assert.deepEqual(languageCheck('it', undefined), { reload: false });
});
