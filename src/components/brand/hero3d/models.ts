// The floating objects as small 3D models. Original, built only from three.js primitives, lathes
// and simple extrusions: no downloaded models, textures or images, no logos, wordmarks or
// product designs. Materials are physically based; every texture is generated here from noise.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export type ModelKind = "disc" | "tv" | "phone" | "parcel" | "play" | "controller";

// ---------- procedural textures (noise-based bump and roughness) ----------

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise, `cells` lattice points per side, smoothly interpolated. */
function valueNoise(size: number, cells: number, seed: number): Float32Array {
  const r = rng(seed);
  const lattice = Array.from({ length: cells * cells }, () => r());
  const at = (x: number, y: number) => lattice[((y % cells) + cells) % cells * cells + (((x % cells) + cells) % cells)];
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const fy = (y / size) * cells;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const tx = fx - ix;
      const ty = fy - iy;
      const sx = tx * tx * (3 - 2 * tx);
      const sy = ty * ty * (3 - 2 * ty);
      const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
      const bottom = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
      out[y * size + x] = top + (bottom - top) * sy;
    }
  }
  return out;
}

/** A data texture from a function of (x, y) in 0..1, as greyscale (R = G = B) for bump/roughness maps. */
function dataTexture(size: number, f: (i: number) => number, repeat = 1): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(255, Math.round(f(i) * 255)));
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

type Textures = { fibre: THREE.DataTexture; grain: THREE.DataTexture; brushed: THREE.DataTexture };

function makeTextures(): Textures {
  const S = 128;
  // Cardboard: fine fibres, stretched along one axis, plus a little blotchiness.
  const f1 = valueNoise(S, 64, 11);
  const f2 = valueNoise(S, 8, 12);
  const fibreStretch = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) fibreStretch[y * S + x] = f1[(y * S + ((x >> 2) % S)) % (S * S)];
  const fibre = dataTexture(S, (i) => 0.5 + (fibreStretch[i] - 0.5) * 0.7 + (f2[i] - 0.5) * 0.3, 3);
  // Soft-touch plastic: a fine even speckle.
  const g1 = valueNoise(S, 96, 21);
  const grain = dataTexture(S, (i) => 0.45 + g1[i] * 0.3, 4);
  // Brushed metal: thin streaks along x.
  const b1 = valueNoise(S, 128, 31);
  const brushed = dataTexture(S, (i) => {
    const y = Math.floor(i / S);
    return 0.35 + b1[y * S] * 0.4;
  }, 2);
  return { fibre, grain, brushed };
}

// ---------- materials ----------

export type Accent = { tint: THREE.Color };

const neutral = (hex: number, tint: THREE.Color, amount = 0.035) => new THREE.Color(hex).lerp(tint, amount);

function materials(accent: Accent, T: Textures) {
  const { tint } = accent;
  const physical = (p: THREE.MeshPhysicalMaterialParameters) => new THREE.MeshPhysicalMaterial(p);
  return {
    // Disc: glossy, with an iridescent sheen that shifts as it turns.
    discPlate: physical({ color: neutral(0xa9a9ae, tint), metalness: 1, roughness: 0.07, clearcoat: 1, clearcoatRoughness: 0.03, iridescence: 1, iridescenceIOR: 1.8, iridescenceThicknessMinimum: 250, iridescenceThicknessMaximum: 900 }),
    discHub: physical({ color: 0xf1f0ec, metalness: 0, roughness: 0.35, clearcoat: 0.5 }),
    discRing: physical({ color: 0x8e8e94, metalness: 0.6, roughness: 0.3 }),
    // TV: slightly glossy plastic shell, glass screen with a soft inner glow, metal parts.
    tvShell: physical({ color: neutral(0x2e2e33, tint), metalness: 0, roughness: 0.38, clearcoat: 0.55, clearcoatRoughness: 0.18 }),
    tvScreen: physical({ color: 0x0c0c0e, metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.02, emissive: tint.clone().lerp(new THREE.Color(0xffffff), 0.8), emissiveIntensity: 0.07, ior: 1.5, specularIntensity: 1 }),
    metal: physical({ color: 0xc9c8c4, metalness: 1, roughness: 0.22 }),
    darkMetal: physical({ color: 0x55555b, metalness: 1, roughness: 0.38 }),
    // Phone: glass front, brushed metal edge, softly lit app squares.
    phoneEdge: physical({ color: neutral(0x9c9ca2, tint), metalness: 1, roughness: 0.32, roughnessMap: T.brushed, anisotropy: 0.7 }),
    phoneGlass: physical({ color: 0x0b0b0d, metalness: 0, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02 }),
    appLit: physical({ color: 0xe9e8e4, roughness: 0.3, emissive: new THREE.Color(0xffffff).lerp(tint, 0.25), emissiveIntensity: 0.32 }),
    appDim: physical({ color: 0x8a8a90, roughness: 0.3, emissive: tint.clone(), emissiveIntensity: 0.12 }),
    // Parcel: cardboard with a fine fibre texture (kept warm grey, so colour stays an accent), glossy tape.
    cardboard: new THREE.MeshStandardMaterial({ color: neutral(0x7d766b, tint, 0.05), roughness: 0.95, roughnessMap: T.fibre, bumpMap: T.fibre, bumpScale: 2.2 }),
    tape: physical({ color: 0xdedcd6, metalness: 0, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05, transparent: true, opacity: 0.92 }),
    print: new THREE.MeshStandardMaterial({ color: 0x3a3836, roughness: 0.8 }),
    // Play button: polished metal coin with a raised triangle.
    coin: physical({ color: neutral(0xb8b7b3, tint), metalness: 1, roughness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.05 }),
    coinTriangle: physical({ color: 0xeeede8, metalness: 1, roughness: 0.04 }),
    coinGroove: physical({ color: 0x6b6b70, metalness: 1, roughness: 0.4 }),
    // Controller: soft-touch plastic with glossy buttons and sticks.
    softTouch: new THREE.MeshStandardMaterial({ color: neutral(0x2f2f34, tint), roughness: 0.86, roughnessMap: T.grain, bumpMap: T.grain, bumpScale: 0.35 }),
    glossy: physical({ color: 0x1a1a1d, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.04 }),
    glossyLight: physical({ color: 0xd8d7d2, roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 }),
  };
}
type Mats = ReturnType<typeof materials>;

// ---------- geometry helpers ----------

const V2 = (x: number, y: number) => new THREE.Vector2(x, y);
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  return o;
};
const rbox = (w: number, h: number, d: number, r: number, seg = 5) => new RoundedBoxGeometry(w, h, d, seg, r);
/** A cylinder facing the camera (axis along z). */
const disk = (r: number, h: number, seg = 48) => new THREE.CylinderGeometry(r, r, h, seg).rotateX(Math.PI / 2);

// ---------- the models ----------

function disc(M: Mats): THREE.Group {
  const g = new THREE.Group();
  const plate = new THREE.LatheGeometry([V2(0.13, -0.022), V2(1, -0.022), V2(1.014, 0), V2(1, 0.022), V2(0.13, 0.022)], 128).rotateX(Math.PI / 2);
  g.add(mesh(plate, M.discPlate));
  const hub = new THREE.LatheGeometry([V2(0.19, 0.022), V2(0.35, 0.022), V2(0.35, 0.044), V2(0.19, 0.044)], 96).rotateX(Math.PI / 2);
  g.add(mesh(hub, M.discHub));
  g.add(mesh(new THREE.TorusGeometry(0.6, 0.005, 6, 128), M.discRing, 0, 0, 0.022));
  g.add(mesh(new THREE.TorusGeometry(0.4, 0.004, 6, 128), M.discRing, 0, 0, 0.022));
  g.rotation.set(-0.55, 0.35, 0);
  return g;
}

function tv(M: Mats): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rbox(1.6, 1.15, 0.8, 0.17), M.tvShell));
  g.add(mesh(rbox(1.06, 0.86, 0.06, 0.15), M.darkMetal, -0.2, 0.02, 0.37));
  g.add(mesh(rbox(1.0, 0.8, 0.06, 0.14), M.tvScreen, -0.2, 0.02, 0.39));
  g.add(mesh(disk(0.09, 0.09), M.metal, 0.56, 0.24, 0.42));
  g.add(mesh(disk(0.09, 0.09), M.metal, 0.56, 0.0, 0.42));
  for (let i = 0; i < 3; i++) g.add(mesh(rbox(0.22, 0.025, 0.03, 0.01, 2), M.darkMetal, 0.56, -0.22 - i * 0.07, 0.41));
  const antenna = (angle: number) => {
    const rod = new THREE.Group();
    rod.add(mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.78, 12), M.metal, 0, 0.39, 0));
    rod.add(mesh(new THREE.SphereGeometry(0.035, 16, 12), M.metal, 0, 0.79, 0));
    rod.position.set(0, 0.575, 0);
    rod.rotation.z = angle;
    return rod;
  };
  g.add(antenna(0.55), antenna(-0.5));
  g.add(mesh(new THREE.SphereGeometry(0.07, 20, 14), M.darkMetal, 0, 0.58, 0));
  const leg = (x: number, tilt: number) => {
    const l = mesh(new THREE.CylinderGeometry(0.028, 0.022, 0.24, 12), M.darkMetal, x, -0.67, 0);
    l.rotation.z = tilt;
    return l;
  };
  g.add(leg(-0.55, -0.25), leg(0.55, 0.25));
  g.rotation.set(0.12, -0.38, 0);
  return g;
}

function phone(M: Mats): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rbox(0.72, 1.42, 0.1, 0.1), M.phoneEdge));
  g.add(mesh(rbox(0.68, 1.38, 0.012, 0.09, 3), M.phoneGlass, 0, 0, 0.05));
  const app = rbox(0.13, 0.13, 0.03, 0.035, 3);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) g.add(mesh(app, (row + col) % 3 === 1 ? M.appDim : M.appLit, -0.19 + col * 0.19, 0.44 - row * 0.2, 0.066));
  }
  for (let col = 0; col < 3; col++) g.add(mesh(app, M.appDim, -0.19 + col * 0.19, -0.47, 0.066));
  g.add(mesh(rbox(0.2, 0.016, 0.012, 0.006, 2), M.glossyLight, 0, -0.6, 0.062));
  g.rotation.set(0.05, -0.42, -0.08);
  return g;
}

function parcel(M: Mats): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rbox(1.3, 0.85, 1.0, 0.025, 3), M.cardboard));
  g.add(mesh(new THREE.BoxGeometry(0.24, 0.012, 1.02), M.tape, 0, 0.431, 0));
  g.add(mesh(new THREE.BoxGeometry(0.24, 0.3, 0.012), M.tape, 0, 0.29, 0.506));
  g.add(mesh(new THREE.BoxGeometry(0.24, 0.3, 0.012), M.tape, 0, 0.29, -0.506));
  // Two plain printed bars (no text or marks).
  g.add(mesh(new THREE.BoxGeometry(0.34, 0.05, 0.004), M.print, -0.36, -0.22, 0.502));
  g.add(mesh(new THREE.BoxGeometry(0.22, 0.05, 0.004), M.print, -0.42, -0.31, 0.502));
  g.rotation.set(0.42, -0.62, 0);
  return g;
}

function play(M: Mats): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(disk(0.86, 0.24, 96), M.coin));
  g.add(mesh(new THREE.TorusGeometry(0.86, 0.12, 20, 96), M.coin));
  g.add(mesh(new THREE.TorusGeometry(0.66, 0.01, 8, 96), M.coinGroove, 0, 0, 0.121));
  const tri = new THREE.Shape();
  tri.moveTo(-0.22, -0.32);
  tri.lineTo(0.36, 0);
  tri.lineTo(-0.22, 0.32);
  tri.closePath();
  const prism = new THREE.ExtrudeGeometry(tri, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.04, bevelSegments: 5 });
  g.add(mesh(prism, M.coinTriangle, -0.02, 0, 0.12));
  g.rotation.set(0.2, -0.45, 0);
  return g;
}

function controller(M: Mats): THREE.Group {
  const g = new THREE.Group();
  const P = (x: number, y: number): [number, number] => [(x - 80) / 50, -(y - 55) / 50];
  const s = new THREE.Shape();
  s.moveTo(...P(44, 34));
  const c = (a: number[], b: number[], d: number[]) => s.bezierCurveTo(...P(a[0], a[1]), ...P(b[0], b[1]), ...P(d[0], d[1]));
  c([52, 28], [70, 30], [80, 30]);
  c([90, 30], [108, 28], [116, 34]);
  c([126, 41], [134, 62], [132, 74]);
  c([130, 84], [120, 86], [113, 78]);
  c([108, 72], [104, 66], [96, 66]);
  s.lineTo(...P(64, 66));
  c([56, 66], [52, 72], [47, 78]);
  c([40, 86], [30, 84], [28, 74]);
  c([26, 62], [34, 41], [44, 34]);
  const body = new THREE.ExtrudeGeometry(s, { depth: 0.26, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.08, bevelSegments: 8, curveSegments: 36 });
  body.translate(0, 0, -0.13);
  g.add(mesh(body, M.softTouch));
  const front = 0.225;
  const [dx, dy] = P(54.5, 47.5);
  g.add(mesh(rbox(0.12, 0.34, 0.06, 0.025, 3), M.glossy, dx, dy, front));
  g.add(mesh(rbox(0.34, 0.12, 0.06, 0.025, 3), M.glossy, dx, dy, front));
  for (const [x, y] of [[106, 39], [113, 46], [106, 53], [99, 46]]) {
    const [bx, by] = P(x, y);
    g.add(mesh(new THREE.SphereGeometry(0.068, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), M.glossyLight, bx, by, front - 0.01));
  }
  for (const [x, y] of [[68, 58], [92, 58]]) {
    const [sx, sy] = P(x, y);
    g.add(mesh(disk(0.135, 0.05, 32), M.glossy, sx, sy, front - 0.01));
    g.add(mesh(new THREE.SphereGeometry(0.105, 28, 18, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), M.glossy, sx, sy, front + 0.015));
  }
  g.rotation.set(0.5, -0.2, 0.05);
  return g;
}

const BUILDERS: Record<ModelKind, (m: Mats) => THREE.Group> = { disc, tv, phone, parcel, play, controller };

let shared: Textures | null = null;

/** A model centred on the origin, scaled so its largest side is 2 units; plus its footprint. */
export function buildModel(kind: ModelKind, accent: Accent): { model: THREE.Group; bottom: number; footprint: number } {
  shared ??= makeTextures();
  const inner = BUILDERS[kind](materials(accent, shared));
  const box = new THREE.Box3().setFromObject(inner);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  inner.position.sub(center);
  const holder = new THREE.Group();
  holder.add(inner);
  const scale = 2 / Math.max(size.x, size.y, size.z);
  holder.scale.setScalar(scale);
  return { model: holder, bottom: (-size.y / 2) * scale, footprint: Math.max(size.x, size.z) * scale };
}

export function disposeSharedTextures() {
  if (!shared) return;
  shared.fibre.dispose();
  shared.grain.dispose();
  shared.brushed.dispose();
  shared = null;
}
