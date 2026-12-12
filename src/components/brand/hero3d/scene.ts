// The hero's 3D layer. Loaded lazily (dynamic import) on capable desktops only; never part of
// the initial bundle. One shared WebGL canvas: each floating object is rendered into its own
// scissored viewport, placed over the HTML object it replaces. Physically based materials lit by
// three.js's generated room environment, a key light and a rim light tinted to the item's stock
// token colour, and a soft procedural contact shadow under each object.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { buildModel, disposeSharedTextures, type ModelKind } from "./models";

type Options = {
  canvas: HTMLCanvasElement;
  /** The hero section: the canvas covers it, and the objects are found inside it. */
  section: HTMLElement;
  onReady: () => void;
  /** Called once if the device cannot keep up (about 45 fps); the layer then stops for good. */
  onDowngrade: () => void;
};

const KINDS: ModelKind[] = ["disc", "tv", "phone", "parcel", "play", "controller"];
const DPR_CAP = 2;
const MIN_FPS = 45;
const FPS_WINDOW_MS = 2000;
const WARMUP_MS = 700;

/**
 * Accent per item: the dominant colour of its stock token icon from CoinGecko (as served today):
 * Take-Two's icon is black and white (a cool neutral), Netflix red, Apple grey, Amazon orange,
 * Alphabet blue. Used only for the rim light and a faint tint; base surfaces stay neutral.
 */
const TINTS: Record<string, number> = {
  "gta-6": 0xdfe4ee,
  netflix: 0xe50914,
  apple: 0xa9a9b2,
  amazon: 0xff9900,
  "google-play": 0x4285f4,
};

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

/** A soft round contact shadow, drawn in code (radial gradient), never an image file. */
function shadowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(0,0,0,0.62)");
  grad.addColorStop(0.45, "rgba(0,0,0,0.3)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function lights(scene: THREE.Scene, tint: THREE.Color) {
  // Neutral key and fill; the item's colour only in the rim light behind it.
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(-2.4, 3.2, 3.6);
  const fill = new THREE.DirectionalLight(0xffffff, 0.35);
  fill.position.set(3, -0.6, 2.2);
  // Saturated accents (red, orange, blue) get a weaker rim than near-neutral ones.
  const hsl = tint.getHSL({ h: 0, s: 0, l: 0 });
  const strength = 1 - hsl.s * 0.45;
  const rim = new THREE.DirectionalLight(tint, 3.2 * strength);
  rim.position.set(2.6, 1.6, -3.6);
  const rim2 = new THREE.DirectionalLight(tint, 1.1 * strength);
  rim2.position.set(-3, 0.4, -2.8);
  scene.add(key, fill, rim, rim2);
}

export function startHero3D({ canvas, section, onReady, onDowngrade }: Options): () => void {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, DPR_CAP));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  // Reflections: three.js's generated room environment, baked once and shared.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
  pmrem.dispose();
  const shadowTex = shadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.85 });
  const shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  const links = [...section.querySelectorAll<HTMLElement>(".hero-floats-desktop .float[data-kind]")];
  const items: Item[] = links.flatMap((link, i) => {
    const kind = link.dataset.kind as ModelKind;
    const frame = link.querySelector<HTMLElement>(".float-frame");
    if (!frame || !KINDS.includes(kind)) return [];
    const itemId = (link.getAttribute("href") ?? "").split("/").pop() ?? "";
    const tint = new THREE.Color(TINTS[itemId] ?? 0xffffff);
    const scene = new THREE.Scene();
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.38;
    lights(scene, tint);
    const { model, bottom, footprint } = buildModel(kind, { tint });
    scene.add(model);
    const shadow = new THREE.Mesh(shadowGeo, shadowMat);
    shadow.position.y = bottom - 0.06;
    shadow.scale.setScalar(footprint * 1.25);
    scene.add(shadow);
    const camera = new THREE.PerspectiveCamera(30, 1.6, 0.1, 50);
    camera.position.set(0, 0.6, 4.3);
    camera.lookAt(0, -0.12, 0);
    return [{ link, frame, scene, camera, model, baseRot: model.rotation.clone(), phase: i * 1.7, idle: 0, yaw: 0, pitch: 0, scale: 1 }];
  });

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
  }

  function frame(now: number) {
    raf = 0;
    if (stopped) return;
    resize();
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    const base = section.getBoundingClientRect();

    renderer.setScissorTest(false);
    renderer.clear();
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
      renderer.setViewport(x, yGl, w, h);
      renderer.setScissor(x, yGl, w, h);
      renderer.render(it.scene, it.camera);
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
    shadowGeo.dispose();
    shadowMat.dispose();
    shadowTex.dispose();
    envTarget.dispose();
    disposeSharedTextures();
    renderer.dispose();
  }

  schedule();
  return dispose;
}
