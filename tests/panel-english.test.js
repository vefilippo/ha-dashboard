// The panel's most visible lines in English (the other panel tests pin the Italian texts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fmtDate, fmtClock, fmtKw, fmtTemp, presenceCopy, roomStateText, meterCopy, countsLine, undoText, coverWord } from '../solution/public/format.js';
import { presenceModel, bulkOffLabel } from '../solution/public/casa-model.js';
import { t } from '../solution/public/i18n.js';
import { useLanguage } from './helpers/lang.js';

useLanguage('en');

test('english: date, clock and numbers', () => {
  assert.equal(fmtDate(new Date(2026, 11, 16, 9, 5)), 'Wednesday 16 December');
  assert.equal(fmtClock(new Date(2026, 11, 16, 9, 5)), '09:05');
  assert.equal(fmtKw(4200), '4.2 kW');
  assert.equal(fmtTemp(-0.5), '−0.5°');
});

test('english: presence lines', () => {
  const leave = presenceCopy({ presence: 'leave', residentName: 'Marco', roomsOnCount: 2, coversOpenCount: 1, automationsOn: true });
  assert.equal(leave.line, "You're home, Marco.");
  assert.equal(leave.sub, '2 rooms on · 1 shutter open');
  assert.equal(leave.button.label, "I'm leaving");
  assert.equal(presenceCopy({ presence: 'arrive', roomsOnCount: 0, coversOpenCount: 0 }).button.label, "I'm home");
  assert.equal(countsLine({ roomsOnCount: 0, coversOpenCount: 0 }), 'All off');
  assert.equal(presenceModel(null, true, null).line, "No signal. I'm playing dead.");
});

test('english: rooms, shutters, energy, undo', () => {
  assert.equal(roomStateText({ onCount: 1, lightCount: 2 }), '1 of 2 on');
  assert.equal(roomStateText({ onCount: 0, lightCount: 2 }), 'Off');
  assert.equal(coverWord({ state: 'closing' }), 'closing…');
  assert.equal(meterCopy({ tier: 'over', meterW: 4800, limitW: 4500 }).message, 'Over the limit: 4.8 kW of 4.5. Turn something off.');
  assert.equal(undoText({ kind: 'covers', action: 'close' }, 7), 'Closing the shutters in 7 s.');
  assert.equal(bulkOffLabel({ roomsOnCount: 3 }), 'All off · 3');
  assert.equal(t('common.noResponse'), 'No answer. Try again.');
});

test('english: energy figures and the weekday average legend', async () => {
  const { avgLegend, figuresModel } = await import('../solution/public/energia-model.js');
  assert.equal(avgLegend(8, 1), 'avg. last 8 Mondays');
  assert.equal(avgLegend(1, 0), 'avg. last Sunday');
  const now = new Date(2026, 11, 16, 12, 0);
  const f = figuresModel({ todayKwh: 4.3, monthKwh: 186.4, usualDelta: 0.9, garageTodayKwh: 0.1, hour: 12, dayOfMonth: 14, day: '2026-12-14' }, { available: true, garageW: 250 }, now);
  assert.equal(f.delta.text, '+0.9 vs usual');
  assert.match(f.perDay, / a day$/);
  assert.equal(f.garageSub, 'today 0.1 kWh');
});
