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
    // The soft grounds a status pill or a notice paints behind its own ink. They are surfaces like
    // any other: the brand is used as a link inside them, so the brand has to clear them too.
    okSoft: '#e5f3f7', warnSoft: '#fbf2e2', badSoft: '#fbeceb', infoSoft: '#eaf0fd',
    scrollTrack: '#eef1f0', scrollThumb: '#6b7671', scrollThumbHover: '#4e5854',
  },
  dark: {
    bg: '#0e1116', surface: '#161a20', surface2: '#1b2027', border: '#2a3038',
    text: '#e8ecef', muted: '#a3adb6', side: '#12161b', sideInk: '#c6ced5',
    success: '#4ade80', warning: '#fbbf24', danger: '#f87171',
    okSoft: '#0b2b33', warnSoft: '#2b2213', badSoft: '#2c1717', infoSoft: '#131f36',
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
export function themeTokens(colour, mode, extraSurfaces = []) {
  if (!MODES.includes(mode)) throw new Error(`palette: unknown mode ${mode}`);
  const base = MODE_BASE[mode];
  const accent = colour.accent;
  // The brand has to be readable on the page it sits on, and its own ink has to be readable on it.
  // The brand is used on the page and on cards, and a card is a different surface: it has to clear
  // 4.5:1 against both, so the stricter of the two decides. Reaching only for the page left the
  // brand at 4.27:1 on a dark card.
  const surfaces = [base.bg, base.surface, base.surface2,
    base.okSoft, base.warnSoft, base.badSoft, base.infoSoft, ...extraSurfaces].filter(Boolean);
  const brand = reach(accent, surfaces, 4.5, mode === 'dark' ? 'white' : 'black');
  const brandStrong = reach(accent, surfaces, 7, mode === 'dark' ? 'white' : 'black');
  const brandInk = contrast('#ffffff', brand) >= 4.5 ? '#ffffff' : '#0b0e11';
  // The soft tint is a background under the brand itself (a selected row, an active tab), so it has
  // to keep the brand readable on it. The tint is thinned toward the surface until it does: violet's
  // first tint left its own label at 4.38:1.
  let softWeight = mode === 'dark' ? 0.22 : 0.12;
  let brandSoft = tint(accent, base.surface, softWeight);
  // The tint also carries the warning ink in a notice, and that ink was left at 4.36:1 on it.
  const readableOnTint = (t) => contrast(brand, t) >= 4.5 && contrast(base.warning, t) >= 4.5;
  while (!readableOnTint(brandSoft) && softWeight > 0.02) {
    softWeight -= 0.01;
    brandSoft = tint(accent, base.surface, softWeight);
  }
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
    '--brand-soft': brandSoft,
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

// A theme is the app's own token set with the primary family replaced. Building it by copying a
// shipping theme and overriding the accent means every token the stylesheet reads exists in all
// twenty-four - the first attempt emitted only the twelve tokens this file knew about, and every
// page that painted with --ink on a --bg the theme had darkened came out at 1.11:1.
const ACCENT_FAMILY = ['--brand', '--brand-strong', '--brand-deep', '--brand-ink', '--brand-soft',
  '--green', '--green-deep', '--green-soft', '--green-tint', '--c-brand', '--c-brand-deep',
  '--c-brand-ink', '--c-brand-soft', '--c-link', '--ring', '--ring-soft',
  '--side-active-ink', '--side-active-bg'];

const SOFT_TOKENS = ['--ok-soft', '--warn-soft', '--bad-soft', '--info-soft',
  '--c-ok-bg', '--c-warn-bg', '--c-error-bg', '--c-tip-bg'];

export function buildTheme(base, accent, mode) {
  // Every soft ground this stylesheet actually paints, so the brand is measured against the pages
  // that exist rather than the three surfaces this file knows about. A stylesheet states its own
  // pinks and blues; the brand has to read on those too.
  // Only the soft grounds that belong to this mode. A stylesheet states a dark chip as well as a
  // pale one - the tooltip background is #102823 even in the light theme - and measuring the brand
  // against a ground of the other mode pushes it all the way to black or white: every light theme
  // came out with a black accent until this filter was here.
  const softs = SOFT_TOKENS.map((k) => base[k])
    .filter((v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v))
    .filter((v) => (mode === 'dark' ? luminance(v) < 0.4 : luminance(v) > 0.4));
  const t = themeTokens(accent, mode, softs);
  // The brand tint is thinned again if any status ink this stylesheet uses cannot be read on it:
  // the warning amber sat at 4.36:1 on it in every light theme. Thinning the tint moves it toward
  // the surface, which is the direction both the brand and the status inks need.
  {
    const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
    const inks = ['--warn', '--c-warn', '--ok', '--c-ok', '--bad', '--c-error', '--brand', '--ink']
      .map((k) => base[k]).filter(isHex);
    let weight = mode === 'dark' ? 0.22 : 0.12;
    let soft = t['--brand-soft'];
    // `accent` is the colour entry, not the hex inside it. Thinning the tint with the entry handed
    // a hex parser an object, and every channel it could not read came out as NaN: the soft tokens
    // shipped as "#NaNe4fd" in the stylesheet, so a selected row, an active tab and a ghost button's
    // hover painted nothing at all. Only themes whose first tint failed an ink test reached this
    // line, which is why the tokens looked fine in the file and broken on the page.
    const accentHex = accent && accent.accent ? accent.accent : accent;
    while (weight > 0.02 && inks.some((ink) => contrast(ink, soft) < 4.5)) {
      weight -= 0.01;
      soft = tint(accentHex, MODE_BASE[mode].surface, weight);
    }
    t['--brand-soft'] = soft;
  }
  // A brand that reached pure black or pure white never cleared the surfaces it was measured
  // against: it gave up. That is a theme with no colour in it, and it shipped once - every light
  // theme drew a black button. It throws here instead.
  if (/^#(000000|ffffff)$/i.test(t['--brand'])) {
    throw new Error(`palette: ${accent.key}-${mode} could not keep its accent readable on every surface`);
  }
  const out = { ...base };
  const set = (k, v) => { out[k] = v; };
  for (const k of ACCENT_FAMILY) {
    if (k in base || k.startsWith('--brand') || k.startsWith('--green') || k.startsWith('--c-brand')) {
      // A token the base theme does not have is not invented: only the ones it paints with move.
    }
  }
  const put = (k, v) => { if (k in base) set(k, v); };
  // The brand family is set whether or not the base defines it: a page that only knows --green
  // still needs --brand to exist, or the mapping that points --green at it resolves to nothing.
  set('--brand', t['--brand']);
  set('--brand-strong', t['--brand-strong']);
  set('--brand-deep', t['--brand-strong']);
  set('--brand-ink', t['--brand-ink']);
  set('--brand-soft', t['--brand-soft']);
  put('--green', t['--brand']);
  put('--c-brand', t['--brand']);
  put('--brand-deep', t['--brand-strong']);
  put('--green-deep', t['--brand-strong']);
  put('--c-brand-deep', t['--brand-strong']);
  put('--brand-ink', t['--brand-ink']);
  put('--c-brand-ink', t['--brand-ink']);
  put('--brand-soft', t['--brand-soft']);
  put('--c-brand-soft', t['--brand-soft']);
  put('--green-soft', t['--brand-soft']);
  put('--green-tint', t['--brand-soft']);
  put('--c-link', t['--brand']);
  put('--ring', t['--brand']);
  put('--ring-soft', t['--brand-soft']);
  put('--side-active-ink', t['--brand']);
  put('--side-active-bg', t['--brand-soft']);
  // The surfaces and the ink are set outright, not only copied: the sheet names them in more than
  // one place (--bg on the body, --card on a panel, --c-surface inside a component) and a theme that
  // left any of them undefined let a page fall back to a colour from another mode.
  set('--bg', t['--bg']);
  set('--body', t['--bg']);
  set('--paper', t['--bg']);
  // The component library names the page --c-bg, and the app shell paints the body with it. It was
  // the one surface token this file did not set, so every generated theme kept console-light's
  // paper under it while the brand was tuned for the mode's own page: orange on that paper measured
  // 4.05:1 and amber 4.23:1, both under the floor the rest of the file guarantees.
  set('--c-bg', t['--bg']);
  set('--surface', t['--surface']);
  set('--surface-2', t['--surface-2']);
  set('--card', t['--surface']);
  set('--ink', t['--text']);
  set('--ink-2', t['--text']);
  set('--muted', t['--text-muted']);
  set('--line', t['--border']);
  set('--line-strong', t['--border']);
  set('--c-surface', t['--surface']);
  set('--c-surface-2', t['--surface-2']);
  set('--c-ink', t['--text']);
  set('--c-muted', t['--text-muted']);
  set('--c-border', t['--border']);
  set('--side-bg', t['--side-bg']);
  set('--side-ink', t['--side-ink']);
  set('--side-line', t['--border']);
  set('--side-strong', t['--text']);
  set('--ok', t['--success']);
  set('--warn', t['--warning']);
  set('--bad', t['--danger']);
  set('--danger', t['--danger']);
  set('--c-ok', t['--success']);
  set('--c-warn', t['--warning']);
  set('--c-error', t['--danger']);
  // The scrollbar is the one family this file owns outright.
  set('--scroll-thumb', t['--scroll-thumb']);
  set('--scroll-thumb-hover', t['--scroll-thumb-hover']);
  set('--scroll-track', t['--scroll-track']);
  return out;
}

// Parse a theme out of the stylesheet, so a generated theme starts from what the app ships. A theme
// is defined in more than one rule - :root carries the shared tokens and the theme block adds the
// rest - so every matching rule is merged. Reading only the first one left --bg and --paper out of
// the generated themes, and the pages that paint on them came out on whatever the fallback was.
export function parseBlock(css, selector) {
  const out = {};
  // Comments go first: a block that explains itself in a comment used to glue the comment's own
  // text onto the next declaration's name, so the token the comment mentioned was never found.
  css = String(css).replace(/\/\*[\s\S]*?\*\//g, '');
  const re = new RegExp(`(?:^|\\})[^{}]*?${selector.startsWith(':') ? selector : `\\[data-theme="${selector}"\\]`}\\{([^}]*)\\}`, 'g');
  let m;
  let found = false;
  while ((m = re.exec(css))) {
    found = true;
    for (const decl of m[1].split(';')) {
      const i = decl.indexOf(':');
      if (i < 0) continue;
      const k = decl.slice(0, i).trim();
      if (k.startsWith('--')) out[k] = decl.slice(i + 1).trim();
    }
  }
  return found ? out : null;
}

// The base a generated theme starts from: everything :root defines, then the mode's own block.
export function baseFor(css, selector) {
  const root = parseBlock(css, ':root') || {};
  const own = parseBlock(css, selector) || {};
  return { ...root, ...own };
}

export function themeCssFrom(css) {
  const light = baseFor(css, 'console-light');
  const dark = baseFor(css, 'console');
  if (!light || !dark) throw new Error('palette: the base themes are not in the stylesheet');
  return COLOURS.flatMap((c) => MODES.map((m) => {
    const t = buildTheme(m === 'light' ? light : dark, c, m);
    const decls = Object.entries(t).map(([k, v]) => `${k}:${v}`).join(';');
    return `[data-theme="${c.key}-${m}"]{${decls}}`;
  })).join('\n');
}

// Themes built from a single base block: a page whose stylesheet defines one palette (the public
// site, the customer portal) still gets all twenty-four, with the surfaces and ink set outright by
// themeTokens and the rest inherited from that palette.
export function themeCssFromBase(base) {
  if (!base) throw new Error('palette: the base block was not found');
  return COLOURS.flatMap((c) => MODES.map((m) => {
    const t = buildTheme(base, c, m);
    const decls = Object.entries(t).map(([k, v]) => `${k}:${v}`).join(';');
    return `[data-theme="${c.key}-${m}"]{${decls}}`;
  })).join('\n');
}
