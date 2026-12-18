#!/usr/bin/env node
/**
 * Frame preview + invariants for the pi-67 hand-and-digit art.
 *
 *   node scripts/67-preview.mts                  # both sides, one frame, invariants
 *   node scripts/67-preview.mts --dots           # + 44x76 dot grid (one char per dot)
 *   node scripts/67-preview.mts --frames 8 --stack
 *   node scripts/67-preview.mts --side left --tick 4
 *   node scripts/67-preview.mts --json           # machine-readable frames
 *
 * `art.ts` is pure geometry (no Pi imports), so it imports straight into Node's
 * type stripper.
 */

import { frame67, bobAt, WIDTH, HEIGHT, type Side, type Phase } from "../src/agent/extensions/pi-67/art.ts";

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? undefined : argv[i + 1];
};
const sideArg = flag("side");
const sides: Side[] = sideArg === "left" || sideArg === "right" ? [sideArg] : ["left", "right"];
const tickStart = Number(flag("tick") ?? 0);
const frames = Number(flag("frames") ?? 1);
const stack = argv.includes("--stack");
const dots = argv.includes("--dots");
const json = argv.includes("--json");
const phase = (flag("phase") ?? "anti") as Phase;

/** Braille dot bit per (dx, dy) inside a cell. */
const DOT_BITS: ReadonlyArray<ReadonlyArray<number>> = [
  [0x01, 0x02, 0x04, 0x40],
  [0x08, 0x10, 0x20, 0x80],
];
const TONE_CHAR: Record<string, string> = { digit: "D", hand: "#", sleeve: "~" };

function printDots(frame: ReturnType<typeof frame67>): void {
  console.log("  dots: D digit · # hand · ~ sleeve");
  for (let row = 0; row < HEIGHT; row += 1) {
    const line = frame.lines[row] ?? "";
    const rowTones = frame.tones[row] ?? [];
    for (let dy = 0; dy < 4; dy += 1) {
      let out = "";
      for (let col = 0; col < width(line); col += 1) {
        const cp = line.codePointAt(col) ?? 0;
        const mask = cp >= 0x2800 && cp <= 0x28ff ? cp - 0x2800 : 0;
        for (let dx = 0; dx < 2; dx += 1) {
          const bit = DOT_BITS[dx]?.[dy] ?? 0;
          out += (mask & bit) === 0 ? " " : (TONE_CHAR[rowTones[col] ?? "hand"] ?? "#");
        }
      }
      console.log(`  ${String(row * 4 + dy).padStart(2)} ${out.padEnd(WIDTH * 2)}|`);
    }
  }
}

/** Visible cell count (braille cells are all width 1, spaces too). */
function width(line: string): number {
  return [...line].length;
}

let failures = 0;
const fail = (message: string): void => {
  failures += 1;
  console.log(`  FAIL ${message}`);
};

if (json) {
  const dump: Record<string, string[][]> = {};
  for (const side of sides) {
    dump[side] = Array.from({ length: frames }, (_, i) => frame67(side, tickStart + i, phase).lines);
  }
  console.log(JSON.stringify({ width: WIDTH, height: HEIGHT, frames: dump }));
  process.exit(0);
}

for (const side of sides) {
  const strip: string[][] = [];
  let inkMin = Number.POSITIVE_INFINITY;
  let inkMax = 0;

  for (let i = 0; i < frames; i += 1) {
    const tick = tickStart + i;
    const frame = frame67(side, tick, phase);
    if (frame.clipped > 0) fail(`${side}#${tick}: ${frame.clipped} dot(s) painted outside the ${WIDTH * 2}x${HEIGHT * 4} canvas`);
    if (frame.tones.length !== HEIGHT) fail(`${side}#${tick}: ${frame.tones.length} tone rows, want ${HEIGHT}`);
    if (frame.lines.length !== HEIGHT) fail(`${side}#${tick}: ${frame.lines.length} rows, want ${HEIGHT}`);
    for (const [row, line] of frame.lines.entries()) {
      if (/[\u0000-\u001f\u007f]/.test(line)) fail(`${side}#${tick} row ${row}: control character`);
      if (width(line) > WIDTH) fail(`${side}#${tick} row ${row}: ${width(line)} cells > ${WIDTH}`);
      if (line !== line.replace(/\s+$/, "")) fail(`${side}#${tick} row ${row}: trailing whitespace`);
      for (const cell of line) {
        const cp = cell.codePointAt(0) ?? 0;
        const ok = cp === 0x20 || (cp >= 0x2800 && cp <= 0x28ff);
        if (!ok) fail(`${side}#${tick} row ${row}: non-braille cell U+${cp.toString(16)}`);
      }
    }
    const ink = frame.lines.join("").replace(/\s/g, "").length;
    inkMin = Math.min(inkMin, ink);
    inkMax = Math.max(inkMax, ink);
    strip.push(frame.lines.map((line) => line.padEnd(WIDTH)));
  }

  // Motion check: the bob must move cells between ticks and the two sides must
  // be in antiphase by default.
  let moved = 0;
  for (let i = 1; i < strip.length; i += 1) {
    const prev = strip[i - 1]!;
    const cur = strip[i]!;
    let diff = 0;
    for (let row = 0; row < HEIGHT; row += 1) {
      const a = prev[row] ?? "";
      const b = cur[row] ?? "";
      for (let col = 0; col < WIDTH; col += 1) if (a[col] !== b[col]) diff += 1;
    }
    if (diff >= 2) moved += 1;
  }
  if (frames >= 4 && moved === 0) fail(`${side}: frozen — no cell changed over ${frames} frames`);

  const bobs = Array.from({ length: frames }, (_, i) => bobAt(side, tickStart + i, phase));
  const range = Math.max(...bobs) - Math.min(...bobs);
  if (frames >= 4 && range === 0) fail(`${side}: bob range is 0 dots — not animating`);

  console.log(`${side} · ink ${inkMin}..${inkMax} cells · moved ${moved}/${Math.max(0, strip.length - 1)} · bob ${range} dots`);

  if (stack) {
    for (const [i, frame] of strip.entries()) {
      console.log(`  tick ${tickStart + i}  ┌${"─".repeat(WIDTH)}┐`);
      for (const line of frame) console.log(`  ${" ".repeat(8)}│${line}│`);
      console.log(`  ${" ".repeat(8)}└${"─".repeat(WIDTH)}┘`);
    }
  } else {
    const head = strip.map((_, i) => String(tickStart + i).padEnd(WIDTH));
    for (let row = 0; row < HEIGHT; row += 1) {
      console.log(`  ${strip.map((frame) => frame[row]).join("│")}`);
    }
    console.log(`  ${head.join("│")}`);
  }
  if (dots) {
    const frame = frame67(side, tickStart, phase);
    printDots(frame);
    void dots;
  }
  console.log("");
}

if (phase === "anti" && sides.length === 2 && frames > 1) {
  // Left and right should mirror each other in bob direction.
  const leftBobs = Array.from({ length: frames }, (_, i) => bobAt("left", tickStart + i, phase));
  const rightBobs = Array.from({ length: frames }, (_, i) => bobAt("right", tickStart + i, phase));
  const antiphase = leftBobs.every((b, i) => b === -rightBobs[i]);
  if (!antiphase) fail("anti phase: left and right bobs are not opposite");
  console.log(antiphase ? "phase anti: left/right bobs are opposite" : "");
}

console.log(failures === 0 ? "ok — no invariant violations" : `${failures} invariant violation(s)`);
process.exit(failures === 0 ? 0 : 1);
