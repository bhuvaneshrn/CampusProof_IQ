/**
 * College branding as CSS custom properties.
 *
 * Every brand-coloured element in the portals uses the Tailwind colours `brand`, `brand-strong`, `brand-ink`, `brand-on`
 * and their `brand-accent-*` twins (see index.css), which read these variables. Setting them on <html> re-themes the
 * whole portal; setting them on any element re-themes only that subtree (used for previews and per-college panels).
 *
 * A college picks two colours. The other shades are derived so text stays readable whatever they pick:
 *   strong  hover/pressed shade of the colour
 *   ink     the colour darkened until it reaches 4.5:1 against the app's paper background (used for text and icons)
 *   on      white or near-black, whichever reads better on the colour (text on filled buttons and active menu items)
 */
export type BrandColors = { primaryColor: string; accentColor: string };

export const DEFAULT_PRIMARY = '#F05A28';
export const DEFAULT_ACCENT = '#1F7A4D';
const INK = '#17151B';
const WHITE = '#FFFFFF';
const PAPER = '#F3EFE7';
const HEX = /^#[0-9A-Fa-f]{6}$/;

// The original, hand-tuned shades. Used as-is when a college keeps the default colours, so the default look is unchanged.
const DEFAULT_TOKENS: Record<string, string> = {
  '--brand': DEFAULT_PRIMARY,
  '--brand-strong': '#D94A1A',
  '--brand-ink': '#BF3B0B',
  '--brand-on': WHITE,
  '--brand-accent': DEFAULT_ACCENT,
  '--brand-accent-strong': '#17613C',
  '--brand-accent-ink': DEFAULT_ACCENT,
  '--brand-accent-on': WHITE,
};
export const BRAND_VARIABLES = Object.keys(DEFAULT_TOKENS);

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: number[]): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two hex colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mix(hex: string, toward: string, amount: number): string {
  const a = rgb(hex);
  const b = rgb(toward);
  return toHex(a.map((v, i) => v + (b[i] - v) * amount));
}

/** The colour darkened in small steps until it reaches `ratio` against the paper background. */
function readableOnPaper(hex: string, ratio = 4.5): string {
  let shade = hex;
  for (let step = 1; contrast(shade, PAPER) < ratio && step <= 20; step++) shade = mix(hex, INK, step * 0.05);
  return shade;
}

/** White text unless it falls under 3:1 on the colour (the original orange buttons sit at 3.2:1), then near-black. */
function onColor(hex: string): string {
  return contrast(WHITE, hex) >= 3 || contrast(WHITE, hex) >= contrast(INK, hex) ? WHITE : INK;
}

function tokensFor(prefix: string, hex: string): Record<string, string> {
  return {
    [`--${prefix}`]: hex,
    [`--${prefix}-strong`]: mix(hex, INK, 0.15),
    [`--${prefix}-ink`]: readableOnPaper(hex),
    [`--${prefix}-on`]: onColor(hex),
  };
}

const valid = (hex: string | undefined, fallback: string) => (hex && HEX.test(hex) ? hex.toUpperCase() : fallback);

/** All CSS variables for a college's colours. Defaults (or invalid input) give the platform's original palette. */
export function brandTokens(colors?: Partial<BrandColors> | null): Record<string, string> {
  const primary = valid(colors?.primaryColor, DEFAULT_PRIMARY);
  const accent = valid(colors?.accentColor, DEFAULT_ACCENT);
  return {
    ...(primary === DEFAULT_PRIMARY ? pick(DEFAULT_TOKENS, '--brand') : tokensFor('brand', primary)),
    ...(accent === DEFAULT_ACCENT ? pick(DEFAULT_TOKENS, '--brand-accent') : tokensFor('brand-accent', accent)),
  };
}

function pick(tokens: Record<string, string>, prefix: string) {
  return Object.fromEntries(
    Object.entries(tokens).filter(([k]) => k === prefix || (k.startsWith(prefix + '-') && !k.startsWith(prefix + '-accent'))),
  );
}

/** Apply a college's colours to the whole document (null restores the platform palette). */
export function applyBrandToDocument(colors: Partial<BrandColors> | null) {
  const root = document.documentElement;
  if (!colors) {
    BRAND_VARIABLES.forEach((name) => root.style.removeProperty(name));
    return;
  }
  Object.entries(brandTokens(colors)).forEach(([name, value]) => root.style.setProperty(name, value));
}

/** Readability notes for the Main Admin oversight page and the branding editor. */
export function brandReport(colors: Partial<BrandColors>) {
  const tokens = brandTokens(colors);
  const notes: string[] = [];
  const primaryOn = tokens['--brand-on'];
  if (primaryOn === INK) notes.push('Primary is light, so buttons and the active menu item use dark text.');
  if (tokens['--brand-ink'] !== tokens['--brand']) notes.push('Primary is too light for text on the page background; headings and links use a darker shade of it.');
  if (tokens['--brand-accent-ink'] !== tokens['--brand-accent']) notes.push('Accent is too light for text; status text uses a darker shade of it.');
  return {
    buttonContrast: contrast(primaryOn, tokens['--brand']),
    textContrast: contrast(tokens['--brand-ink'], PAPER),
    accentTextContrast: contrast(tokens['--brand-accent-ink'], PAPER),
    notes,
  };
}

/** Event fired after a branding save so the open portal re-themes without a reload. */
export const BRANDING_EVENT = 'campusproof:branding-saved';
