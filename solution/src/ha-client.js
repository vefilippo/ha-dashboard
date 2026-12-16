import { EventEmitter } from 'node:events';
import WebSocket from 'ws';

// The only WS commands besides call_service/get_states: read-only recorder statistics (stats.js).
const READ_ONLY_WS = new Set(['recorder/statistic_during_period', 'recorder/statistics_during_period']);

// One authenticated WebSocket to Home Assistant with auto-reconnect.
// Events: connected, disconnected, auth_invalid, state_changed(entityId, newState).
// `disconnected` fires once per drop of an established session (not for failed attempts).
export class HaClient extends EventEmitter {
  constructor({
    url,
    token,
    WebSocketImpl = WebSocket,
    minDelayMs = 1000,
    maxDelayMs = 30000,
    authRetryMs = 60000,
    callTimeoutMs = 10000,
    handshakeTimeoutMs = 10000,
    pingIntervalMs = 30000,
    pingTimeoutMs = 10000,
    setTimeoutImpl = setTimeout,
    clearTimeoutImpl = clearTimeout,
    logger = console,
  } = {}) {
    super();
    this.wsUrl = `${String(url).replace(/\/+$/, '').replace(/^http/, 'ws')}/api/websocket`;
    this.token = token;
    this.WebSocketImpl = WebSocketImpl;
    this.minDelayMs = minDelayMs;
    this.maxDelayMs = maxDelayMs;
    this.authRetryMs = authRetryMs;
    this.callTimeoutMs = callTimeoutMs;
    this.handshakeTimeoutMs = handshakeTimeoutMs;
    this.pingIntervalMs = pingIntervalMs;
    this.pingTimeoutMs = pingTimeoutMs;
    this.setTimeoutImpl = setTimeoutImpl;
    this.clearTimeoutImpl = clearTimeoutImpl;
    this.logger = logger;

    this._ws = null;
    this._timer = null;
    this._stopped = true;
    this._connected = false;
    this._attempt = 0;
    this._nextId = 1;
    this._pending = new Map();
    this._liveTimer = null; // auth timeout, then ping interval/timeout (own timers, not setTimeoutImpl)
  }

  get isConnected() {
    return this._connected;
  }

  start() {
    if (!this._stopped) return;
    this._stopped = false;
    this._connect();
  }

  stop() {
    this._stopped = true;
    if (this._timer) {
      this.clearTimeoutImpl(this._timer);
      this._timer = null;
    }
    this._clearLive();
    const ws = this._ws;
    this._ws = null;
    if (ws) {
      try { ws.close(); } catch { /* already closed */ }
    }
    this._dropSession(ws, 'connection closed');
  }

  getStates() {
    return this._command({ type: 'get_states' });
  }

  // read-only recorder queries (stats.js); never call_service nor recorder write commands
  wsCommand(msg) {
    if (!READ_ONLY_WS.has(msg?.type)) {
      return Promise.reject(new Error('wsCommand only allows the read-only recorder statistics queries'));
    }
    return this._command(msg);
  }

  callService(domain, service, { target, data, returnResponse } = {}) {
    const msg = { type: 'call_service', domain, service };
    if (target !== undefined) msg.target = target;
    if (data !== undefined) msg.service_data = data;
    if (returnResponse !== undefined) msg.return_response = returnResponse;
    return this._command(msg);
  }

  _command(msg) {
    if (!this._connected || !this._ws) return Promise.reject(new Error('not connected'));
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      const timer = this.setTimeoutImpl(() => {
        this._pending.delete(id);
        reject(new Error(`timeout waiting for Home Assistant (${msg.type})`));
      }, this.callTimeoutMs);
      this._pending.set(id, { resolve, reject, timer });
      try {
        this._ws.send(JSON.stringify({ id, ...msg }));
      } catch (err) {
        this._pending.delete(id);
        this.clearTimeoutImpl(timer);
        reject(err);
      }
    });
  }

  _connect() {
    if (this._stopped) return;
    this._timer = null;
    const ws = new this.WebSocketImpl(this.wsUrl, { handshakeTimeout: this.handshakeTimeoutMs });
    this._ws = ws;
    this._nextId = 1;
    let authInvalid = false;

    // No auth_ok/auth_invalid in time (hung HA): drop the socket so the normal reconnect runs.
    this._setLive(() => this._kill(ws, 'auth timeout'), this.handshakeTimeoutMs);

    ws.on('message', (raw) => {
      if (this._ws !== ws) return;
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      switch (msg.type) {
        case 'auth_required':
          ws.send(JSON.stringify({ type: 'auth', access_token: this.token }));
          break;
        case 'auth_ok':
          this._clearLive();
          this._attempt = 0;
          this._connected = true;
          ws.send(JSON.stringify({
            id: this._nextId++, type: 'subscribe_events', event_type: 'state_changed',
          }));
          this.emit('connected');
          this._schedulePing(ws);
          break;
        case 'auth_invalid':
          this._clearLive();
          authInvalid = true;
          this.logger.warn?.('[ha-client] auth_invalid: check the HA token');
          this.emit('auth_invalid', msg);
          try { ws.close(); } catch { /* ignore */ }
          break;
        case 'result':
        case 'pong':
          this._onResult(msg);
          break;
        case 'event': {
          const data = msg.event?.data;
          if (msg.event?.event_type === 'state_changed' && data?.entity_id) {
            this.emit('state_changed', data.entity_id, data.new_state);
          }
          break;
        }
        default:
      }
    });

    ws.on('error', (err) => {
      this.logger.warn?.(`[ha-client] socket error: ${err?.message ?? err}`);
    });

    ws.on('close', () => {
      if (this._ws !== ws) return;
      this._clearLive();
      this._ws = null;
      const wasUp = this._dropSession(ws, 'connection closed');
      if (wasUp) this.emit('disconnected');
      if (this._stopped) return;
      if (authInvalid) {
        this._schedule(this.authRetryMs);
      } else {
        const delay = Math.min(this.minDelayMs * 2 ** this._attempt, this.maxDelayMs);
        this._attempt += 1;
        this._schedule(delay);
      }
    });
  }

  _setLive(fn, ms) {
    this._clearLive();
    this._liveTimer = setTimeout(fn, ms);
  }

  _clearLive() {
    if (this._liveTimer) clearTimeout(this._liveTimer);
    this._liveTimer = null;
  }

  _kill(ws, why) {
    this.logger.warn?.(`[ha-client] ${why}: dropping connection`);
    try { ws.terminate(); } catch { try { ws.close(); } catch { /* ignore */ } }
  }

  // While connected: ping every pingIntervalMs; no pong within pingTimeoutMs kills the socket.
  _schedulePing(ws) {
    this._setLive(() => {
      if (this._ws !== ws || !this._connected) return;
      const timer = setTimeout(() => this._kill(ws, 'ping timeout'), this.pingTimeoutMs);
      this._liveTimer = timer;
      const done = () => { clearTimeout(timer); if (this._ws === ws && this._connected) this._schedulePing(ws); };
      this._command({ type: 'ping' }).then(done, () => {});
    }, this.pingIntervalMs);
  }

  _schedule(ms) {
    this._timer = this.setTimeoutImpl(() => this._connect(), ms);
  }

  // Marks the session down and rejects pending calls. Returns whether it was up.
  _dropSession(ws, reason) {
    const wasUp = this._connected;
    this._connected = false;
    for (const [id, p] of this._pending) {
      this.clearTimeoutImpl(p.timer);
      p.reject(new Error(reason));
      this._pending.delete(id);
    }
    return wasUp;
  }

  _onResult(msg) {
    const p = this._pending.get(msg.id);
    if (!p) return;
    this._pending.delete(msg.id);
    this.clearTimeoutImpl(p.timer);
    if (msg.type === 'pong' || msg.success) p.resolve(msg.result);
    else p.reject(new Error(msg.error?.message ?? 'Home Assistant call failed'));
  }
}
