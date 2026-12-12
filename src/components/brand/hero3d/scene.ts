// The hero's 3D layer. Loaded lazily (dynamic import) on capable desktops only; never part of
// the initial bundle. One shared WebGL canvas: each floating object is rendered into its own
// scissored viewport, placed over the HTML object it replaces, then (halftone look) a single
// full-screen pass turns lit brightness into the site's dot grid.
import * as THREE from "three";
import { buildModel, type ModelKind, type Palette } from "./models";

export type Look = "halftone" | "matte";

type Options = {
  canvas: HTMLCanvasElement;
  /** The hero section: the canvas covers it, and the objects are found inside it. */
  section: HTMLElement;
  look: Look;
  onReady: () => void;
  /** Called once if the device cannot keep up (about 45 fps); the layer then stops for good. */
  onDowngrade: () => void;
};

const KINDS: ModelKind[] = ["disc", "tv", "phone", "parcel", "play", "controller"];
const DPR_CAP = 2;
const MIN_FPS = 45;
const FPS_WINDOW_MS = 2000;
const WARMUP_MS = 700;
/** Dot grid size in CSS pixels, as on the site's dotted motif. */
const CELL_CSS_PX = 3;

const PALETTES: Record<Look, Palette> = {
  // Light greys: the halftone pass turns their lit brightness into dot size.
  halftone: { body: 0x8c8c8c, dark: 0x262626, light: 0xe6e6e6, sheen: 0x9a9a9a },
  // Graphite with off-white accents for a plain matte render.
  matte: { body: 0x4f4f55, dark: 0x232326, light: 0xd2d1cc, sheen: 0x5c5c63 },
};

const HALFTONE_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform vec2 uRes;
  uniform float uCell;
  varying vec2 vUv;
  const vec3 INK = vec3(0.925, 0.922, 0.906);   // off-white #ECEBE7
  const vec3 BODY = vec3(0.13, 0.13, 0.145);     // graphite body under the dots
  void main() {
    vec2 frag = gl_FragCoord.xy;
    float row = floor(frag.y / uCell);
    vec2 off = vec2(mod(row, 2.0) * 0.5 * uCell, 0.0);
    vec2 center = (floor((frag - off) / uCell) + 0.5) * uCell + off;
    vec4 s = texture2D(tScene, center / uRes);
    float a = s.a;
    float lum = pow(clamp(dot(s.rgb, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0), 1.0 / 2.2);
    float t = smoothstep(0.08, 0.92, lum);
    float r = uCell * 0.5 * mix(0.12, 0.98, t) * step(0.05, a);
    float d = length(frag - center);
    float dotCov = (1.0 - smoothstep(r - 0.7, r + 0.7, d)) * a;
    float bodyA = texture2D(tScene, frag / uRes).a * 0.55;
    float alpha = dotCov + (1.0 - dotCov) * bodyA;
    vec3 col = INK * dotCov + BODY * (1.0 - dotCov) * bodyA;
    gl_FragColor = vec4(col, alpha);   // premultiplied
  }
`;
const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

type Item = {
  link: HTMLElement;
  frame: HTMLElement;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  model: THREE.Group;
  baseRot: THREE.Euler;
  phase: number;
  idle: number;
  yaw: number;
  pitch: number;
  scale: number;
};

function lights(scene: THREE.Scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x1a1a1a, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 2.3);
  key.position.set(-2.2, 3, 4);
  const rim = new THREE.DirectionalLight(0xffffff, 3.4);
  rim.position.set(3, 1.6, -3.2);
  const fill = new THREE.DirectionalLight(0xffffff, 0.45);
  fill.position.set(3, -1, 2.5);
  scene.add(key, rim, fill);
}

export function startHero3D({ canvas, section, look, onReady, onDowngrade }: Options): () => void {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: look === "matte", powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const palette = PALETTES[look];
  const links = [...section.querySelectorAll<HTMLElement>(".hero-floats-desktop .float[data-kind]")];
  const items: Item[] = links.flatMap((link, i) => {
    const kind = link.dataset.kind as ModelKind;
    const frame = link.querySelector<HTMLElement>(".float-frame");
    if (!frame || !KINDS.includes(kind)) return [];
    const scene = new THREE.Scene();
    lights(scene);
    const model = buildModel(kind, palette);
    scene.add(model);
    const camera = new THREE.PerspectiveCamera(30, 1.6, 0.1, 50);
    camera.position.set(0, 0, 4.1);
    return [{ link, frame, scene, camera, model, baseRot: model.rotation.clone(), phase: i * 1.7, idle: 0, yaw: 0, pitch: 0, scale: 1 }];
  });

  // Halftone: render the models into a target, then one dot pass to the canvas.
  const target = new THREE.WebGLRenderTarget(1, 1, { samples: 4 });
  const quadMat = new THREE.ShaderMaterial({
    uniforms: { tScene: { value: target.texture }, uRes: { value: new THREE.Vector2(1, 1) }, uCell: { value: CELL_CSS_PX } },
    vertexShader: QUAD_VERT,
    fragmentShader: HALFTONE_FRAG,
    transparent: true,
    premultipliedAlpha: true,
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), quadMat);
  const quadScene = new THREE.Scene();
  quadScene.add(quad);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // Pointer: each model turns toward it.
  const pointer = { x: 0, y: 0, inside: false };
  const onMove = (e: PointerEvent) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.inside = true;
  };
  const onLeave = () => {
    pointer.inside = false;
  };
  section.addEventListener("pointermove", onMove);
  section.addEventListener("pointerleave", onLeave);

  // Render only while the hero is on screen and the tab is visible.
  let onScreen = true;
  let raf = 0;
  let stopped = false;
  const io = new IntersectionObserver((e) => {
    onScreen = e.some((x) => x.isIntersecting);
    schedule();
  });
  io.observe(section);
  const onVisibility = () => schedule();
  document.addEventListener("visibilitychange", onVisibility);

  let ready = false;
  let started = 0;
  let windowStart = 0;
  let windowFrames = 0;
  let last = 0;
  let width = 0;
  let height = 0;
  let dpr = renderer.getPixelRatio();

  let paused = true;
  function schedule() {
    if (stopped) return;
    const run = onScreen && document.visibilityState === "visible";
    if (run && !raf) {
      if (paused) {
        // Resuming after a pause (off screen, hidden tab): restart the frame-rate window.
        paused = false;
        windowStart = 0;
        last = 0;
      }
      raf = requestAnimationFrame(frame);
    } else if (!run) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      paused = true;
    }
  }

  function resize() {
    const w = section.clientWidth;
    const h = section.clientHeight;
    const d = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    if (w === width && h === height && d === dpr) return;
    width = w;
    height = h;
    dpr = d;
    renderer.setPixelRatio(d);
    renderer.setSize(w, h, false);
    target.setSize(Math.round(w * d), Math.round(h * d));
    quadMat.uniforms.uRes.value.set(Math.round(w * d), Math.round(h * d));
    quadMat.uniforms.uCell.value = CELL_CSS_PX * d;
  }

  function frame(now: number) {
    raf = 0;
    if (stopped) return;
    resize();
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    const base = section.getBoundingClientRect();

    if (look === "halftone") {
      renderer.setRenderTarget(target);
      renderer.setScissorTest(false);
      renderer.clear();
    } else {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.clear();
    }
    renderer.setScissorTest(true);

    for (const it of items) {
      const r = it.frame.getBoundingClientRect();
      const w0 = it.frame.offsetWidth;
      const h0 = it.frame.offsetHeight;
      if (!w0 || !r.width) continue;
      const hovered = it.link.matches(':hover, :focus-visible, [data-active="true"]');
      // Idle turn pauses on hover/focus; the model grows with its HTML frame.
      if (!hovered) it.idle += dt;
      it.scale += ((hovered ? 1.08 : 1) - it.scale) * Math.min(1, dt * 8);
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      let ty = 0;
      let tp = 0;
      if (pointer.inside) {
        ty = Math.max(-1, Math.min(1, (pointer.x - cx) / (w0 * 1.6))) * 0.65;
        tp = Math.max(-1, Math.min(1, (pointer.y - cy) / (h0 * 1.6))) * 0.4;
      }
      it.yaw += (ty - it.yaw) * Math.min(1, dt * 4);
      it.pitch += (tp - it.pitch) * Math.min(1, dt * 4);
      it.model.rotation.set(
        it.baseRot.x + Math.sin(it.idle * 0.33 + it.phase) * 0.1 + it.pitch,
        it.baseRot.y + Math.sin(it.idle * 0.27 + it.phase) * 0.5 + it.yaw,
        it.baseRot.z,
      );
      // Viewport: the frame's untransformed size (times the hover growth), centred on where it is now.
      const w = w0 * it.scale;
      const h = h0 * it.scale;
      const x = cx - base.left - w / 2;
      const yTop = cy - base.top - h / 2;
      const yGl = height - yTop - h;
      if (x > width || yGl > height || x + w < 0 || yGl + h < 0) continue;
      it.camera.aspect = w / h;
      it.camera.updateProjectionMatrix();
      if (look === "halftone") {
        // Render targets take physical pixels.
        renderer.setViewport(x * dpr, yGl * dpr, w * dpr, h * dpr);
        renderer.setScissor(x * dpr, yGl * dpr, w * dpr, h * dpr);
      } else {
        renderer.setViewport(x, yGl, w, h);
        renderer.setScissor(x, yGl, w, h);
      }
      renderer.render(it.scene, it.camera);
    }

    if (look === "halftone") {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, width, height);
      renderer.clear();
      renderer.render(quadScene, quadCam);
    }

    if (!ready) {
      ready = true;
      started = now;
      onReady();
    }

    // Frame-rate guard: below about 45 fps for a full 2 s window, give up for good.
    if (now - started > WARMUP_MS) {
      if (!windowStart) {
        windowStart = now;
        windowFrames = 0;
      } else {
        windowFrames++;
        const span = now - windowStart;
        if (span >= FPS_WINDOW_MS) {
          const fps = (windowFrames * 1000) / span;
          section.dataset.hero3dFps = String(Math.round(fps)); // measured rate, for diagnostics
          if (fps < MIN_FPS) {
            dispose();
            onDowngrade();
            return;
          }
          windowStart = now;
          windowFrames = 0;
        }
      }
    }
    schedule();
  }

  function dispose() {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    io.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    section.removeEventListener("pointermove", onMove);
    section.removeEventListener("pointerleave", onLeave);
    for (const it of items) {
      it.scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
    }
    target.dispose();
    quadMat.dispose();
    quad.geometry.dispose();
    renderer.dispose();
  }

  schedule();
  return dispose;
}
