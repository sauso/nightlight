// The painted bed zone as a pixel mask. Its own module because the motion detector and the put-down rule both
// need it, and the put-down rule sits underneath the alert hold the motion detector imports.

// Analysis frame geometry (lib/motionDetector.js decodes every frame to this size).
export const FW = 320;
export const FH = 180;

// #1374: the least area outside the zone worth measuring: one square of the Bed area grid (32 x 18 squares of 10 x 10
// pixels), so no zone painted there is affected. Only an older hand-drawn box, or a zone set through the API, can
// leave less. With one or two pixels outside, a single flickering pixel read as 50-100% movement in the room: false
// exits and entries, and bed movement that looked like the lights changing.
export const MIN_OUTSIDE_PIXELS = 100;

// detect_zone JSON -> a per-pixel mask over the analysis frame. The zone is a LIST of rectangles
// ({x,y,w,h} in 0..1 frame fractions); a pixel counts if it falls in ANY of them (so overlapping or
// diagonal boxes are handled correctly, each pixel counted once). Returns { mask, zonePixels }: mask
// is a Uint8Array(FW*FH) of 0/1, or null when the whole frame is used (no/degenerate/near-full zone), in which
// case zonePixels is the full frame. A legacy single-object zone still works (treated as one rect).
export function buildZoneMask(camera) {
  let rects = null;
  if (camera.detect_zone) {
    try {
      const z = JSON.parse(camera.detect_zone);
      rects = Array.isArray(z) ? z : [z];
    } catch {
      rects = null;
    }
  }
  rects = (rects || []).filter((r) => r && [r.x, r.y, r.w, r.h].every((v) => typeof v === 'number'));
  if (rects.length === 0) return { mask: null, zonePixels: FW * FH };

  const clamp = (v) => Math.min(1, Math.max(0, v));
  const mask = new Uint8Array(FW * FH);
  let count = 0;
  for (const z of rects) {
    // Round to the NEAREST pixel edge, not outward (floor/ceil). The zone picker paints on a 32x18
    // grid whose cells are exactly 10x10 pixels here, but its fractions are stored rounded, so an
    // edge arrives as 10.0008 rather than 10 — rounding outward turned that into a whole extra row
    // of pixels per rect. Nearest-edge absorbs the rounding and makes a painted zone pixel-exact.
    // For an older hand-drawn box this shifts an edge by at most half a pixel.
    const x0 = Math.round(clamp(z.x) * FW);
    const y0 = Math.round(clamp(z.y) * FH);
    const x1 = Math.min(FW, Math.round(clamp(z.x + z.w) * FW));
    const y1 = Math.min(FH, Math.round(clamp(z.y + z.h) * FH));
    for (let y = y0; y < y1; y++) {
      let idx = y * FW + x0;
      for (let x = x0; x < x1; x++, idx++) {
        if (!mask[idx]) { mask[idx] = 1; count++; }
      }
    }
  }
  if (count < 4) return { mask: null, zonePixels: FW * FH };
  // Too little outside to measure (#1374): such a zone is the whole picture in all but name, so treat it as that.
  if (FW * FH - count < MIN_OUTSIDE_PIXELS) return { mask: null, zonePixels: FW * FH };
  return { mask, zonePixels: count };
}

// True when this zone leaves some frame outside it, which is what the bed-transition tracker needs to record a
// put-down at all (the same test as motionDetector's `zoned`). A raw "is a zone painted" check is not enough: a
// zone over the whole frame, or one too small or unreadable to use, can never produce an into_bed.
export function zoneHasOutside(camera) {
  const { mask, zonePixels } = buildZoneMask(camera);
  return mask !== null && zonePixels < FW * FH;
}
