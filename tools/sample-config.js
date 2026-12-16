// The sample house: the panel's original setup with generic values. Used by the dev server, the fake HA
// and the tests. A real install starts from defaultConfig() (solution/src/default-config.js), which is empty.
const SAMPLE = {
  language: 'it',
  tabletIp: null,
  weather: 'weather.forecast_home',
  residentiGroup: 'group.residenti',
  leaveScript: 'script.esci',
  arriveScript: 'script.rientra',
  presenceAutomations: ['automation.i_m_leaving_home', 'automation.i_m_coming_home'],
  rooms: [
    { name: 'Ingresso', lights: ['light.switch_2_lightbulb'], covers: [], scenes: [], temperature: null, humidity: null },
    {
      name: 'Sala',
      lights: ['light.switch_1_lightbulb', 'light.luci_sala'],
      covers: ['cover.rolling_shutter_switch_4_window_covering'], scenes: [],
      temperature: null,
      humidity: null,
    },
    { name: 'Cucina', lights: ['light.switch_7_lightbulb', 'light.switch_5_lightbulb'], covers: [], scenes: [], temperature: null, humidity: null },
    { name: 'Studio', lights: ['light.scrivania'], covers: ['cover.studio_tapparelle_studio'], scenes: [], temperature: null, humidity: null },
    {
      name: 'Camera',
      lights: ['light.switch_8_lightbulb'],
      covers: ['cover.rolling_shutter_switch_3_window_covering'], scenes: [],
      temperature: null,
      humidity: null,
    },
    {
      name: 'Bagno',
      lights: ['light.switch_6_lightbulb', 'light.switch_9_lightbulb'],
      covers: ['cover.rolling_shutter_switch_2_window_covering'], scenes: [],
      temperature: null,
      humidity: null,
    },
    { name: 'Disimpegno', lights: ['light.switch_3_lightbulb'], covers: [], scenes: [], temperature: null, humidity: null },
    { name: 'Terrazza', lights: ['light.switch_10_lightbulb'], covers: [], scenes: [], temperature: null, humidity: null },
  ],
  outside: { temperature: null, humidity: null, label: 'Roma' },
  energy: {
    totalPower: null,
    totalEnergy: null,
    garagePower: null,
    garageEnergy: null,
    subMeters: [],
    limitKw: 4.5,
    avgWeekdays: 8,
  },
  presets: {
    whites: [
      { id: 'calda', name: 'Calda', kelvin: 2700 },
      { id: 'naturale', name: 'Naturale', kelvin: 4000 },
      { id: 'fredda', name: 'Fredda', kelvin: 6000 },
    ],
    colors: [
      { id: 'pesca', name: 'Pesca', rgb: '#F3B489' },
      { id: 'rosa', name: 'Rosa', rgb: '#F6A3C0' },
      { id: 'viola', name: 'Viola', rgb: '#B48CF0' },
      { id: 'blu', name: 'Blu', rgb: '#7FA8FF' },
      { id: 'verde', name: 'Verde', rgb: '#8FE3A8' },
      { id: 'rosso', name: 'Rosso tenue', rgb: '#FF8A80' },
    ],
  },
  ui: { undoSeconds: 10, homeAfterSeconds: 60, showRain: false },
  // Per light: seconds a new state must last before the panel shows it (0 or absent = at once).
  lightHold: {},
};

export function sampleConfig() {
  return structuredClone(SAMPLE);
}
