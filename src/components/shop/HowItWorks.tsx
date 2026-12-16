import { maxFullRate, ratePercent } from "@/lib/catalogue";
import { HowScene, HowStoryDriver } from "@/components/shop/HowStory";
import { Reveal } from "@/components/ui/motion";

const STEPS = [
  { tag: "CARD", title: "Pick a card.", body: "Games, streaming, apps and shopping. Things you already pay for." },
  { tag: "TOKEN", title: "Pay with any token.", body: "Use whatever is in your wallet. You see the exact amount before you approve." },
  { tag: "STOCK", title: "Get your slice.", body: `Up to ${ratePercent(maxFullRate())} of the price comes back as stock in the company behind the card.` },
];

/** Faint line art behind the headline: a wheel cut into wedges, with concentric arcs. */
function Wheel() {
  const spokes = Array.from({ length: 6 }, (_, i) => (i * Math.PI) / 6);
  return (
    <svg className="how-wheel" viewBox="-300 -300 600 600" aria-hidden focusable="false">
      {[90, 160, 230, 296].map((r) => (
        <circle key={r} r={r} />
      ))}
      {spokes.map((a, i) => (
        <line key={i} x1={-296 * Math.cos(a)} y1={-296 * Math.sin(a)} x2={296 * Math.cos(a)} y2={296 * Math.sin(a)} />
      ))}
    </svg>
  );
}

/**
 * How it works: a monospace label, a two-part headline and three step cards.
 *
 * The cards are the content, always in this order. Where the pinned story runs (<html
 * data-how="story">, see src/lib/how-story.ts) .how-run becomes a tall scroll track, .how-stage
 * sticks to the screen, the same cards become the step text that cross-fades, and the ticket scene
 * shows beside them. Everywhere else the wrappers are plain blocks and the cards look as designed.
 */
export function HowItWorks() {
  return (
    <section className="how panel panel-light grain relative">
      <Wheel />
      <div className="how-grid inner relative">
        <div className="how-head">
          <p className="how-label">HOW IT WORKS</p>
          <h2 className="t-h1 mt-5">
            Three steps.
            <br />
            <span className="how-muted">One slice.</span>
          </h2>
        </div>
        <div className="how-run">
          <div className="how-stage">
            <ol className="how-cards">
              {STEPS.map((s, i) => (
                <li key={s.tag} className={`how-step how-step-${i + 1}`}>
                  <Reveal delay={i * 90} className="h-full">
                    <div className="how-card">
                      <div className="how-card-top">
                        <span>
                          0{i + 1} / 0{STEPS.length}
                        </span>
                        <span>{s.tag}</span>
                      </div>
                      <h3 className="how-card-title">{s.title}</h3>
                      <p className="how-card-body">{s.body}</p>
                    </div>
                  </Reveal>
                </li>
              ))}
            </ol>
            <div className="how-dots" aria-hidden>
              {STEPS.map((s, i) => (
                <span key={s.tag}>
                  <span className={`how-dot-on how-dot-${i + 1}`} />
                </span>
              ))}
            </div>
            <HowScene />
            <HowStoryDriver />
          </div>
        </div>
      </div>
    </section>
  );
}
