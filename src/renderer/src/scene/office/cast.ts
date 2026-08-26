// The Office cast — roster metadata + sprite frames.
//
// Both the static portraits (cards / picker) and the in-scene walking sprites are
// now fully custom-drawn from the same per-character recipes in portraitArt.ts:
// the scene sprite reuses the portrait's exact head/face/clothing and adds legs,
// so an agent on the office floor looks identical to its card. The LimeZu base
// sheets are no longer used for the cast. See assets/ATTRIBUTION.md.

import { Texture } from 'pixi.js';
import { paintPortrait, sceneFrameBufs, SCENE_W, SCENE_H } from './portraitArt';

export type OfficeCharacterName =
  | 'aijames' | 'rishi' | 'samantha' | 'moira'
  | 'karen' | 'luis' | 'zara' | 'solomon';

export interface CastMember {
  name: OfficeCharacterName;
  /** Officer code. Shown with the name so a seat is identifiable at a glance. */
  code: string;
  displayName: string;
  /** Signature accent color (hex) — used for the in-scene selection glow. */
  shirt: string;
  /** Blurb shown when this character is picked / has no description yet. */
  blurb: string;
}

/**
 * The eight officers, in board order.
 *
 * ─── Accent colours ─────────────────────────────────────────────────────────
 *
 * BRAND.md bans hues 270-350. Every accent below sits in 0-269, and that is
 * enforced by a test rather than by trusting this comment (see
 * test/office-cast.test.cjs), because a palette rule nobody checks is a palette
 * rule that drifts. The three previous violations (hues 319, 283 and 326) were
 * all on cast that this change removes, so they resolve with it.
 *
 * They are also spread across the wheel on purpose: two officers whose accents
 * differ only slightly are two officers a glance cannot tell apart, which is
 * the entire job of the accent. Solomon is near-neutral rather than a ninth
 * hue, which suits governance and buys separation for the other seven.
 */
export const OFFICE_CAST: CastMember[] = [
  { name: 'aijames',  code: '8EO', displayName: 'AI James', shirt: '#3d6fb5', blurb: 'Executive Officer' },
  { name: 'rishi',    code: '8TO', displayName: 'Rishi',    shirt: '#2f8f8a', blurb: 'Technology Officer' },
  { name: 'samantha', code: '8PO', displayName: 'Samantha', shirt: '#c8873a', blurb: 'Product Officer' },
  { name: 'moira',    code: '8DO', displayName: 'Moira',    shirt: '#c2544e', blurb: 'Design Officer' },
  { name: 'karen',    code: '8SO', displayName: 'Karen',    shirt: '#4a4f9e', blurb: 'Security Officer' },
  { name: 'luis',     code: '8CO', displayName: 'Luis',     shirt: '#4f9e56', blurb: 'Ecosystem Officer' },
  { name: 'zara',     code: '8MO', displayName: 'Zara',     shirt: '#8fae3c', blurb: 'Marketing Officer' },
  { name: 'solomon',  code: '8GO', displayName: 'Solomon',  shirt: '#7a7a86', blurb: 'Governance Officer' },
];

export const CAST_BY_NAME: Record<OfficeCharacterName, CastMember> =
  Object.fromEntries(OFFICE_CAST.map((c) => [c.name, c])) as Record<OfficeCharacterName, CastMember>;

export const DEFAULT_CHARACTER: OfficeCharacterName = 'aijames';

/**
 * Resolve a free-text agent name or officer code to a cast member.
 *
 * Returns null rather than a default when nothing matches. A seat labelled with
 * the wrong officer is worse than a seat labelled with none, and the caller is
 * the only place that knows whether a fallback is honest.
 */
export function castForAgent(agentName: string | undefined): CastMember | null {
  const key = (agentName ?? '').toLowerCase();
  if (!key.trim()) return null;
  return (
    OFFICE_CAST.find((c) => key.includes(c.code.toLowerCase()))
    ?? OFFICE_CAST.find((c) => key.includes(c.name))
    ?? null
  );
}

export function hexToNumber(hex: string): number {
  return parseInt(hex.replace('#', ''), 16);
}

// ─── scene frames ────────────────────────────────────────────────────────────
const frameCache = new Map<OfficeCharacterName, Texture[][]>();

function bufToTexture(buf: Uint8ClampedArray): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = SCENE_W; canvas.height = SCENE_H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(SCENE_W, SCENE_H);
  img.data.set(buf);
  ctx.putImageData(img, 0, 0);
  const tex = Texture.from(canvas);
  tex.source.scaleMode = 'nearest';
  return tex;
}

/**
 * Frame grid CharacterSprite expects: 3 rows (down, up, right) × 7 frames
 * [walk1, walk2, walk3, type1, type2, read1, read2]. We provide a front view
 * (down — and reused for the side row, so left/right walkers still show a face)
 * and a back view (up — agents seated facing their desk show their back). The
 * three walk frames are stand / step-left / step-right.
 */
export async function getCastFrames(name: OfficeCharacterName): Promise<Texture[][]> {
  const cached = frameCache.get(name);
  if (cached) return cached;
  const { front, back } = sceneFrameBufs(name);
  const toRow = (bufs: Uint8ClampedArray[]): Texture[] => {
    const [stand, stepL, stepR] = bufs.map(bufToTexture);
    return [stand, stepL, stepR, stand, stand, stand, stand];
  };
  const frontRow = toRow(front);
  const frames: Texture[][] = [frontRow, toRow(back), frontRow]; // down, up, right
  frameCache.set(name, frames);
  return frames;
}

/**
 * Paint a character's static portrait for cards / the picker (delegates to the
 * custom procedural composer in portraitArt.ts).
 */
export async function paintCastPortrait(
  ctx: CanvasRenderingContext2D,
  name: OfficeCharacterName,
  scale = 2,
): Promise<void> {
  paintPortrait(ctx, name, scale);
}
