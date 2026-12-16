import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import { HaClient } from '../solution/src/ha-client.js';

const silent = { log() {}, warn() {}, error() {} };

// Fake Home Assistant. `onMessage(msg, sock, conn)` handles post-auth commands.
async function fakeHa({ authOk = true, onConnection, onMessage } = {}) {
  const wss = new WebSocketServer({ port: 0 });
  await once(wss, 'listening');
  const state = { connections: 0, received: [], socks: new Set() };
  wss.on('connection', (sock) => {
    state.connections += 1;
    state.socks.add(sock);
    sock.on('close', () => state.socks.delete(sock));
    const conn = { n: state.connections };
    sock.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      state.received.push(msg);
      if (msg.type === 'auth') {
        if (authOk && msg.access_token === 'tok') sock.send(JSON.stringify({ type: 'auth_ok' }));
        else sock.send(JSON.stringify({ type: 'auth_invalid', message: 'bad' }));
        return;
      }
      if (msg.type === 'subscribe_events') {
        sock.send(JSON.stringify({ id: msg.id, type: 'result', success: true, result: null }));
        return;
      }
      onMessage?.(msg, sock, conn);
    });
    if (onConnection) onConnection(sock, conn);
    else sock.send(JSON.stringify({ type: 'auth_required' }));
  });
  state.url = `http://127.0.0.1:${wss.address().port}`;
  state.wss = wss;
  state.close = async () => {
    for (const s of state.socks) s.terminate();
    await new Promise((r) => wss.close(r));
  };
  return state;
}

function makeClient(ha, opts = {}) {
  return new HaClient({ url: ha.url, token: 'tok', logger: silent, ...opts });
}

async function until(cond) {
  for (let i = 0; i < 200 && !cond(); i += 1) await new Promise((r) => setTimeout(r, 5));
  assert.ok(cond(), 'condition not met');
}

const reply = (sock, msg, result) =>
  sock.send(JSON.stringify({ id: msg.id, type: 'result', success: true, result }));

test('auth handshake then subscribe_events, then connected', async () => {
  const ha = await fakeHa();
  const c = makeClient(ha);
  try {
    c.start();
    await once(c, 'connected');
    await until(() => ha.received.length >= 2);
    assert.equal(c.isConnected, true);
    assert.deepEqual(ha.received[0], { type: 'auth', access_token: 'tok' });
    const sub = ha.received[1];
    assert.equal(sub.type, 'subscribe_events');
    assert.equal(sub.event_type, 'state_changed');
    assert.equal(typeof sub.id, 'number');
  } finally {
    c.stop();
    await ha.close();
  }
});

test('state_changed events are emitted with entity id and new state', async () => {
  const ha = await fakeHa();
  const c = makeClient(ha);
  try {
    c.start();
    await once(c, 'connected');
    await until(() => ha.received.length >= 2);
    const p = once(c, 'state_changed');
    const sock = [...ha.socks][0];
    sock.send(JSON.stringify({
      id: ha.received[1].id,
      type: 'event',
      event: { event_type: 'state_changed', data: { entity_id: 'light.x', new_state: { state: 'on' } } },
    }));
    const [entityId, newState] = await p;
    assert.equal(entityId, 'light.x');
    assert.deepEqual(newState, { state: 'on' });
  } finally {
    c.stop();
    await ha.close();
  }
});

test('getStates and callService round-trip, errors reject', async () => {
  const ha = await fakeHa({
    onMessage(msg, sock) {
      if (msg.type === 'get_states') return reply(sock, msg, [{ entity_id: 'light.x', state: 'on' }]);
      if (msg.type === 'call_service' && msg.service === 'fail') {
        return sock.send(JSON.stringify({
          id: msg.id, type: 'result', success: false, error: { code: 'nope', message: 'Boom' },
        }));
      }
      if (msg.type === 'call_service') return reply(sock, msg, { response: { ok: 1 } });
    },
  });
  const c = makeClient(ha);
  try {
    c.start();
    await once(c, 'connected');
    assert.deepEqual(await c.getStates(), [{ entity_id: 'light.x', state: 'on' }]);

    const res = await c.callService('light', 'turn_on', {
      target: { entity_id: 'light.x' }, data: { brightness: 5 }, returnResponse: true,
    });
    assert.deepEqual(res, { response: { ok: 1 } });
    const sent = ha.received.find((m) => m.type === 'call_service');
    assert.deepEqual(sent, {
      id: sent.id, type: 'call_service', domain: 'light', service: 'turn_on',
      target: { entity_id: 'light.x' }, service_data: { brightness: 5 }, return_response: true,
    });

    await c.callService('script', 'turn_on');
    const bare = ha.received.filter((m) => m.type === 'call_service')[1];
    assert.deepEqual(Object.keys(bare).sort(), ['domain', 'id', 'service', 'type']);

    await assert.rejects(c.callService('light', 'fail'), /Boom/);
  } finally {
    c.stop();
    await ha.close();
  }
});

test('calls reject when not connected, on timeout, and when the socket closes', async () => {
  const ha = await fakeHa({
    onMessage(msg, sock, conn) {
      if (msg.type === 'call_service' && msg.service === 'drop') sock.terminate();
    },
  });
  const c = makeClient(ha, { callTimeoutMs: 80, minDelayMs: 5000 });
  try {
    await assert.rejects(c.getStates(), /not connected/);
    c.start();
    await once(c, 'connected');
    await assert.rejects(c.callService('light', 'silent'), /timeout/i);
    const dropped = once(c, 'disconnected');
    const pending = c.callService('light', 'drop');
    await assert.rejects(pending, /closed|disconnected/i);
    await dropped;
    assert.equal(c.isConnected, false);
  } finally {
    c.stop();
    await ha.close();
  }
});

test('reconnect delays double from min and cap at max; reset after auth_ok', async () => {
  let phase = 'failing';
  const ha = await fakeHa({
    onConnection(sock) {
      if (phase === 'failing') sock.close();
      else sock.send(JSON.stringify({ type: 'auth_required' }));
    },
  });
  const delays = [];
  const setTimeoutImpl = (fn, ms) => { delays.push(ms); return setTimeout(fn, ms); };
  const c = makeClient(ha, { minDelayMs: 10, maxDelayMs: 40, setTimeoutImpl });
  try {
    c.start();
    while (delays.length < 5) await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(delays.slice(0, 5), [10, 20, 40, 40, 40]);

    phase = 'ok';
    await once(c, 'connected');
    const before = delays.length;
    const dropped = once(c, 'disconnected');
    for (const s of ha.socks) s.terminate();
    await dropped;
    assert.equal(delays[before], 10);
  } finally {
    c.stop();
    await ha.close();
  }
});

test('disconnected is emitted once per drop', async () => {
  const ha = await fakeHa();
  const c = makeClient(ha, { minDelayMs: 5, maxDelayMs: 5 });
  let n = 0;
  c.on('disconnected', () => { n += 1; });
  try {
    c.start();
    await once(c, 'connected');
    for (const s of ha.socks) s.terminate();
    await once(c, 'connected');
    assert.equal(n, 1);
  } finally {
    c.stop();
    await ha.close();
  }
});

test('auth_invalid emits and does not reconnect before authRetryMs', async () => {
  const ha = await fakeHa({ authOk: false });
  const c = makeClient(ha, { minDelayMs: 5, authRetryMs: 250 });
  try {
    const p = once(c, 'auth_invalid');
    c.start();
    await p;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(ha.connections, 1);
    assert.equal(c.isConnected, false);
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(ha.connections >= 2, `connections=${ha.connections}`);
  } finally {
    c.stop();
    await ha.close();
  }
});

test('stop cancels reconnects', async () => {
  const ha = await fakeHa();
  const c = makeClient(ha, { minDelayMs: 20 });
  try {
    c.start();
    await once(c, 'connected');
    for (const s of ha.socks) s.terminate();
    await once(c, 'disconnected');
    c.stop();
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(ha.connections, 1);
  } finally {
    c.stop();
    await ha.close();
  }
});

test('no auth answer within handshakeTimeoutMs terminates and reconnects', async () => {
  const ha = await fakeHa({ onConnection() { /* connected, never speaks */ } });
  const c = makeClient(ha, { handshakeTimeoutMs: 60, minDelayMs: 5, maxDelayMs: 5 });
  try {
    c.start();
    await until(() => ha.connections >= 2);
    assert.equal(c.isConnected, false);
  } finally {
    c.stop();
    await ha.close();
  }
});

test('unanswered ping terminates the socket: disconnected, then reconnect', async () => {
  const ha = await fakeHa({ onMessage() { /* never answers ping */ } });
  const c = makeClient(ha, { pingIntervalMs: 30, pingTimeoutMs: 40, minDelayMs: 5, maxDelayMs: 5 });
  try {
    c.start();
    await once(c, 'connected');
    await once(c, 'disconnected');
    assert.equal(c.isConnected, false);
    await once(c, 'connected');
    assert.ok(ha.received.some((m) => m.type === 'ping'));
    assert.equal(ha.connections, 2);
  } finally {
    c.stop();
    await ha.close();
  }
});

test('answered pings keep the connection up', async () => {
  const ha = await fakeHa({
    onMessage(msg, sock) {
      if (msg.type === 'ping') sock.send(JSON.stringify({ id: msg.id, type: 'pong' }));
    },
  });
  const c = makeClient(ha, { pingIntervalMs: 20, pingTimeoutMs: 40 });
  let drops = 0;
  c.on('disconnected', () => { drops += 1; });
  try {
    c.start();
    await once(c, 'connected');
    await until(() => ha.received.filter((m) => m.type === 'ping').length >= 4);
    assert.equal(c.isConnected, true);
    assert.equal(drops, 0);
    assert.equal(ha.connections, 1);
  } finally {
    c.stop();
    await ha.close();
  }
});
