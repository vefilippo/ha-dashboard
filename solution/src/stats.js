// Energy and climate statistics from the HA recorder (read-only queries).
// Local time is the process TZ: the Dockerfile sets TZ=Europe/Rome (Node's ICU
// needs no tzdata); the poller warns at creation when the process runs in UTC.

const WEEKDAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const COLORS = ['#F3B489', '#E8A0C0', '#FBF4E9', '#B48CF0', '#7FA8FF'];

export function weekdayName(date) {
  return WEEKDAYS[date.getDay()];
}

export function localDayStart(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function sameWeekdaysBefore(date, n) {
  const out = [];
  for (let i = 1; i <= n; i++) out.push(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 7 * i));
  return out;
}

function nextDayStart(dayStart) {
  return new Date(dayStart.getFullYear(), dayStart.getMonth(), dayStart.getDate() + 1);
}

// kWh per local hour; hours not yet completed on the current day are null,
// missing past hours are 0. DST: rows are summed into their local hour slot.
export function hourlyChange(rows, dayStart, now) {
  const out = Array(24).fill(0);
  const from = dayStart.getTime();
  const to = nextDayStart(dayStart).getTime();
  for (const r of Array.isArray(rows) ? rows : []) {
    const t = new Date(r.start).getTime();
    if (!(t >= from && t < to) || typeof r.change !== 'number' || !Number.isFinite(r.change)) continue;
    out[new Date(t).getHours()] += r.change;
  }
  if (now.getTime() >= from && now.getTime() < to) {
    for (let h = now.getHours(); h < 24; h++) out[h] = null;
  }
  return out;
}

export function averageHourly(days) {
  const out = Array(24).fill(0);
  if (!days.length) return out;
  for (let h = 0; h < 24; h++) {
    let s = 0;
    for (const d of days) s += d[h] ?? 0;
    out[h] = s / days.length;
  }
  return out;
}

export function usualDelta(today, avg, nowHour) {
  let d = 0;
  for (let h = 0; h <= nowHour && h < 24; h++) d += (today[h] ?? 0) - (avg[h] ?? 0);
  return d;
}

function iso(d) {
  const pad = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`
  );
}

const round = (v, dec) => {
  const f = 10 ** dec;
  const r = Math.round(v * f) / f;
  return r === 0 ? 0 : r;
};

export function createStatsPoller({ ha, getConfig, onEnergy, onClimate, everyMs = 300000, now = () => new Date(), logger = console, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone, setIntervalImpl = setInterval, clearIntervalImpl = clearInterval } = {}) {
  if (timeZone === 'UTC' || timeZone === 'Etc/UTC') {
    logger.warn?.('stats: process time zone is UTC; day/hour boundaries will be wrong (set TZ=Europe/Rome)');
  }
  const failing = { energy: false, climate: false };

  async function energy(cfg) {
    const e = cfg.energy ?? {};
    const t = now();
    const dayStart = localDayStart(t);
    const monthStart = new Date(t.getFullYear(), t.getMonth(), 1);
    const total = async (id, start) => {
      if (!id) return null;
      const res = await ha.wsCommand({
        type: 'recorder/statistic_during_period',
        statistic_id: id,
        fixed_period: { start_time: iso(start), end_time: iso(t) },
        types: ['change'],
        units: { energy: 'kWh' },
      });
      return typeof res?.change === 'number' ? round(res.change, 3) : null;
    };
    const todayKwh = await total(e.totalEnergy, dayStart);
    const monthKwh = await total(e.totalEnergy, monthStart);
    const garageTodayKwh = await total(e.garageEnergy, dayStart);
    const garageMonthKwh = await total(e.garageEnergy, monthStart);

    let hourly = Array(24).fill(null);
    let avgHourly = Array(24).fill(0);
    let days = 0;
    let delta = null;
    if (e.totalEnergy) {
      const prev = sameWeekdaysBefore(t, e.avgWeekdays ?? 8);
      const oldest = prev.length ? prev[prev.length - 1] : dayStart;
      const res = await ha.wsCommand({
        type: 'recorder/statistics_during_period',
        start_time: iso(oldest),
        end_time: iso(t),
        statistic_ids: [e.totalEnergy],
        period: 'hour',
        types: ['change'],
        units: { energy: 'kWh' },
      });
      const rows = res?.[e.totalEnergy] ?? [];
      hourly = hourlyChange(rows, dayStart, t).map((v) => (v === null ? null : round(v, 3)));
      const used = [];
      for (const ds of prev) {
        const from = ds.getTime();
        const to = nextDayStart(ds).getTime();
        const dayRows = rows.filter((r) => {
          const s = new Date(r.start).getTime();
          return s >= from && s < to;
        });
        if (dayRows.length) used.push(hourlyChange(dayRows, ds, nextDayStart(ds)));
      }
      days = used.length;
      avgHourly = averageHourly(used).map((v) => round(v, 3));
      // Compare completed hours only (the current hour is still partial).
      if (days) delta = round(usualDelta(hourly, avgHourly, t.getHours() - 1), 1);
    }
    // hour/dayOfMonth: local time of this snapshot, so panels never mix it with their own (later) clock.
    // at: epoch ms of the snapshot; the panel shows "—" for today's figures once its local date moved on.
    onEnergy({ todayKwh, monthKwh, hourly, avgHourly, usualDelta: delta, weekday: weekdayName(t), days, garageTodayKwh, garageMonthKwh, hour: t.getHours(), dayOfMonth: t.getDate(), at: t.getTime() });
  }

  async function climate(cfg) {
    const rooms = (cfg.rooms ?? []).filter((r) => r.temperature || r.humidity);
    const ids = [...new Set(rooms.flatMap((r) => [r.temperature, r.humidity]).filter(Boolean))];
    if (!ids.length) {
      onClimate({ resolution: '5minute', rooms: [] });
      return;
    }
    const t = now();
    const query = (period) =>
      ha.wsCommand({
        type: 'recorder/statistics_during_period',
        start_time: iso(new Date(t.getTime() - 24 * 3600000)),
        end_time: iso(t),
        statistic_ids: ids,
        period,
        types: ['mean'],
      });
    let resolution = '5minute';
    let res = await query(resolution);
    const hasRows = (x) => ids.some((id) => Array.isArray(x?.[id]) && x[id].length);
    if (!hasRows(res)) {
      resolution = 'hour';
      res = await query(resolution);
    }
    const series = (id, dec) =>
      id
        ? (res?.[id] ?? [])
            .filter((r) => typeof r.mean === 'number' && Number.isFinite(r.mean))
            .map((r) => [new Date(r.start).getTime(), round(r.mean, dec)])
        : [];
    onClimate({
      resolution,
      rooms: rooms.map((r, i) => ({ name: r.name, color: COLORS[i % COLORS.length], t: series(r.temperature, 1), h: series(r.humidity, 0) })),
    });
  }

  async function guarded(kind, fn) {
    try {
      await fn(getConfig());
      if (failing[kind]) logger.info?.(`stats: ${kind} fetch recovered`);
      failing[kind] = false;
    } catch (err) {
      if (!failing[kind]) logger.warn?.(`stats: ${kind} fetch failed: ${err?.message ?? err}`);
      failing[kind] = true;
    }
  }

  // One run at a time. A refresh requested during a run (e.g. settings saved)
  // is coalesced into exactly one more run after it, so it sees the new config.
  let inflight = null;
  let rerun = null;
  const refresh = () => {
    if (!inflight) {
      inflight = (async () => {
        await guarded('energy', energy);
        await guarded('climate', climate);
      })().finally(() => { inflight = null; });
      return inflight;
    }
    if (!rerun) {
      rerun = inflight.then(() => {
        rerun = null;
        return refresh();
      });
    }
    return rerun;
  };

  const timer = setIntervalImpl(() => { refresh(); }, everyMs);
  timer?.unref?.();
  return { refresh, stop: () => clearIntervalImpl(timer) };
}
