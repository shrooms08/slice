"use client";

import { useEffect, useRef } from "react";
import { CATALOGUE, ratePercent } from "@/lib/catalogue";
import { formatMoney } from "@/lib/format";
import { SCROLL_TIMELINE, storyFits, storyProgress, STORY_SUPPORTS } from "@/lib/how-story";
import { SAMPLE_TOKENS } from "@/lib/sample-tokens";
import { objectLabel } from "@/components/shop/ShopTicket";
import { useDisplayRate } from "@/components/ui/poolStatus";
import { StubField, Ticket, TicketPrice } from "@/components/ui/Ticket";
import { StockIcon, TokenIcon, useCoinIcon } from "@/components/ui/TokenIcon";

const ITEM = CATALOGUE.find((i) => i.id === "gta-6")!;
// USDC pays 1:1 for the dollars due, so the example amount is always true.
const TOKEN = SAMPLE_TOKENS.find((t) => t.symbol === "USDC")!;

/**
 * The story's ticket and example token row. Decorative (the step cards carry the content), shown
 * only in story mode. Every moving part is animated by the how-* keyframes in globals.css.
 */
export function HowScene() {
  const { rate, paused } = useDisplayRate(ITEM.id);
  const coinIcon = useCoinIcon(TOKEN.coingeckoId);
  const value = ITEM.bitrefill.packages[0];
  const { currency } = ITEM.bitrefill;
  const back = `${ratePercent(rate)} back`;
  return (
    <div className="how-scene" aria-hidden>
      <div className="how-ticket">
        <Ticket
          itemId={ITEM.id}
          label={objectLabel(ITEM)}
          title={ITEM.name}
          subtitle={ITEM.cardLabel}
          stubClassName="how-stub"
          stub={
            <StubField label="Slice" icon={<StockIcon itemId={ITEM.id} />}>
              <span className="how-back">
                <span className="how-back-dim">{back}</span>
                <span className="how-back-lit accent">{back}</span>
              </span>{" "}
              in <span className="whitespace-nowrap">{ITEM.stock.company} stock</span>
              {paused && <span className="boost-paused">boost paused</span>}
            </StubField>
          }
        >
          <TicketPrice caption="Card value">{formatMoney(value, currency)}</TicketPrice>
        </Ticket>
      </div>
      <div className="how-token token-list">
        <div className="token-row token-row-static" data-selected="true">
          <span className="radio" />
          <TokenIcon src={coinIcon} symbol={TOKEN.symbol} size={28} className="token-row-icon" />
          <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
            <span className="token-name whitespace-nowrap">{TOKEN.name}</span>
            <span className="tag">Suggested</span>
          </span>
          <span className="token-row-right flex flex-col items-end gap-1 text-right">
            <span className="token-cost">
              {value.toFixed(2)} {TOKEN.symbol}
            </span>
            <span className="how-example">Example</span>
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Keeps the story's mode right after load, and drives it where CSS cannot. Renders nothing visible.
 *
 * Mode: the <head> script decided before the first paint (src/lib/how-story.ts). It is decided
 * again when the width, the motion preference or (with a mouse) the height changes. On touch
 * devices a height change alone is the browser's toolbar sliding, which must never re-lay the page.
 *
 * Driving: with CSS scroll timelines the keyframes follow the scroll by themselves. Otherwise the
 * same keyframes are paused CSS animations, and this sets their time from the scroll position: a
 * passive listener notes scrollY, one animation frame writes. Positions are measured only when
 * the layout changes, and nothing runs while the section is off screen or the tab is hidden.
 */
export function HowStoryDriver() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const run = ref.current?.closest<HTMLElement>(".how-run");
    const stage = ref.current?.closest<HTMLElement>(".how-stage");
    if (!run || !stage) return;
    const html = document.documentElement;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
    const supported = STORY_SUPPORTS.every((s) => CSS.supports(s));
    const driven = CSS.supports(SCROLL_TIMELINE);

    let animations: Animation[] = [];
    let top = 0, travel = 0, y = 0, frame = 0;
    let onScreen = false, listening = false;

    const write = () => {
      frame = 0;
      const p = storyProgress(y, top, travel);
      for (const a of animations) a.currentTime = p * (a.effect!.getTiming().duration as number);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(write);
    };
    const onScroll = () => {
      y = window.scrollY;
      schedule();
    };
    const measure = () => {
      top = run.getBoundingClientRect().top + window.scrollY;
      travel = run.offsetHeight - stage.offsetHeight;
      onScroll();
    };
    const listen = () => {
      const want = !driven && onScreen && !document.hidden && html.dataset.how === "story";
      if (want === listening) return;
      listening = want;
      if (want) {
        animations = stage.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation && a.animationName.startsWith("how-"));
        window.addEventListener("scroll", onScroll, { passive: true });
        measure();
      } else {
        window.removeEventListener("scroll", onScroll);
      }
    };

    let width = window.innerWidth;
    const decide = () => {
      width = window.innerWidth;
      const story = supported && storyFits({ width, height: window.innerHeight, reducedMotion: reduced.matches });
      if (story === (html.dataset.how === "story")) return;
      if (story) html.dataset.how = "story";
      else delete html.dataset.how;
      listen();
    };
    const onResize = () => {
      if (window.innerWidth !== width || mouse.matches) decide();
    };
    // Arriving from another page, the window may have changed since the <head> script ran.
    if (mouse.matches || (window as Window & { __sliceHowW?: number }).__sliceHowW !== width) decide();

    window.addEventListener("resize", onResize, { passive: true });
    reduced.addEventListener("change", decide);
    document.addEventListener("visibilitychange", listen);
    const io = driven
      ? null
      : new IntersectionObserver(([e]) => {
          onScreen = e.isIntersecting;
          listen();
        });
    io?.observe(run);
    // Anything above the section can change height (text size, banners): measure again then.
    const ro = driven ? null : new ResizeObserver(() => listening && measure());
    ro?.observe(document.body);
    return () => {
      onScreen = false;
      listen();
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
      reduced.removeEventListener("change", decide);
      document.removeEventListener("visibilitychange", listen);
      io?.disconnect();
      ro?.disconnect();
    };
  }, []);
  return <span ref={ref} hidden />;
}
