// The settings page's model texts in English (tests/settings-model.test.js pins the Italian ones).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roomSummary, validateState, errorText, configToState, configErrorText, sensorOptions, addPreset } from '../solution/public/settings-model.js';
import { sampleConfig } from '../tools/sample-config.js';
import { useLanguage } from './helpers/lang.js';

useLanguage('en');

test('english settings: room summary, errors with labels, config warning', () => {
  assert.equal(roomSummary({ lights: ['a', 'b'], covers: ['c'], scenes: [{}] }), '2 lights · shutter · 1 scene');
  assert.equal(roomSummary({ lights: [], covers: [] }), 'no lights');
  const st = configToState(sampleConfig());
  st.rooms[1].name = '';
  st.presets.whites[0].name = '';
  assert.deepEqual(validateState(st).map(errorText), ['Room 2: give it a name.', 'White 1: give it a name.']);
  assert.equal(configErrorText({ errors: [{ code: 'room.list', params: {} }], backup: null }),
    "The saved settings aren't valid: rooms: must be a list. Backup copy: couldn't be made. Saving replaces them.");
  assert.equal(sensorOptions([], 'sensor.gone')[1].text, 'sensor.gone (not found)');
  assert.equal(addPreset(st.presets, 'whites').whites.at(-1).name, 'New white');
});
