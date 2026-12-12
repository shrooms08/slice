import { Suspense } from "react";
import { LogoIntro } from "@/components/brand/LogoIntro";

// The logo intro on its own, centred on a dark panel, with Replay (for the demo video).
export default function LogoIntroPage() {
  return (
    <section className="logo-intro-page panel-first">
      <Suspense fallback={null}>
        <LogoIntro mode="stage" />
      </Suspense>
    </section>
  );
}
