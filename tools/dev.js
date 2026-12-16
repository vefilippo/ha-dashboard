// Dev server: fake Home Assistant + the real backend on http://localhost:8125/ (temp config).
// Usage: npm run dev   (PORT and FAKE_HA_PORT env vars override the ports; FAKE_HA_SILENT_COVERS=1
// makes the fake covers report only open/closed, never opening/closing; DEV_CLIMATE_ROOMS=Sala,Camera,Studio
// gives fake temperature/humidity sensors only to those rooms, default all; DEV_INVALID_CONFIG=1 starts from
// an invalid config file; DEV_RESIDENTS=2 adds a second, away resident (Anna))
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeHa, FAKE_SENSORS, FAKE_SCENES } from './fake-ha.js';
import { sampleConfig } from './sample-config.js';
import { saveConfig } from '../solution/src/config.js';
import { HaClient } from '../solution/src/ha-client.js';
import { createApp } from '../solution/src/server.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT ?? 8125);

const fake = await startFakeHa({ port: Number(process.env.FAKE_HA_PORT ?? 0), silentCovers: process.env.FAKE_HA_SILENT_COVERS === '1', extraResidents: process.env.DEV_RESIDENTS === '2' });
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ingresso-dev-'));
// Dev config: energy, room climate and outside climate point at the fake sensors.
function devConfig() {
  const cfg = sampleConfig();
  const climateRooms = process.env.DEV_CLIMATE_ROOMS ? process.env.DEV_CLIMATE_ROOMS.split(',').map((n) => n.trim()) : null;
  for (const room of cfg.rooms) if (!climateRooms || climateRooms.includes(room.name)) Object.assign(room, FAKE_SENSORS.room(room.name));
  cfg.rooms.find((r) => r.name === 'Sala').scenes = FAKE_SCENES.map((sc) => ({ ...sc }));
  Object.assign(cfg.outside, FAKE_SENSORS.outside);
  Object.assign(cfg.energy, {
    totalPower: FAKE_SENSORS.totalPower,
    totalEnergy: FAKE_SENSORS.totalEnergy,
    garagePower: FAKE_SENSORS.garagePower,
    garageEnergy: FAKE_SENSORS.garageEnergy,
    subMeters: [...FAKE_SENSORS.subMeters],
  });
  return cfg;
}
const configPath = path.join(tmpDir, 'config.json');
// DEV_EMPTY=1: no config file, like a new install (empty, English) to see the "not set up" states.
if (process.env.DEV_EMPTY !== '1') saveConfig(configPath, devConfig());
// DEV_INVALID_CONFIG=1: break the saved file to see the settings page's "configurazione non valida" notice.
if (process.env.DEV_INVALID_CONFIG === '1') fs.writeFileSync(configPath, JSON.stringify({ ...devConfig(), ui: { undoSeconds: 99 } }));
const haUrl = `http://127.0.0.1:${fake.port}`;
const ha = new HaClient({ url: haUrl, token: 'dev-token', maxDelayMs: 5000 });
const app = createApp({ configPath, ha, publicDir: path.join(root, 'solution', 'public'), haUrl });
await app.listen(port, '127.0.0.1');
ha.start();
console.log(`fake HA on ws://127.0.0.1:${fake.port}/api/websocket`);
console.log(`panel:    http://localhost:${port}/`);
console.log(`settings: http://localhost:${port}/settings`);

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  ha.stop();
  await app.close();
  await fake.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
