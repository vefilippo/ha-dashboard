// A new install: nothing configured yet, in English. The panel shows "not set up yet" states until the
// owner fills Settings. (The sample house used by the dev server and the tests is tools/sample-config.js.)
const DEFAULTS = {
  language: 'en',
  tabletIp: null,
  weather: null,
  residentiGroup: null,
  leaveScript: null,
  arriveScript: null,
  presenceAutomations: [],
  rooms: [],
  outside: { temperature: null, humidity: null, label: '' },
  energy: {
    totalPower: null,
    totalEnergy: null,
    garagePower: null,
    garageEnergy: null,
    subMeters: [],
    limitKw: 3,
    avgWeekdays: 8,
  },
  presets: {
    whites: [
      { id: 'calda', name: 'Warm', kelvin: 2700 },
      { id: 'naturale', name: 'Neutral', kelvin: 4000 },
      { id: 'fredda', name: 'Cool', kelvin: 6000 },
    ],
    colors: [
      { id: 'pesca', name: 'Peach', rgb: '#F3B489' },
      { id: 'rosa', name: 'Pink', rgb: '#F6A3C0' },
      { id: 'viola', name: 'Violet', rgb: '#B48CF0' },
      { id: 'blu', name: 'Blue', rgb: '#7FA8FF' },
      { id: 'verde', name: 'Green', rgb: '#8FE3A8' },
      { id: 'rosso', name: 'Soft red', rgb: '#FF8A80' },
    ],
  },
  ui: { undoSeconds: 10, homeAfterSeconds: 60, showRain: false },
  // Per light: seconds a new state must last before the panel shows it (0 or absent = at once).
  lightHold: {},
};

export function defaultConfig() {
  return structuredClone(DEFAULTS);
}
