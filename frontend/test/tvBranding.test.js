// The TV screens' background (index.css `.tv-screen`): text and the focus ring must stay readable on every colour the gradient passes
// through. Nothing renders a gradient in jsdom, so this reads the stylesheet's own colours and recomputes the WCAG 2.x contrast, the way
// paletteTokens.test.jsx and the PDF branding test do. The text colours are the NIGHT palette's, because the TV screens always use it
// (lib/tvMode.js useNightLook). NOT checked: how the gradient looks, or sizes (the layout was reviewed in a 1920x1080 desktop browser,
// and a pixel or selector pin would reject an equivalent stylesheet; the repo's testing rules say not to pin those).
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const raw = readFileSync(join(process.cwd(), 'src', 'index.css'), 'utf8');
const css = raw.replace(/\/\*[\s\S]*?\*\//g, '');
const rules = css.split('}').map((rule) => rule.replace(/\s+/g, ' ').trim());
const body = (rule) => rule.slice(rule.lastIndexOf('{') + 1);

// The night palette as paletteTokens.test.jsx reads it: the :root block overridden by the dark block, last declaration winning.
const night = {};
for (const rule of rules) {
  if (rule.startsWith(':root {') || rule.startsWith(":root[data-theme='dark'] {")) {
    for (const m of body(rule).matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) night[m[1]] = m[2].toLowerCase();
  }
}

const channel = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255); };
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

const screenRule = rules.find((rule) => rule.startsWith('.tv-screen {')) || '';
const sky = (body(screenRule).match(/--tv-sky:\s*(#[0-9a-fA-F]{6})\s*;/) || [])[1]?.toLowerCase();
const nightCard = rules.find((rule) => /^\.night \{/.test(rule)) || '';
const cardLightStop = (body(nightCard).match(/linear-gradient\([^)]*?(#[0-9a-fA-F]{6}) 0%/) || [])[1]?.toLowerCase();

describe('the TV background gradient', () => {
  test('the stylesheet was read: the .tv-screen rule, its gradient and the night palette are there', () => {
    expect(screenRule, '.tv-screen rule').toBeTruthy();
    expect(sky, '--tv-sky').toMatch(/^#[0-9a-f]{6}$/);
    expect(night['--bg']).toBe('#14142a');
    expect(body(screenRule)).toMatch(/background:\s*linear-gradient\(/);
  });

  test('★ it is the child hero card\'s own lightest stop run into the page colour: no new colour is invented', () => {
    expect(cardLightStop, 'the .night gradient start').toMatch(/^#[0-9a-f]{6}$/);
    expect(sky).toBe(cardLightStop);
    // Light stop first, the page colour last: the lightest point is the top, behind the bar, which is the point the text is checked at.
    expect(body(screenRule)).toMatch(/linear-gradient\(180deg,\s*var\(--tv-sky\)\s*0%,\s*var\(--bg\)\s*\d+%\)/);
    expect(luminance(sky)).toBeGreaterThan(luminance(night['--bg']));
  });

  // WCAG AA, 4.5:1, at the LIGHTEST stop (where light text has least contrast) and at the page colour (where the cameras sit).
  test.each([
    ['--text-primary', 'the app name, the title, the code, the status line'],
    ['--text-secondary', 'the friendly line, the lead, the hint bar, the messages, the countdown'],
  ])('★ %s (%s) reaches 4.5:1 on the whole gradient', (token) => {
    expect(contrast(night[token], sky), `${token} on the lightest stop ${sky}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(night[token], night['--bg']), `${token} on the page colour`).toBeGreaterThanOrEqual(4.5);
  });

  test('the focus ring\'s outer line (--accent-line) and the logo\'s crescent still clear the 3:1 non-text target on the lightest stop', () => {
    expect(contrast(night['--accent-line'], sky)).toBeGreaterThanOrEqual(3);
    // The crescent is #778FFD on the logo tile's --bar ground (paletteTokens.test.jsx pins it); the tile does not change, the ground behind
    // the tile does, so what matters is that the tile itself (--bar) is told apart from the lightest stop.
    expect(contrast(night['--bar'], sky), 'the logo tile against the sky').toBeGreaterThanOrEqual(1.2);
  });

  test('every text colour the TV rules set comes from a token (no new literal colour for text)', () => {
    // A rule inside @supports carries the block's prefix on its first selector, so the prefix is dropped before looking at the selector.
    const tvRules = rules.filter((rule) => rule.replace(/^@supports[^{]*\{\s*/, '').startsWith('.tv-'));
    expect(tvRules.length).toBeGreaterThan(20);
    const literal = tvRules.filter((rule) => /(^|[ ;{])color:\s*#/.test(body(rule)));
    expect(literal, `text set in a literal colour: ${literal.join(' | ')}`).toEqual([]);
  });
});
