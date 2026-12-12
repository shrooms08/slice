import Link from "next/link";
import { CATALOGUE } from "@/lib/catalogue";
import { CheckoutPreview } from "@/components/shop/CheckoutPreview";
import { ObjectRow } from "@/components/shop/ObjectRow";
import { ShopTicket } from "@/components/shop/ShopTicket";
import { DriftStub } from "@/components/ui/DriftStub";
import { Reveal } from "@/components/ui/motion";

// Shop (home): hero, how it works, the cards. Phone first.
export default function ShopPage() {
  const featured = CATALOGUE.find((item) => item.featured)!;
  const others = CATALOGUE.filter((item) => !item.featured);
  return (
    <>
      <section className="shop-hero panel panel-dark panel-first grain relative">
        <DriftStub tag="SLICE 01 · 5.00% · TTWO" style={{ left: "6%", bottom: "8%", "--dur": "38s", "--delay": "-12s" } as React.CSSProperties} />
        <DriftStub tag="SLICE 02 · 5.00% · NFLX" style={{ left: "44%", top: "12%", "--dur": "46s", "--delay": "-16s", "--dx": "-26px", "--r": "4deg" } as React.CSSProperties} />
        <div className="inner relative grid items-center gap-8 min-[720px]:grid-cols-[1fr_auto]">
          <div className="flex flex-col gap-6">
            <h1 className="t-hero">
              Any token in.
              <br />
              <span className="muted-dark">A slice out.</span>
            </h1>
            <p className="t-body-lg body-dark max-w-[30ch]">Gift cards for things you already buy. 5% back in stock.</p>
            <div className="desktop-only flex items-center gap-6">
              <a href="#shop" className="btn btn-primary">
                Shop
              </a>
              <Link href="/demo" className="link-under text-[17px] font-semibold">
                See a demo
              </Link>
            </div>
          </div>
          <CheckoutPreview />
          <div className="phone-only">
            <Reveal>
              <ShopTicket item={featured} />
            </Reveal>
          </div>
        </div>
      </section>

      <ObjectRow />

      <section className="how panel panel-light grain">
        <div className="inner">
          <p className="label-light mb-4">How it works</p>
          <ol className="border-t border-black/10">
            {["Pick a card.", "Pay with any token.", "Get your slice."].map((line) => (
              <li key={line} className="t-h2 border-b border-black/10 py-[clamp(14px,2.4cqw,28px)]">
                {line}
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="shop" className="shop panel panel-dark grain scroll-mt-24">
        <div className="inner flex flex-col gap-8">
          <h2 className="t-h1">
            Cards you already buy.
            <br />
            <span className="muted-dark">Each with a slice.</span>
          </h2>
          <div className="grid gap-5 min-[720px]:grid-cols-3 min-[720px]:items-start">
            <div className="desktop-only">
              <Reveal>
                <ShopTicket item={featured} tag="Featured" />
              </Reveal>
            </div>
            <div className="grid gap-5 min-[720px]:col-span-2 min-[720px]:grid-cols-2">
              {others.map((item, i) => (
                <Reveal key={item.id} delay={i * 70}>
                  <ShopTicket item={item} />
                </Reveal>
              ))}
            </div>
          </div>
        </div>
      </section>
      <div className="dock phone-only">
        <div className="dock-bar">
          <Link href="/demo" className="btn btn-ghost text-off-white" style={{ color: "var(--off-white)" }}>
            See a demo
          </Link>
          <a href="#shop" className="btn btn-primary flex-1">
            Shop
          </a>
        </div>
      </div>
    </>
  );
}
