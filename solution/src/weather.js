const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function summarizeWeather(state, dailyForecast) {
  const s = state && typeof state.state === 'string' ? state.state : null;
  const condition = s === null || s === 'unavailable' || s === 'unknown' ? null : s;
  const today = Array.isArray(dailyForecast) && dailyForecast[0] && typeof dailyForecast[0] === 'object'
    ? dailyForecast[0]
    : {};
  return {
    condition,
    temp: num(state?.attributes?.temperature),
    min: num(today.templow),
    max: num(today.temperature),
    rainPct: num(today.precipitation_probability),
    precipMm: num(today.precipitation),
  };
}

export function startWeatherPolling(ha, entityId, onUpdate, everyMs = 1800000, logger = console) {
  let failing = false;
  async function refresh() {
    try {
      if (!ha.isConnected) return;
      const result = await ha.callService('weather', 'get_forecasts', {
        target: { entity_id: [entityId] },
        data: { type: 'daily' },
        returnResponse: true,
      });
      const forecast = result?.response?.[entityId]?.forecast;
      failing = false;
      if (Array.isArray(forecast)) onUpdate(forecast);
    } catch (err) {
      // keep polling; next tick retries. One warning per failure streak.
      if (!failing) logger.warn?.(`[weather] forecast fetch failed: ${err?.message ?? err}`);
      failing = true;
    }
  }
  refresh();
  const timer = setInterval(refresh, everyMs);
  return { stop: () => clearInterval(timer), refresh };
}
