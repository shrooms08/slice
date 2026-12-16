// Home "How it works": whether the pinned scroll story runs, or the three static cards show.
// Portable (no imports): shared by the <head> script, the client driver and the tests.

/** Below this width the site itself is not designed for; keep the cards. */
export const STORY_MIN_WIDTH = 360;
/**
 * Smallest viewport height the pinned stage fits in, from what it holds: the nav pill, the ticket,
 * the token row, the step text and (phones, under 720px wide) the bottom bar.
 */
export const STORY_MIN_HEIGHT = { phone: 620, wide: 560 } as const;

export function storyMinHeight(width: number): number {
  return width < 720 ? STORY_MIN_HEIGHT.phone : STORY_MIN_HEIGHT.wide;
}

/** The story runs only where its stage fits and motion is welcome. Otherwise: the static cards. */
export function storyFits(v: { width: number; height: number; reducedMotion: boolean }): boolean {
  return !v.reducedMotion && v.width >= STORY_MIN_WIDTH && v.height >= storyMinHeight(v.width);
}

/** CSS the stage cannot do without. Older browsers keep the static cards. */
export const STORY_SUPPORTS = ["height: 1svh", "overflow: clip"] as const;

/** Browsers that can run the story's keyframes straight from the scroll position, without JavaScript. */
export const SCROLL_TIMELINE = "(animation-timeline: view()) and (animation-range: contain 0% contain 100%)";

/**
 * Runs in <head> before the first paint, so the section has its final height from the first frame
 * and hydration never changes it: marks <html data-how="story"> when storyFits() says so. Without
 * JavaScript the mark is never set and the static cards show.
 */
export const HOW_STORY_SCRIPT =
  `(function(){try{var w=innerWidth,h=innerHeight;window.__sliceHowW=w;` +
  `if(w>=${STORY_MIN_WIDTH}&&h>=(w<720?${STORY_MIN_HEIGHT.phone}:${STORY_MIN_HEIGHT.wide})&&!matchMedia("(prefers-reduced-motion: reduce)").matches` +
  STORY_SUPPORTS.map((s) => `&&CSS.supports("${s}")`).join("") +
  `)document.documentElement.setAttribute("data-how","story")}catch(e){}})()`;

/** Scroll progress through the pinned stage, 0 to 1. */
export function storyProgress(scrollY: number, top: number, travel: number): number {
  if (travel <= 0) return 0;
  return Math.min(1, Math.max(0, (scrollY - top) / travel));
}
