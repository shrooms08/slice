#!/usr/bin/env node
// Generates the topographic contour-line art for the dark panels (public/art/topo-*.svg).
// Our own work: contour tracing (marching squares) over a seeded, domain-warped noise field.
// No downloaded image or vector pack is used. Run again to regenerate (output is deterministic):
//   npm run art:topo
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(root, "public", "art");
const W = 1600;
const H = 1000;

/** One seed per dark panel; "lite" is the phone version with fewer lines. */
const PANELS = [
  { name: "hero", seed: 7 },
  { name: "shop", seed: 19 },
  { name: "checkout", seed: 31 },
  { name: "order", seed: 43 },
  { name: "slices", seed: 59 },
  { name: "demo", seed: 71 },
];

// ---------- seeded gradient noise ----------
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function perlin(seed) {
  const r = rng(seed);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  const perm = [...p, ...p];
  const grad = (h, x, y) => {
    const a = (h & 7) * (Math.PI / 4);
    return Math.cos(a) * x + Math.sin(a) * y;
  };
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  return (x, y) => {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = fade(xf);
    const v = fade(yf);
    const aa = perm[perm[X] + Y];
    const ab = perm[perm[X] + Y + 1];
    const ba = perm[perm[X + 1] + Y];
    const bb = perm[perm[X + 1] + Y + 1];
    const x1 = grad(aa, xf, yf) + (grad(ba, xf - 1, yf) - grad(aa, xf, yf)) * u;
    const x2 = grad(ab, xf, yf - 1) + (grad(bb, xf - 1, yf - 1) - grad(ab, xf, yf - 1)) * u;
    return x1 + (x2 - x1) * v;
  };
}
function field(seed) {
  const n = perlin(seed);
  const w1 = perlin(seed + 1000);
  const w2 = perlin(seed + 2000);
  const fbm = (x, y) => n(x, y) + 0.5 * n(x * 2.03, y * 2.03) + 0.25 * n(x * 4.01, y * 4.01);
  // Domain warp: flowing, slightly stretched contours.
  return (x, y) => {
    const s = 1 / 420;
    const qx = w1(x * s * 0.7, y * s * 0.7) * 1.4;
    const qy = w2(x * s * 0.7 + 5.2, y * s * 0.7 + 1.3) * 1.4;
    return fbm(x * s + qx, y * s * 1.25 + qy);
  };
}

// ---------- contour tracing (marching squares) ----------
function contours(f, step, levels) {
  const nx = Math.ceil(W / step) + 1;
  const ny = Math.ceil(H / step) + 1;
  const v = new Float64Array(nx * ny);
  let min = Infinity;
  let max = -Infinity;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const val = f(i * step, j * step);
      v[j * nx + i] = val;
      if (val < min) min = val;
      if (val > max) max = val;
    }
  }
  const out = [];
  for (let k = 1; k <= levels; k++) {
    const L = min + ((max - min) * k) / (levels + 1);
    const segs = [];
    const lerp = (a, b, va, vb) => a + ((L - va) / (vb - va)) * (b - a);
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = v[j * nx + i];
        const b = v[j * nx + i + 1];
        const c = v[(j + 1) * nx + i + 1];
        const d = v[(j + 1) * nx + i];
        const idx = (a > L ? 8 : 0) | (b > L ? 4 : 0) | (c > L ? 2 : 0) | (d > L ? 1 : 0);
        if (idx === 0 || idx === 15) continue;
        const x = i * step;
        const y = j * step;
        const top = [lerp(x, x + step, a, b), y];
        const right = [x + step, lerp(y, y + step, b, c)];
        const bottom = [lerp(x, x + step, d, c), y + step];
        const left = [x, lerp(y, y + step, a, d)];
        const table = {
          1: [[left, bottom]], 2: [[bottom, right]], 3: [[left, right]], 4: [[top, right]],
          5: [[left, top], [bottom, right]], 6: [[top, bottom]], 7: [[left, top]], 8: [[left, top]],
          9: [[top, bottom]], 10: [[left, bottom], [top, right]], 11: [[top, right]], 12: [[left, right]],
          13: [[bottom, right]], 14: [[left, bottom]],
        };
        for (const s of table[idx]) segs.push(s);
      }
    }
    out.push({ level: k, lines: join_(segs) });
  }
  return out;
}

/** Joins segments that share endpoints into polylines. */
function join_(segs) {
  const key = (p) => `${Math.round(p[0] * 100)},${Math.round(p[1] * 100)}`;
  const ends = new Map();
  const used = new Uint8Array(segs.length);
  segs.forEach((s, i) => {
    for (const p of s) {
      const k = key(p);
      if (!ends.has(k)) ends.set(k, []);
      ends.get(k).push(i);
    }
  });
  const lines = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const line = [segs[i][0], segs[i][1]];
    for (const dir of [1, -1]) {
      for (;;) {
        const tip = dir === 1 ? line[line.length - 1] : line[0];
        const next = (ends.get(key(tip)) || []).find((j) => !used[j]);
        if (next === undefined) break;
        used[next] = 1;
        const [p, q] = segs[next];
        const other = key(p) === key(tip) ? q : p;
        if (dir === 1) line.push(other);
        else line.unshift(other);
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Ramer-Douglas-Peucker simplification. */
function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0];
  const [bx, by] = pts[pts.length - 1];
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy) || 1;
  let far = 0;
  let idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
    if (d > far) {
      far = d;
      idx = i;
    }
  }
  if (far <= eps) return [pts[0], pts[pts.length - 1]];
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
}

/** Compact path data: absolute start, then relative integer moves. */
function pathData(lines, minLength) {
  let d = "";
  for (const raw of lines) {
    if (raw.length < 2) continue;
    const pts = simplify(raw, 0.9).map(([x, y]) => [Math.round(x), Math.round(y)]);
    let length = 0;
    for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (length < minLength) continue;
    d += `M${pts[0][0]} ${pts[0][1]}l`;
    const rel = [];
    for (let i = 1; i < pts.length; i++) {
      const ddx = pts[i][0] - pts[i - 1][0];
      const ddy = pts[i][1] - pts[i - 1][1];
      if (ddx || ddy) rel.push(`${ddx} ${ddy}`.replace(/ -/g, "-"));
    }
    d += rel.join(" ").replace(/ -/g, "-");
  }
  return d;
}

function svg(seed, lite) {
  const f = field(seed);
  const levels = lite ? 9 : 20;
  const sets = contours(f, lite ? 14 : 10, levels);
  const r = rng(seed + 7);
  const heavyEvery = 6;
  const dashedLevel = 3 + Math.floor(r() * (levels - 6));
  const groups = { hair: "", heavy: "", dashed: "" };
  for (const { level, lines } of sets) {
    const d = pathData(lines, lite ? 90 : 60);
    if (!d) continue;
    if (level === dashedLevel) groups.dashed += d;
    else if (level % heavyEvery === 0) groups.heavy += d;
    else groups.hair += d;
  }
  // One or two tiny plus marks.
  let plus = "";
  for (let i = 0; i < (lite ? 1 : 2); i++) {
    const x = Math.round(200 + r() * (W - 400));
    const y = Math.round(150 + r() * (H - 300));
    plus += `M${x - 6} ${y}h12M${x} ${y - 6}v12`;
  }
  const S = 'fill="none" stroke="#ECEBE7" vector-effect="non-scaling-stroke"';
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">`,
    `<path ${S} stroke-width="0.8" stroke-opacity="0.55" d="${groups.hair}"/>`,
    groups.heavy && `<path ${S} stroke-width="1.5" stroke-opacity="0.8" d="${groups.heavy}"/>`,
    groups.dashed && `<path ${S} stroke-width="0.9" stroke-opacity="0.7" stroke-dasharray="5 7" d="${groups.dashed}"/>`,
    `<path ${S} stroke-width="1" stroke-opacity="0.9" d="${plus}"/>`,
    `</svg>`,
  ]
    .filter(Boolean)
    .join("");
}

mkdirSync(OUT, { recursive: true });
let total = 0;
let totalGz = 0;
for (const { name, seed } of PANELS) {
  for (const lite of [false, true]) {
    const file = `topo-${name}${lite ? "-lite" : ""}.svg`;
    const text = svg(seed, lite);
    writeFileSync(join(OUT, file), text);
    const gz = gzipSync(text).length;
    total += text.length;
    totalGz += gz;
    console.log(`${file.padEnd(24)} ${(text.length / 1024).toFixed(1).padStart(6)} KB  gzip ${(gz / 1024).toFixed(1).padStart(5)} KB`);
  }
}
console.log(`total                    ${(total / 1024).toFixed(1).padStart(6)} KB  gzip ${(totalGz / 1024).toFixed(1).padStart(5)} KB`);
