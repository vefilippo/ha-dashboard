// Inline monoline SVG icons (24 grid, 1.8 stroke, currentColor). Decorative: aria-hidden, no <title>.
// Every function returns an SVG string; size is the rendered px size.

const HEX = /^#[0-9a-fA-F]{6}$/;
const ACCENT = '#F3B489'; // --accent, when a light colour is not a plain #rrggbb
const safeColor = (c) => (typeof c === 'string' && HEX.test(c) ? c : ACCENT);
const safeSize = (s, d) => {
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : d;
};

const wrap = (body, size = 24, cls = '') =>
  `<svg class="ic${cls ? ` ${cls}` : ''}" width="${safeSize(size, 24)}" height="${safeSize(size, 24)}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
  `stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

const BULB = 'M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V17h5v-1.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z';

// Bulb: filled with `color` when on (the room's light colour), outline when off.
export function bulb(on, size = 30, color) {
  const c = color === undefined ? 'currentColor' : safeColor(color);
  return wrap(`<path d="M9 21h6M10 18h4"/><path d="${BULB}" fill="${on ? c : 'none'}" stroke="${on ? c : 'currentColor'}"/>`, size);
}

// Shutter: a box with slats; open = slats rolled up, closed = full, half = half, moving = animated slats.
// dir: 'up' | 'down' for the moving variant.
export function shutter(state, size = 24, dir = 'down') {
  const box = '<path d="M4 4h16"/><path d="M5 4v16M19 4v16"/>';
  const slat = (y, k) => `<line class="sl${k}" x1="7" y1="${y}" x2="17" y2="${y}"/>`;
  if (state === 'open') return wrap(`${box}${slat(7, 1)}`, size);
  if (state === 'half') return wrap(`${box}${slat(7, 1)}${slat(10, 2)}${slat(13, 3)}`, size);
  if (state === 'moving') return wrap(`${box}${slat(8, 1)}${slat(12, 2)}${slat(16, 3)}`, size, `mv mv-${dir === 'up' ? 'up' : 'down'}`);
  return wrap(`${box}${slat(7, 1)}${slat(10, 2)}${slat(13, 3)}${slat(16, 4)}${slat(19, 5)}`, size);
}

export const sliders = (size = 24) =>
  wrap('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>', size);

export const drop = (size = 16) => wrap('<path d="M12 3.5s-6 6.6-6 10.6a6 6 0 0 0 12 0c0-4-6-10.6-6-10.6z"/>', size);

export const thermometer = (size = 24) =>
  wrap('<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0z"/><path d="M12 10v7"/>', size);

export const chevronLeft = (size = 20) => wrap('<path d="M15 6l-6 6 6 6"/>', size);
export const chevronRight = (size = 20) => wrap('<path d="M9 6l6 6-6 6"/>', size);
export const chevronUp = (size = 20) => wrap('<path d="M6 15l6-6 6 6"/>', size);
export const chevronDown = (size = 20) => wrap('<path d="M6 9l6 6 6-6"/>', size);

export const arrowUp = (size = 22) => wrap('<path d="M12 19V5M6 11l6-6 6 6"/>', size);
export const arrowDown = (size = 22) => wrap('<path d="M12 5v14M6 13l6 6 6-6"/>', size);

export const bolt = (size = 22) => wrap('<path d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/>', size);

export const check = (size = 20) => wrap('<path d="M5 12.5l4.5 4.5L19 7.5"/>', size);

// Weather: HA conditions -> monoline drawings.
const CLOUD = 'M7 18.5h10.2a3.8 3.8 0 0 0 .5-7.57A5.5 5.5 0 0 0 7.2 9.6 4.5 4.5 0 0 0 7 18.5z';
const SMALL_CLOUD = 'M8 16h8.5a3 3 0 0 0 .4-5.97A4.4 4.4 0 0 0 8.4 9 3.5 3.5 0 0 0 8 16z';
const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>';
const MOON = '<path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z"/>';
const rainLines = (n) => ['<path d="M9 19.5l-1 2"/>', '<path d="M13 19.5l-1 2"/>', '<path d="M17 19.5l-1 2"/>'].slice(0, n).join('');
const WEATHER = {
  sunny: SUN,
  'clear-night': MOON,
  partlycloudy: '<path d="M8.5 3.5v1.3M3.5 8.5h1.3M5 5l.9.9M12 5l-.9.9"/><path d="M5.6 11.3A3.5 3.5 0 0 1 11.7 7"/>' +
    `<path d="M9 20h8.5a3.3 3.3 0 0 0 .4-6.57A4.8 4.8 0 0 0 9.3 12 4 4 0 0 0 9 20z"/>`,
  cloudy: `<path d="${CLOUD}"/>`,
  fog: '<path d="M4 9h16M6 13h12M4 17h16"/>',
  rainy: `<path d="${SMALL_CLOUD}"/>${rainLines(2)}`,
  pouring: `<path d="${SMALL_CLOUD}"/>${rainLines(3)}`,
  snowy: `<path d="${SMALL_CLOUD}"/><path d="M9 20h.01M12 21h.01M15 20h.01"/>`,
  'snowy-rainy': `<path d="${SMALL_CLOUD}"/><path d="M9 19.5l-1 2"/><path d="M13 20.5h.01M16 20h.01"/>`,
  hail: `<path d="${SMALL_CLOUD}"/><circle cx="9.5" cy="20" r=".8"/><circle cx="13.5" cy="20.5" r=".8"/>`,
  lightning: `<path d="${SMALL_CLOUD}"/><path d="M12.5 16l-2 3.5h3l-2 3"/>`,
  'lightning-rainy': `<path d="${SMALL_CLOUD}"/><path d="M12.5 16l-2 3.5h3l-2 3"/><path d="M8 19l-.8 1.6M17 19l-.8 1.6"/>`,
  windy: '<path d="M3 9h11a3 3 0 1 0-3-3"/><path d="M3 14h15a3 3 0 1 1-3 3"/>',
  'windy-variant': `<path d="M3 9h11a3 3 0 1 0-3-3"/><path d="M3 14h15a3 3 0 1 1-3 3"/>`,
  exceptional: '<path d="M12 3L2.5 20h19z"/><path d="M12 10v4M12 17h.01"/>',
};
const UNKNOWN_WEATHER = `<path d="${CLOUD}" stroke-dasharray="2 2.5"/>`;

export function weather(condition, size = 30) {
  const body = typeof condition === 'string' && Object.prototype.hasOwnProperty.call(WEATHER, condition)
    ? WEATHER[condition]
    : UNKNOWN_WEATHER;
  return wrap(body, size);
}
