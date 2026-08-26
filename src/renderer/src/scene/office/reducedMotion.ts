/**
 * `prefers-reduced-motion` for the Pixi office scene.
 *
 * The app already honours the setting in CSS (design/global.css zeroes every
 * animation and transition duration). That rule cannot reach this scene: the
 * floor is drawn into a canvas by a Pixi ticker, so the browser has nothing to
 * zero. Every blink, pulse, sparkle, drip and steam puff on the floor kept
 * running for a user who had explicitly asked the machine to stop moving.
 *
 * For a vestibular or photosensitive user the office is the most motion-dense
 * surface in the product, so this is not decoration.
 *
 * ─── What reduced motion means here ─────────────────────────────────────────
 *
 * It is NOT "hide the information". A status still has to be readable, so a
 * glyph that blinked is drawn solid and a glyph that pulsed is drawn at a fixed
 * mid size. The user loses the animation, never the meaning.
 *
 * Agents still change seats and still walk, because that is the scene's actual
 * content rather than ambient decoration. What stops is the idle motion nobody
 * asked for: blinking, pulsing, sparkling, steam, drips, flicker.
 */

/** The media query, resolved once and kept live. */
let query: MediaQueryList | null = null;
let current = false;
const listeners = new Set<(reduced: boolean) => void>();

function ensureQuery(): void {
  if (query || typeof window === 'undefined' || !window.matchMedia) return;
  query = window.matchMedia('(prefers-reduced-motion: reduce)');
  current = query.matches;
  const onChange = (e: MediaQueryListEvent): void => {
    current = e.matches;
    for (const fn of listeners) {
      // One listener throwing must not stop the others being told.
      try { fn(current); } catch { /* a subscriber's problem, not ours */ }
    }
  };
  // addEventListener is the modern form; older WebKit only has addListener.
  if (typeof query.addEventListener === 'function') query.addEventListener('change', onChange);
  else if (typeof (query as unknown as { addListener?: unknown }).addListener === 'function') {
    (query as unknown as { addListener: (cb: (e: MediaQueryListEvent) => void) => void }).addListener(onChange);
  }
}

/**
 * True when the user has asked for reduced motion.
 *
 * Safe to call every frame: after the first call this is a boolean read, not a
 * media-query evaluation.
 */
export function prefersReducedMotion(): boolean {
  ensureQuery();
  return current;
}

/** Subscribe to changes. Returns an unsubscribe function. */
export function onReducedMotionChange(fn: (reduced: boolean) => void): () => void {
  ensureQuery();
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/**
 * Pick between an animated value and a still one.
 *
 * Written as a helper so a call site reads as a single expression and cannot
 * accidentally evaluate the animated maths anyway (both arms are values, so
 * keep the expensive one cheap or pass a thunk via `stillOr`).
 */
export function motion<T>(animated: T, still: T): T {
  return prefersReducedMotion() ? still : animated;
}

/** Test seam: force a value, or pass null to fall back to the real query. */
export function __setReducedMotionForTest(value: boolean | null): void {
  ensureQuery();
  if (value === null) {
    current = query ? query.matches : false;
    return;
  }
  current = value;
}
