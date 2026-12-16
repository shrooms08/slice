import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { HOW_STORY_SCRIPT, SCROLL_TIMELINE, STORY_SUPPORTS, storyFits, storyProgress } from "./how-story.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const css = read("app/globals.css");

/** Runs the <head> script against a fake window; returns the data-how it sets. */
function runScript(v: { width: number; height: number; reducedMotion: boolean; supports?: boolean }): string | undefined {
  const attrs: Record<string, string> = {};
  vm.runInNewContext(HOW_STORY_SCRIPT, {
    window: {},
    innerWidth: v.width,
    innerHeight: v.height,
    matchMedia: (q: string) => ({ matches: q.includes("prefers-reduced-motion: reduce") && v.reducedMotion }),
    CSS: { supports: () => v.supports ?? true },
    document: { documentElement: { setAttribute: (k: string, x: string) => (attrs[k] = x) } },
  });
  return attrs["data-how"];
}

test("the story runs where its stage fits; small screens and reduced motion keep the cards", () => {
  const v = (width: number, height: number, reducedMotion = false) => storyFits({ width, height, reducedMotion });
  for (const [w, h] of [[390, 844], [375, 629], [360, 640], [768, 1024], [1280, 577], [1440, 900], [1920, 1080]]) assert.equal(v(w, h), true, `${w}x${h}`);
  assert.equal(v(375, 551), false); // iPhone SE in Safari
  assert.equal(v(844, 390), false); // a phone on its side
  assert.equal(v(320, 700), false);
  assert.equal(v(1440, 900, true), false);
});

test("the <head> script decides exactly like storyFits, so hydration never changes the page height", () => {
  for (const width of [320, 359, 360, 390, 719, 720, 1024, 1440]) {
    for (const height of [390, 559, 560, 619, 620, 844, 1080]) {
      for (const reducedMotion of [false, true]) {
        const v = { width, height, reducedMotion };
        assert.equal(runScript(v), storyFits(v) ? "story" : undefined, JSON.stringify(v));
      }
    }
  }
  assert.equal(runScript({ width: 1440, height: 900, reducedMotion: false, supports: false }), undefined);
  for (const s of STORY_SUPPORTS) assert.ok(HOW_STORY_SCRIPT.includes(`CSS.supports("${s}")`), s);
  assert.match(read("app/layout.tsx"), /<head>[\s\S]*HOW_STORY_SCRIPT[\s\S]*<\/head>/);
});

test("scroll progress: 0 before the pin, 1 after the release, linear between", () => {
  assert.deepEqual([900, 1000, 1500, 2000, 2400].map((y) => storyProgress(y, 1000, 1000)), [0, 0, 0.5, 1, 1]);
  assert.equal(storyProgress(500, 0, 0), 0);
});

test("the story animates transform and opacity only, and is off without data-how", () => {
  const frames = [...css.matchAll(/@keyframes (how-[\w-]+) \{([\s\S]*?)\n\}/g)];
  assert.ok(frames.length >= 11);
  for (const [, name, body] of frames) {
    const props = [...body.matchAll(/([a-z-]+):/g)].map((m) => m[1]);
    assert.ok(props.length > 0 && props.every((p) => p === "transform" || p === "opacity"), name);
  }
  assert.match(css, /\.how-scene,\s*\.how-dots \{\s*display: none;/);
  // Every story rule hangs off the attribute the script sets.
  assert.ok(css.includes(`@supports ${SCROLL_TIMELINE} {`));
  for (const m of css.matchAll(/animation-name: how-[\w-]+/g)) {
    const before = css.slice(0, m.index);
    assert.ok(before.lastIndexOf('html[data-how="story"] {') > before.lastIndexOf("\n}\n"), m[0]);
  }
});

test("without JavaScript the cards are visible (the fade-in wrapper would hide them)", () => {
  assert.match(css, /@media \(scripting: none\) \{\s*\.how \.reveal \{\s*opacity: 1;/);
});

test("the pinned headline is as tall as the stage, so it never slides over the step text on release", () => {
  const rule = (s: string) => css.match(new RegExp(`& \\.${s} \\{\\s*position: sticky;[^}]*\\}`))![0];
  for (const s of ["how-stage", "how-head"]) assert.match(rule(s), /top: 0;[\s\S]*height: 100svh;/, s);
});

test("scrolling stays native: one passive scroll listener, nothing on wheel or touch, no layout reads per frame", () => {
  const src = read("components/shop/HowStory.tsx");
  assert.doesNotMatch(src, /wheel|touchmove|touchstart|preventDefault|scrollTo|scrollBy/);
  assert.match(src, /addEventListener\("scroll", onScroll, \{ passive: true \}\)/);
  const frame = src.slice(src.indexOf("const write = () => {"), src.indexOf("const schedule"));
  assert.doesNotMatch(frame, /scrollY|getBoundingClientRect|offset|getComputedStyle|client(Width|Height)/);
  assert.doesNotMatch(src, /fetch\(/);
});

test("the step cards stay the content, in order; the ticket scene is decorative", () => {
  const src = read("components/shop/HowItWorks.tsx");
  const at = ["Pick a card.", "Pay with any token.", "Get your slice."].map((t) => src.indexOf(t));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2]);
  assert.ok(src.indexOf('<ol className="how-cards">') < src.indexOf("<HowScene />"));
  assert.match(read("components/shop/HowStory.tsx"), /<div className="how-scene" aria-hidden>/);
});
