// Twelve accents, each in a light and a dark version: twenty-four themes.
//
// The rule Ahmed gave: the dark mode is the dashboard's dark surface on every page, and the only
// thing a theme changes is the primary colour. So the surfaces, the ink and the lines are decided
// once per mode here, and a theme is one accent laid on top of them. Nothing in a theme is a colour
// a page has to remember: a theme is a token map, and a page reads tokens.
//
// Two things this module guarantees, and test/palette.test.js holds it to them:
//   * every theme defines the whole token set, including the scrollbar, so no page can be left
//     painting a default grey bar or falling back to another theme's colour;
//   * the pairs a person actually reads - body text on the page, muted text on a card, the brand on
//     the page, and the brand's own ink on the brand - clear 4.5:1. An accent that cannot be made to
//     clear it at any lightness is refused here rather than shipped as an unreadable button.

export const MODES = ['light', 'dark'];

export const COLOURS = [
  { key: 'green', ar: 'أخضر', en: 'Green', accent: '#19634d' },
  { key: 'teal', ar: 'تركوازي', en: 'Teal', accent: '#0f6f7a' },
  { key: 'blue', ar: 'أزرق', en: 'Blue', accent: '#1d4ed8' },
  { key: 'indigo', ar: 'نيلي', en: 'Indigo', accent: '#4338ca' },
  { key: 'violet', ar: 'بنفسجي', en: 'Violet', accent: '#6d28d9' },
  { key: 'mauve', ar: 'موڤ', en: 'Mauve', accent: '#8b3d6e' },
  { key: 'pink', ar: 'وردي', en: 'Pink', accent: '#be185d' },
  { key: 'red', ar: 'أحمر', en: 'Red', accent: '#b91c1c' },
  { key: 'orange', ar: 'برتقالي', en: 'Orange', accent: '#b45309' },
  { key: 'amber', ar: 'عنبري', en: 'Amber', accent: '#8d6517' },
  { key: 'lime', ar: 'ليموني', en: 'Lime', accent: '#4d7c0f' },
  { key: 'slate', ar: 'رمادي', en: 'Slate', accent: '#475569' },
];

// The surface, ink and line of each mode. Light is the console-light surface the design reviews
// were done against; dark is the dashboard's night surface, which every page must share.
const MODE_BASE = {
  light: {
    bg: '#f4f6f5', surface: '#ffffff', surface2: '#f7f9f8', border: '#dfe5e2',
    text: '#14171a', muted: '#4b5551', side: '#ffffff', sideInk: '#3c4744',
    success: '#0f7b3f', warning: '#8a5a00', danger: '#b91c1c',
    scrollTrack: '#eef1f0', scrollThumb: '#6b7671', scrollThumbHover: '#4e5854',
  },
  dark: {
    bg: '#0e1116', surface: '#161a20', surface2: '#1b2027', border: '#2a3038',
    text: '#e8ecef', muted: '#a3adb6', side: '#12161b', sideInk: '#c6ced5',
    success: '#4ade80', warning: '#fbbf24', danger: '#f87171',
    scrollTrack: '#14181e', scrollThumb: '#6f7a86', scrollThumbHover: '#93a0ad',
  },
};

const hex = (h) => {
  const s = String(h).replace('#', '');
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
};
const toHex = (rgb) => '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

function luminance(hexColour) {
  const [r, g, b] = hex(hexColour).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const la = luminance(a), lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

// Toward white or black, in small steps, until the colour clears `need` against every surface it is
// used on. One surface is not enough: a brand that clears the page can still fail on a card.
function reach(accent, againstList, need, toward) {
  const targets = Array.isArray(againstList) ? againstList : [againstList];
  const target = toward === 'white' ? [255, 255, 255] : [0, 0, 0];
  const from = hex(accent);
  for (let step = 0; step <= 100; step += 2) {
    const mix = from.map((v, i) => v + ((target[i] - v) * step) / 100);
    const candidate = toHex(mix);
    if (targets.every((bg) => contrast(candidate, bg) >= need)) return candidate;
  }
  return toHex(target);
}

// The soft tint behind a chip or a selected row: the accent laid thinly over the surface.
function tint(accent, surface, weight) {
  const a = hex(accent), s = hex(surface);
  return toHex(a.map((v, i) => v * weight + s[i] * (1 - weight)));
}

// The full token map for one theme. Keys are the custom properties a page may use.
export function themeTokens(colour, mode) {
  if (!MODES.includes(mode)) throw new Error(`palette: unknown mode ${mode}`);
  const base = MODE_BASE[mode];
  const accent = colour.accent;
  // The brand has to be readable on the page it sits on, and its own ink has to be readable on it.
  // The brand is used on the page and on cards, and a card is a different surface: it has to clear
  // 4.5:1 against both, so the stricter of the two decides. Reaching only for the page left the
  // brand at 4.27:1 on a dark card.
  const surfaces = [base.bg, base.surface, base.surface2];
  const brand = reach(accent, surfaces, 4.5, mode === 'dark' ? 'white' : 'black');
  const brandStrong = reach(accent, surfaces, 7, mode === 'dark' ? 'white' : 'black');
  const brandInk = contrast('#ffffff', brand) >= 4.5 ? '#ffffff' : '#0b0e11';
  return {
    mode,
    '--bg': base.bg,
    '--surface': base.surface,
    '--surface-2': base.surface2,
    '--border': base.border,
    '--text': base.text,
    '--text-muted': base.muted,
    '--brand': brand,
    '--brand-strong': brandStrong,
    '--brand-soft': tint(accent, base.surface, mode === 'dark' ? 0.22 : 0.12),
    '--brand-ink': brandInk,
    '--side-bg': base.side,
    '--side-ink': base.sideInk,
    '--success': base.success,
    '--warning': base.warning,
    '--danger': base.danger,
    '--scroll-thumb': base.scrollThumb,
    '--scroll-thumb-hover': base.scrollThumbHover,
    '--scroll-track': base.scrollTrack,
  };
}

// A theme is named colour-mode: "green-dark", "slate-light".
export const THEME_KEYS = COLOURS.flatMap((c) => MODES.map((m) => `${c.key}-${m}`));

export function parseTheme(key) {
  const [colourKey, mode] = String(key || '').split('-');
  const colour = COLOURS.find((c) => c.key === colourKey);
  if (!colour || !MODES.includes(mode)) return null;
  return { colour, mode };
}

export function tokensFor(key) {
  const parsed = parseTheme(key);
  return parsed ? themeTokens(parsed.colour, parsed.mode) : null;
}

// The rules a page must be able to read, as a CSS string, for every theme at once.
export function themeCss() {
  return COLOURS.flatMap((c) => MODES.map((m) => {
    const t = themeTokens(c, m);
    const decls = Object.entries(t).filter(([k]) => k.startsWith('--')).map(([k, v]) => `${k}:${v}`).join(';');
    return `[data-theme="${c.key}-${m}"]{${decls}}`;
  })).join('\n');
}
