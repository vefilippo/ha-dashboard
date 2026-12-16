import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HaClient } from './ha-client.js';
import { createApp } from './server.js';

const token = process.env.HA_TOKEN;
if (!token) {
  console.error('HA_TOKEN is not set: create a long-lived access token in Home Assistant and pass it as HA_TOKEN.');
  process.exit(1);
}

const haUrl = process.env.HA_URL ?? 'http://192.168.1.10:8123';
const port = Number(process.env.PORT ?? 8125);
const configPath = process.env.CONFIG_PATH ?? '/data/config.json';
const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const ha = new HaClient({ url: haUrl, token });
const app = createApp({ configPath, ha, publicDir, haUrl });
await app.listen(port, '0.0.0.0');
console.log(`ingresso listening on :${port}, HA at ${haUrl}`);
ha.start();

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`${signal} received, shutting down`);
  ha.stop();
  await app.close();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
