import Link from "next/link";
import { CATALOGUE, FEATURED_IDS, maxFullRate, ratePercent } from "@/lib/catalogue";
import { CheckoutPreview } from "@/components/shop/CheckoutPreview";
import { HowItWorks } from "@/components/shop/HowItWorks";
import { ShopBrowser } from "@/components/shop/ShopBrowser";
import { ShopTicket } from "@/components/shop/ShopTicket";
import { HeroFloatsDesktop, HeroFloatsPhone, HeroFloatsTablet } from "@/components/brand/FloatingObject";
import { Hero3DLayer } from "@/components/brand/Hero3DLayer";
import { TopoArt } from "@/components/ui/TopoArt";
import { PauseOffscreen } from "@/components/ui/PauseOffscreen";
import { LivePoolMeter } from "@/components/ui/PoolMeter";
import { Reveal } from "@/components/ui/motion";

// Shop (home): hero, how it works, the cards. Phone first.
export default function ShopPage() {
  // The Featured row: the original five, GTA 6 first (FEATURED_IDS order).
  const [featured, ...others] = FEATURED_IDS.map((id) => CATALOGUE.find((item) => item.id === id)!);
  return (
    <>
      <section className="shop-hero panel panel-dark panel-first grain relative">
        <TopoArt panel="hero" />
        {/* The floats' drift, turn and light sweep pause once the hero is scrolled away. */}
        <PauseOffscreen />
        <Hero3DLayer />
        <div className="inner relative grid items-center gap-8 min-[720px]:grid-cols-[1fr_auto]">
          <div className="relative flex flex-col gap-6">
            <h1 className="t-hero">
              Any token in.
              <br />
              <span className="muted-dark">A slice out.</span>
            </h1>
            <p className="t-body-lg body-dark max-w-[30ch]">Gift cards for things you already buy. Up to {ratePercent(maxFullRate())} back in stock.</p>
            <LivePoolMeter />
            <div className="desktop-only flex items-center gap-6">
              <a href="#shop" className="btn btn-primary">
                Shop
              </a>
              <Link href="/demo" className="link-under text-[17px] font-semibold">
                See a demo
              </Link>
            </div>
            <HeroFloatsPhone />
            <HeroFloatsTablet />
          </div>
          <CheckoutPreview />
          <div className="phone-only">
            <Reveal>
              <ShopTicket item={featured} />
            </Reveal>
          </div>
          <HeroFloatsDesktop />
        </div>
      </section>

      <HowItWorks />

      <section id="shop" className="shop panel panel-dark grain scroll-mt-24">
        <TopoArt panel="shop" />
        <div className="inner flex flex-col gap-8">
          <h2 className="t-h1">
            Cards you already buy.
            <br />
            <span className="muted-dark">Each with a slice.</span>
          </h2>
          <h3 className="t-h3">Featured</h3>
          <div className="grid gap-5 min-[720px]:grid-cols-3">
            {/* The featured ticket spans the full height of the two rows beside it (one column on a phone). */}
            <div className="h-full">
              <Reveal className="h-full">
                <ShopTicket item={featured} tag="Featured" fill />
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
          <h3 className="t-h3 mt-6">All cards</h3>
          <ShopBrowser />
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
