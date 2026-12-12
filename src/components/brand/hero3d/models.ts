// The floating objects as small 3D models. Original, built only from three.js primitives, lathes
// and simple extrusions: no downloaded models, textures or images, no product designs or marks.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

export type ModelKind = "disc" | "tv" | "phone" | "parcel" | "play" | "controller";

/** Three greys and a sheen: the halftone pass turns their lit brightness into dot size. */
export type Palette = { body: number; dark: number; light: number; sheen: number };

function mats(p: Palette) {
  const m = (color: number, roughness = 0.62, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  return { body: m(p.body), dark: m(p.dark, 0.7), light: m(p.light, 0.5), sheen: m(p.sheen, 0.22, 0.55) };
}

const V2 = (x: number, y: number) => new THREE.Vector2(x, y);
const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  return o;
};
const rbox = (w: number, h: number, d: number, r: number) => new RoundedBoxGeometry(w, h, d, 4, r);
/** A cylinder facing the camera (axis along z). */
const disk = (r: number, h: number, seg = 40) => new THREE.CylinderGeometry(r, r, h, seg).rotateX(Math.PI / 2);

function disc(M: ReturnType<typeof mats>): THREE.Group {
  const g = new THREE.Group();
  // A thin disc with a centre hole, lathed from its cross-section.
  const plate = new THREE.LatheGeometry([V2(0.13, -0.022), V2(1, -0.022), V2(1.012, 0), V2(1, 0.022), V2(0.13, 0.022)], 96).rotateX(Math.PI / 2);
  g.add(mesh(plate, M.sheen));
  const hub = new THREE.LatheGeometry([V2(0.2, 0.022), V2(0.34, 0.022), V2(0.34, 0.042), V2(0.2, 0.042)], 64).rotateX(Math.PI / 2);
  g.add(mesh(hub, M.light));
  g.add(mesh(new THREE.TorusGeometry(0.6, 0.006, 6, 96), M.dark, 0, 0, 0.022));
  g.rotation.set(-0.55, 0.35, 0);
  return g;
}

function tv(M: ReturnType<typeof mats>): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rbox(1.6, 1.15, 0.8, 0.16), M.body));
  g.add(mesh(rbox(1.02, 0.82, 0.08, 0.14), M.dark, -0.2, 0.02, 0.38));
  g.add(mesh(disk(0.09, 0.08), M.light, 0.56, 0.24, 0.42));
  g.add(mesh(disk(0.09, 0.08), M.light, 0.56, 0.0, 0.42));
  for (let i = 0; i < 3; i++) g.add(mesh(rbox(0.22, 0.025, 0.03, 0.01), M.dark, 0.56, -0.22 - i * 0.07, 0.41));
  const antenna = (angle: number) => {
    const rod = new THREE.Group();
    rod.add(mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.78, 10), M.light, 0, 0.39, 0));
    rod.add(mesh(new THREE.SphereGeometry(0.04, 12, 10), M.light, 0, 0.79, 0));
    rod.position.set(0, 0.575, 0);
    rod.rotation.z = angle;
    return rod;
  };
  g.add(antenna(0.55), antenna(-0.5));
  g.add(mesh(new THREE.SphereGeometry(0.07, 16, 12), M.body, 0, 0.58, 0));
  const leg = (x: number, tilt: number) => {
    const l = mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.24, 10), M.dark, x, -0.67, 0);
    l.rotation.z = tilt;
    return l;
  };
  g.add(leg(-0.55, -0.25), leg(0.55, 0.25));
  g.rotation.set(0.12, -0.38, 0);
  return g;
}

function phone(M: ReturnType<typeof mats>): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rbox(0.72, 1.42, 0.1, 0.1), M.body));
  g.add(mesh(rbox(0.63, 1.3, 0.02, 0.07), M.dark, 0, 0, 0.05));
  const app = rbox(0.13, 0.13, 0.04, 0.035);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) g.add(mesh(app, (row + col) % 3 === 1 ? M.body : M.light, -0.19 + col * 0.19, 0.44 - row * 0.2, 0.075));
  }
  for (let col = 0; col < 3; col++) g.add(mesh(app, M.body, -0.19 + col * 0.19, -0.47, 0.075));
  g.add(mesh(rbox(0.2, 0.018, 0.02, 0.008), M.light, 0, -0.6, 0.07));
  g.rotation.set(0.05, -0.42, -0.08);
  return g;
}

function parcel(M: ReturnType<typeof mats>): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(rbox(1.3, 0.85, 1.0, 0.03), M.body));
  // Tape across the top along the seam, running a little way down the front and back.
  g.add(mesh(new THREE.BoxGeometry(0.24, 0.014, 1.02), M.light, 0, 0.43, 0));
  g.add(mesh(new THREE.BoxGeometry(0.24, 0.3, 0.014), M.light, 0, 0.29, 0.505));
  g.add(mesh(new THREE.BoxGeometry(0.24, 0.3, 0.014), M.light, 0, 0.29, -0.505));
  g.add(mesh(new THREE.BoxGeometry(0.34, 0.06, 0.01), M.dark, -0.36, -0.22, 0.503));
  g.add(mesh(new THREE.BoxGeometry(0.24, 0.06, 0.01), M.dark, -0.41, -0.32, 0.503));
  g.rotation.set(0.42, -0.62, 0);
  return g;
}

function play(M: ReturnType<typeof mats>): THREE.Group {
  const g = new THREE.Group();
  // A thick coin with a rounded rim.
  g.add(mesh(disk(0.86, 0.24, 72), M.body));
  g.add(mesh(new THREE.TorusGeometry(0.86, 0.12, 16, 72), M.body));
  g.add(mesh(new THREE.TorusGeometry(0.66, 0.012, 6, 72), M.dark, 0, 0, 0.121));
  const tri = new THREE.Shape();
  tri.moveTo(-0.22, -0.32);
  tri.lineTo(0.36, 0);
  tri.lineTo(-0.22, 0.32);
  tri.closePath();
  const prism = new THREE.ExtrudeGeometry(tri, { depth: 0.09, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.035, bevelSegments: 3 });
  g.add(mesh(prism, M.light, -0.02, 0, 0.12));
  g.rotation.set(0.2, -0.45, 0);
  return g;
}

function controller(M: ReturnType<typeof mats>): THREE.Group {
  const g = new THREE.Group();
  // The same generic two-grip outline as the flat drawing (160 x 100 box), extruded.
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
  const body = new THREE.ExtrudeGeometry(s, { depth: 0.26, bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.07, bevelSegments: 5, curveSegments: 24 });
  body.translate(0, 0, -0.13);
  g.add(mesh(body, M.body));
  const front = 0.22;
  const at = (x: number, y: number) => P(x, y);
  const [dx, dy] = at(54.5, 47.5);
  g.add(mesh(rbox(0.12, 0.34, 0.06, 0.02), M.light, dx, dy, front));
  g.add(mesh(rbox(0.34, 0.12, 0.06, 0.02), M.light, dx, dy, front));
  for (const [x, y] of [[106, 39], [113, 46], [106, 53], [99, 46]]) {
    const [bx, by] = at(x, y);
    g.add(mesh(disk(0.065, 0.06, 24), M.light, bx, by, front));
  }
  for (const [x, y] of [[68, 58], [92, 58]]) {
    const [sx, sy] = at(x, y);
    g.add(mesh(disk(0.13, 0.05, 28), M.dark, sx, sy, front - 0.01));
    g.add(mesh(new THREE.SphereGeometry(0.1, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), M.body, sx, sy, front + 0.01));
  }
  g.rotation.set(0.5, -0.2, 0.05);
  return g;
}

const BUILDERS: Record<ModelKind, (m: ReturnType<typeof mats>) => THREE.Group> = { disc, tv, phone, parcel, play, controller };

/** A model centred on the origin and scaled so its largest side is 2 units. */
export function buildModel(kind: ModelKind, palette: Palette): THREE.Group {
  const inner = BUILDERS[kind](mats(palette));
  const box = new THREE.Box3().setFromObject(inner);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  inner.position.sub(center);
  const holder = new THREE.Group();
  holder.add(inner);
  holder.scale.setScalar(2 / Math.max(size.x, size.y, size.z));
  return holder;
}
