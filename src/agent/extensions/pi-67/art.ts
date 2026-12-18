/**
 * pi-67 braille art: a hand holding a big digit ("6" on the left panel, "7" on
 * the right panel), bobbing up and down. Pure geometry: no Pi imports, no ANSI.
 *
 * Canvas: `WIDTH * 2 x HEIGHT * 4` braille dots (52 x 80). A cell holds 2 x 4
 * dots and is twice as tall as wide, so one dot is square on screen: draw in
 * dots and a circle stays a circle.
 *
 * Every dot records a *logical* layer (`Tone`); the host maps it to a theme
 * color, so the digit, the hand and the sleeve stay distinguishable silhouettes
 * in color as well as in shape:
 *   digit  — the big 6/7 (accent, bold)
 *   hand   — palm, fingers, thumb (text/paper color)
 *   sleeve — cuff + forearm running off the bottom edge (muted)
 *
 * Draw order (the skill's recipe, pixels -> braille dots):
 *   1. sleeve behind (always runs to the bottom edge so the arm never floats)
 *   2. digit (behind the hand: the hand holds it)
 *   3. palm + wrist (halo clears the digit/sleeve where the hand meets them)
 *   4. fingers, one by one, each with a separation halo: the halo is the only
 *      thing that keeps four adjacent fingers from fusing into a mitten
 *   5. thumb (halo + fill, in front of the palm and the digit)
 *   6. details live in negative space: knuckle creases and nail beds are
 *      *cleared* out of the filled finger, so they read as anatomy instead of
 *      vanishing ink-on-ink
 *
 * The frame is a pure function of `tick`: the bob is a sine of the tick, no
 * `Date.now()` / `Math.random()` / accumulated state, so the preview harness
 * reproduces every frame.
 */

export type Side = "left" | "right";
/** `anti`: left rises while right falls (the "6-7" scale tilt). `sync`: both together. */
export type Phase = "anti" | "sync";
export type Tone = "digit" | "hand" | "sleeve";

export const WIDTH = 26;
export const HEIGHT = 20;

const DOT_W = WIDTH * 2;
const DOT_H = HEIGHT * 4;

/** Bob amplitude in dots (4 dots = one cell row) and period in ticks. */
const BOB_DOTS = 5;
const BOB_PERIOD = 16;

type Point = readonly [number, number];

// ── braille cell geometry ──────────────────────────────────────────────────
/** `[dx, dy, bit]` inside one cell; dot (0,0) is the top-left of the glyph. */
const DOTS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0x01],
  [0, 1, 0x02],
  [0, 2, 0x04],
  [0, 3, 0x40],
  [1, 0, 0x08],
  [1, 1, 0x10],
  [1, 2, 0x20],
  [1, 3, 0x80],
];

const TONES: readonly Tone[] = ["digit", "hand", "sleeve"];
const TONE_ID: Readonly<Record<Tone, number>> = { digit: 0, hand: 1, sleeve: 2 };
const EMPTY = 255;

/** 4x4 Bayer thresholds in (0, 1) for the halftone shading. */
const BAYER4: ReadonlyArray<number> = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(
  (v) => (v + 0.5) / 16,
);

/** Signed distance helpers, all in dot space. */
function sdCapsule(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  ra: number,
  rb = ra,
): number {
  const pax = x - ax;
  const pay = y - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / Math.max(1e-6, bax * bax + bay * bay)));
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  return Math.hypot(dx, dy) - (ra + (rb - ra) * h);
}

/** Ellipse as a scaled circle: conservative enough for filling silhouettes. */
function sdEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): number {
  const nx = (x - cx) / rx;
  const ny = (y - cy) / ry;
  return (Math.hypot(nx, ny) - 1) * Math.min(rx, ry);
}

/** Shortest distance to a stroked polyline with rounded caps and tapering radii. */
function sdPath(x: number, y: number, points: ReadonlyArray<Point>, radii: ReadonlyArray<number>): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const d = sdCapsule(x, y, a[0], a[1], b[0], b[1], radii[i - 1]!, radii[i]!);
    if (d < best) best = d;
  }
  return best;
}

/** Partial ring (arc) stroked with round caps: ring distance inside the angle
 * range, endpoint distance outside it. Angles in radians, screen y down. */
function sdArc(
  x: number,
  y: number,
  cx: number,
  cy: number,
  r: number,
  half: number,
  from: number,
  to: number,
): number {
  const dx = x - cx;
  const dy = y - cy;
  const a = Math.atan2(dy, dx);
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  let inRange = false;
  for (let k = -2; k <= 2; k += 1) {
    const shifted = a + k * Math.PI * 2;
    if (shifted >= lo && shifted <= hi) {
      inRange = true;
      break;
    }
  }
  if (inRange) return Math.abs(Math.hypot(dx, dy) - r) - half;
  const ex0 = cx + Math.cos(from) * r;
  const ey0 = cy + Math.sin(from) * r;
  const ex1 = cx + Math.cos(to) * r;
  const ey1 = cy + Math.sin(to) * r;
  return Math.min(Math.hypot(x - ex0, y - ey0), Math.hypot(x - ex1, y - ey1)) - half;
}

class Canvas {
  private readonly cells = new Uint8Array(WIDTH * HEIGHT);
  private readonly dotLayer = new Uint8Array(DOT_W * DOT_H).fill(EMPTY);
  private offCanvas = 0;

  get clipped(): number {
    return this.offCanvas;
  }

  private paint(px: number, py: number, on: boolean, tone: Tone): void {
    const cx = Math.round(px);
    const cy = Math.round(py);
    if (cx < 0 || cx >= DOT_W || cy < 0 || cy >= DOT_H) {
      this.offCanvas += 1;
      return;
    }
    const cell = Math.floor(cy / 4) * WIDTH + Math.floor(cx / 2);
    let bit = 0;
    for (const [dx, dy, b] of DOTS) {
      if (dx === cx % 2 && dy === cy % 4) bit = b;
    }
    const index = cy * DOT_W + cx;
    if (on) {
      this.cells[cell]! |= bit;
      this.dotLayer[index] = TONE_ID[tone];
    } else {
      this.cells[cell]! &= ~bit;
      this.dotLayer[index] = EMPTY;
    }
  }

  /** Fill every dot where `sd(x, y) <= 0`. */
  fill(sd: (x: number, y: number) => number, tone: Tone): void {
    for (let y = 0; y < DOT_H; y += 1) {
      for (let x = 0; x < DOT_W; x += 1) {
        if (sd(x, y) <= 0) this.paint(x, y, true, tone);
      }
    }
  }

  /** Clear every dot where `sd(x, y) <= 0` (negative-space detail / halo). */
  cut(sd: (x: number, y: number) => number): void {
    for (let y = 0; y < DOT_H; y += 1) {
      for (let x = 0; x < DOT_W; x += 1) {
        if (sd(x, y) <= 0) this.paint(x, y, false, "hand");
      }
    }
  }

  /** Halo (clear) then fill: the separation rule that keeps shapes readable. */
  solid(sd: (x: number, y: number) => number, tone: Tone, halo = 1.6): void {
    if (halo > 0) this.cut((x, y) => sd(x, y) - halo);
    this.fill(sd, tone);
  }

  /**
   * Engraving-style halftone shadow: inside the shape `sd <= 0`, clear dots
   * near the rim that faces away from the (fixed, upper-left) light, with an
   * ordered 4x4 Bayer threshold. This is what makes fingers read as round
   * instead of as flat bars: the rim on the shadow side dissolves into a
   * dot-density ramp while the lit side stays solid.
   */
  shade(sd: (x: number, y: number) => number, strength = 0.6, depth = 2.6): void {
    for (let y = 0; y < DOT_H; y += 1) {
      for (let x = 0; x < DOT_W; x += 1) {
        const d = sd(x, y);
        if (d > 0 || d < -depth) continue;
        const gx = sd(x + 1, y) - sd(x - 1, y);
        const gy = sd(x, y + 1) - sd(x, y - 1);
        const gl = Math.hypot(gx, gy) || 1;
        // Shadow normal: right and down. Light comes from the upper left.
        const shadow = (gx / gl) * 0.62 + (gy / gl) * 0.78;
        if (shadow <= 0.2) continue;
        const density = strength * shadow * (1 + d / depth);
        if (BAYER4[(y % 4) * 4 + (x % 4)]! < density) this.paint(x, y, false, "hand");
      }
    }
  }

  render(): { lines: string[]; tones: Tone[][] } {
    const lines: string[] = [];
    const tones: Tone[][] = [];
    for (let row = 0; row < HEIGHT; row += 1) {
      let line = "";
      const rowTones: Tone[] = [];
      for (let col = 0; col < WIDTH; col += 1) {
        const mask = this.cells[row * WIDTH + col] ?? 0;
        if (mask === 0) {
          line += " ";
          rowTones.push("hand");
          continue;
        }
        line += String.fromCodePoint(0x2800 + mask);
        let best = 0;
        let bestCount = -1;
        for (let t = 0; t < TONES.length; t += 1) {
          let count = 0;
          for (const [dx, dy, bit] of DOTS) {
            if ((mask & bit) === 0) continue;
            const index = (row * 4 + dy) * DOT_W + (col * 2 + dx);
            if (this.dotLayer[index] === t) count += 1;
          }
          if (count > bestCount) {
            bestCount = count;
            best = t;
          }
        }
        rowTones.push(TONES[best] ?? "hand");
      }
      const trimmed = line.replace(/\s+$/, "");
      lines.push(trimmed);
      rowTones.length = trimmed.length;
      tones.push(rowTones);
    }
    return { lines, tones };
  }
}

// ── the two digits ─────────────────────────────────────────────────────────
const STROKE = 3.0;

// The digits sit in the middle of the open palm (see draw order in frame67):
// they are drawn in front of the palm and fingers, so the hand reads as an
// open palm holding the number ("в ладошке").
function digit6(x: number, y: number): number {
  // Bottom loop: a full ring, hole about 9 dots across.
  const loop = Math.abs(Math.hypot(x - 26, y - 47.5) - 7.6) - STROKE;
  // Upper tail: a big arc sweeping from the upper right over the top and down
  // the left side into the loop.
  const tail = sdArc(x, y, 26.8, 41.7, 10.8, STROKE, -0.72, -3.42);
  return Math.min(loop, tail);
}

function digit7(x: number, y: number): number {
  // Top bar + diagonal stem, rounded caps.
  const bar = sdCapsule(x, y, 17.6, 33.0, 34.4, 33.0, STROKE + 0.3);
  const stem = sdCapsule(x, y, 33.4, 34.6, 24.0, 54.4, STROKE);
  return Math.min(bar, stem);
}

/** The 6's counter (the hole of the loop): cleared out of the hand so the
 * hole reads as open space instead of showing the palm through it. */
function counter6(x: number, y: number): number {
  return Math.hypot(x - 26, y - 47.5) - 5.0;
}

// ── the hand ───────────────────────────────────────────────────────────────
interface Finger {
  points: ReadonlyArray<Point>;
  radii: ReadonlyArray<number>;
  /** Knuckle crease y positions (cleared 1-dot lines across the finger). */
  creases: ReadonlyArray<number>;
}

// Open palm facing the viewer, fingers fanned upward. Layout is authored for a
// RIGHT hand (thumb on the left); the right panel mirrors it around the canvas
// centre so the two hands frame the chat.
const FINGERS: ReadonlyArray<Finger> = [
  {
    points: [
      [15.0, 49.0],
      [12.6, 32.0],
      [10.0, 17.8],
    ],
    radii: [3.2, 3.1, 2.7],
    creases: [33.4, 24.6],
  },
  {
    points: [
      [22.0, 49.0],
      [21.0, 28.0],
      [20.2, 11.8],
    ],
    radii: [3.3, 3.2, 2.8],
    creases: [29.6, 20.4],
  },
  {
    points: [
      [29.2, 49.0],
      [30.2, 28.2],
      [31.0, 12.8],
    ],
    radii: [3.2, 3.1, 2.7],
    creases: [30.2, 21.2],
  },
  {
    points: [
      [36.2, 49.6],
      [39.0, 34.0],
      [41.4, 21.8],
    ],
    radii: [2.9, 2.8, 2.4],
    creases: [35.6],
  },
];

const THUMB: Finger = {
  points: [
    [14.6, 59.0],
    [8.2, 49.0],
    [4.6, 37.6],
  ],
  radii: [4.1, 3.8, 3.2],
  creases: [50.8],
};

/** Open palm + heel + wrist as one mass, so the joins have no halo seam. */
function sdHandBody(x: number, y: number): number {
  const palm = sdEllipse(x, y, 26, 54.0, 20.0, 12.0);
  const heel = sdEllipse(x, y, 26, 63.0, 12.5, 6.2);
  const wrist = sdCapsule(x, y, 26, 64.0, 26, 69.5, 7.6, 7.2);
  return Math.min(palm, heel, wrist);
}

/** Forearm/sleeve: a vertical band from the cuff line to the canvas bottom. */
function sdSleeve(x: number, y: number, cuffY: number): number {
  const band = Math.abs(x - 26) - 11.4;
  const top = cuffY - y; // half-plane y >= cuffY
  return Math.max(band, top);
}

// ── frame ──────────────────────────────────────────────────────────────────
export interface Frame67 {
  lines: string[];
  tones: Tone[][];
  /** Bob offset in dots (positive = up). */
  bob: number;
  /** Dots painted outside the canvas: must be 0 (a coordinate bug, not a render bug). */
  clipped: number;
}

/** Bob offset in dots at `tick`: integer, so the dot grid stays crisp. */
export function bobAt(side: Side, tick: number, phase: Phase = "anti"): number {
  const t = side === "right" && phase === "anti" ? tick + BOB_PERIOD / 2 : tick;
  return Math.round(Math.sin((t / BOB_PERIOD) * Math.PI * 2) * BOB_DOTS);
}

export function frame67(side: Side, tick: number, phase: Phase = "anti"): Frame67 {
  const bob = bobAt(side, tick, phase);
  const mirrored = side === "right";
  const c = new Canvas();
  // Shapes are authored in final canvas coordinates; `oy` shifts them by the
  // bob (bob > 0 = up, so the scene is evaluated at `y - oy` = `y + bob`).
  const oy = -bob;
  /** Mirror the authored x coordinate for the right panel. */
  const mx = (x: number): number => (mirrored ? DOT_W - x : x);

  // 1. Fingers first (behind the palm): each one halo + fill, haфltone shade
  //    and knuckle creases. The palm then cuts a knuckle line across them.
  for (const f of FINGERS) paintFinger(c, f, mirrored, oy, 1.4);

  // 2. Open palm + heel + wrist in front of the finger bases.
  {
    const sd = (x: number, y: number): number => sdHandBody(mx(x), y - oy);
    c.solid(sd, "hand", 1.5);
    c.shade(sd, 0.34, 2.4);
  }

  // 3. Thumb in front of the palm, leaning out to the outer side.
  paintFinger(c, THUMB, mirrored, oy, 1.8);

  // 4. Sleeve from the cuff line to the bottom edge: a straight cuff edge cuts
  //    the wrist cleanly and the band anchors the arm to the panel no matter
  //    where the hand bobs.
  const cuffY = 70.0 - bob;
  c.fill((x, y) => sdSleeve(mx(x), y, cuffY), "sleeve");

  // 5. The digit sits IN the palm: drawn in front of the hand, with a halo
  //    carved out of the hand around its silhouette so both stay readable.
  //    The 6's counter is cleared out of the hand too, so the hole stays open.
  const digit = (x: number, y: number): number =>
    (side === "left" ? digit6 : digit7)(x, y - oy);
  c.cut((x, y) => {
    const d = digit(x, y);
    if (side !== "left") return d - 2.0;
    return Math.min(d, counter6(x, y - oy)) - 2.0;
  });
  c.fill(digit, "digit");

  return { ...c.render(), bob, clipped: c.clipped };
}

function paintFinger(c: Canvas, f: Finger, mirrored: boolean, oy: number, halo = 1.6): void {
  const mx = (x: number): number => (mirrored ? DOT_W - x : x);
  const pts = f.points.map(([x, y]) => [mx(x), y] as Point);
  const sd = (x: number, y: number): number => sdPath(x, y - oy, pts, f.radii);
  c.solid(sd, "hand", halo);
  c.shade(sd, 0.42, 1.6);

  // Knuckle creases: a 1-dot cleared line across the finger at each joint,
  // bowed slightly so it reads as a fold instead of a cut.
  const half = Math.max(...f.radii) + 0.4;
  for (const cy of f.creases) {
    let cx = pts[0]![0];
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      const y0 = Math.min(a[1], b[1]);
      const y1 = Math.max(a[1], b[1]);
      if (cy >= y0 && cy <= y1) {
        const t = (cy - a[1]) / Math.max(1e-6, b[1] - a[1]);
        cx = a[0] + (b[0] - a[0]) * t;
        break;
      }
    }
    c.cut((x, y) => {
      const dx = Math.abs(x - cx);
      const bow = 0.7 * (1 - Math.min(1, dx / half));
      return Math.max(dx - half, Math.abs(y - oy - (cy + bow)) - 0.55);
    });
  }

}
