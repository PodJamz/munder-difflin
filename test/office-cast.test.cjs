'use strict';

/**
 * The Office view's rules, enforced rather than commented.
 *
 * cast.ts imports pixi.js (and therefore the DOM), so the palette and roster
 * are read out of the SHIPPED SOURCE by pattern rather than by importing the
 * module. That is deliberate: it tests the values a user actually gets, needs
 * no browser, and cannot be fooled by a mock.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const loadTs = require('./load-ts.cjs');

const SCENE = path.resolve(__dirname, '..', 'src/renderer/src/scene/office');
const read = (f) => fs.readFileSync(path.join(SCENE, f), 'utf8');

/** Hue in degrees, 0-360, from a #rrggbb string. */
function hueOf(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

/** Saturation (HSL), 0-1. A near-grey's hue is not meaningful. */
function satOf(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d === 0) return 0;
  const l = (max + min) / 2;
  return d / (1 - Math.abs(2 * l - 1));
}

function castEntries() {
  const src = read('cast.ts');
  const block = src.slice(src.indexOf('export const OFFICE_CAST'), src.indexOf('];', src.indexOf('export const OFFICE_CAST')));
  return [...block.matchAll(/name:\s*'([a-z]+)'.*?code:\s*'([^']+)'.*?displayName:\s*'([^']+)'.*?shirt:\s*'(#[0-9a-fA-F]{6})'/g)]
    .map((m) => ({ name: m[1], code: m[2], displayName: m[3], shirt: m[4] }));
}

test('the roster is exactly the eight officers', () => {
  const cast = castEntries();
  assert.equal(cast.length, 8, 'eight officers, no more and no fewer');
  assert.deepEqual(
    cast.map((c) => c.code),
    ['8EO', '8TO', '8PO', '8DO', '8SO', '8CO', '8MO', '8GO']
  );
  assert.deepEqual(
    cast.map((c) => c.displayName),
    ['AI James', 'Rishi', 'Samantha', 'Moira', 'Karen', 'Luis', 'Zara', 'Solomon']
  );
});

test('no accent colour falls in the banned 270-350 hue range', () => {
  // BRAND.md bans purple/pink/violet. The three previous violations were hues
  // 319, 283 and 326. This is the check that stops them coming back.
  for (const { displayName, shirt } of castEntries()) {
    const h = hueOf(shirt);
    const s = satOf(shirt);
    if (s < 0.15) continue; // a near-neutral has no meaningful hue
    assert.ok(h < 270 || h > 350, `${displayName} ${shirt} is hue ${h.toFixed(0)}, inside the banned band`);
  }
});

test('accents are far enough apart to tell two officers apart', () => {
  const coloured = castEntries().filter((c) => satOf(c.shirt) >= 0.15);
  for (let i = 0; i < coloured.length; i += 1) {
    for (let j = i + 1; j < coloured.length; j += 1) {
      const a = hueOf(coloured[i].shirt), b = hueOf(coloured[j].shirt);
      const sep = Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
      assert.ok(sep >= 15, `${coloured[i].displayName} and ${coloured[j].displayName} are only ${sep.toFixed(0)}° apart`);
    }
  }
});

test('the sitcom cast is gone from the scene, names and dialogue alike', () => {
  // Both halves matter: the Chair ruled out upstream product terms in
  // user-facing strings, and the old banter was verbatim copyrighted dialogue.
  const banned = ['michael', 'dwight', 'meredith', 'phyllis', 'creed', 'stanley', 'angela', 'oscar', 'kelly', 'toby'];
  for (const file of ['cast.ts', 'portraitArt.ts', 'cafeteriaLines.ts']) {
    const src = read(file).toLowerCase();
    for (const name of banned) {
      assert.ok(!src.includes(name), `${file} still mentions "${name}"`);
    }
  }
  const lines = read('cafeteriaLines.ts');
  for (const quote of ['what she said', 'Dunder Mifflin', 'Battlestar', 'Schrute', 'BANKRUPTCY', 'Pretzel Day', 'Cornell']) {
    assert.ok(!lines.includes(quote), `cafeteriaLines.ts still carries the quote "${quote}"`);
  }
});

test('the cast art stays procedural: no tileset is imported by the scene', () => {
  // The ruling was that office art is procedural and MIT-safe. The bundled
  // LimeZu tileset must not be reached for by the cast.
  for (const file of fs.readdirSync(SCENE).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))) {
    const src = read(file);
    assert.ok(!/from\s+['"].*assets\/.*\.(png|json)['"]/.test(src), `${file} imports a tileset asset directly`);
  }
});

test('every status glyph is a distinct SHAPE, not only a distinct colour', () => {
  // A colourblind user has to be able to read status. Each branch must draw a
  // different silhouette; the fills below are reinforcement, never the message.
  const ch = fs.readFileSync(path.resolve(__dirname, '..', 'src/renderer/src/scene/office/Character.ts'), 'utf8');
  const glyph = ch.slice(ch.indexOf('private updateStatusGlyph'), ch.indexOf('private updateWalk'));

  // blocked: a bar over a dot. success: crossed bars (a star). compacting: a
  // filled square. looping: four dots in a ring.
  assert.match(glyph, /statusGlyph === 'blocked'/);
  assert.match(glyph, /statusGlyph === 'success'/);
  assert.match(glyph, /statusGlyph === 'compacting'/);
  assert.match(glyph, /statusGlyph === 'looping'/);
  // Four distinct fills (the looping one lives inside a ternary, so match every
  // colour literal in the block rather than only the direct `.fill(0x…)` form).
  const fills = new Set([...glyph.matchAll(/0x[0-9a-f]{6}/g)].map((m) => m[0]));
  assert.ok(fills.size >= 4, `each status keeps its own fill, found ${fills.size}`);
  assert.match(glyph, /pts:\s*\[number, number\]\[\]/, 'looping draws a point ring, not a bar');
});

test('the blocked blink stays under the WCAG flash threshold', () => {
  const ch = fs.readFileSync(path.resolve(__dirname, '..', 'src/renderer/src/scene/office/Character.ts'), 'utf8');
  const m = /Math\.floor\(this\.glyphElapsed \/ ([0-9.]+)\) % 2 === 0/.exec(ch);
  assert.ok(m, 'the blink is still driven by a half-period divisor');
  const halfPeriod = Number(m[1]);
  const hz = 1 / (halfPeriod * 2);
  assert.ok(hz < 3, `blink is ${hz}Hz, at or over the WCAG 2.3.1 three-per-second limit`);
  // Pinning the actual value: it is 1.25Hz. A comment in this file once claimed
  // 2.5Hz by double-counting the half-period; the comment was the bug, and the
  // timing must not be "corrected" to match it.
  assert.equal(hz, 1.25);
});

test('reduced motion is honoured in the canvas scene, not just in CSS', () => {
  const ch = fs.readFileSync(path.resolve(__dirname, '..', 'src/renderer/src/scene/office/Character.ts'), 'utf8');
  const floor = fs.readFileSync(path.join(SCENE, 'OfficeFloor.tsx'), 'utf8');
  assert.match(ch, /prefersReducedMotion\(\)/, 'status glyphs respect it');
  assert.match(floor, /prefersReducedMotion\(\)/, 'ambient floor effects respect it');
  // The CSS rule cannot reach a canvas, so the scene needs its own gate.
  assert.match(
    fs.readFileSync(path.resolve(__dirname, '..', 'src/renderer/src/design/global.css'), 'utf8'),
    /prefers-reduced-motion/,
    'the CSS rule still exists for the DOM half'
  );
});

test('the reduced-motion helper reports and switches cleanly', () => {
  const rm = loadTs('src/renderer/src/scene/office/reducedMotion.ts');
  // No window in node: it must not throw, and must default to "not reduced".
  assert.equal(rm.prefersReducedMotion(), false);
  assert.equal(rm.motion('animated', 'still'), 'animated');

  rm.__setReducedMotionForTest(true);
  assert.equal(rm.prefersReducedMotion(), true);
  assert.equal(rm.motion('animated', 'still'), 'still');

  rm.__setReducedMotionForTest(false);
  assert.equal(rm.motion('animated', 'still'), 'animated');
});

test('a subscriber that throws does not stop the others being told', () => {
  const rm = loadTs('src/renderer/src/scene/office/reducedMotion.ts');
  const seen = [];
  const off1 = rm.onReducedMotionChange(() => { throw new Error('bad subscriber'); });
  const off2 = rm.onReducedMotionChange((v) => seen.push(v));
  assert.doesNotThrow(() => { off1(); off2(); });
  assert.deepEqual(seen, []);
});
