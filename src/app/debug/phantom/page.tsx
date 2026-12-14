import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { PhantomDebug } from "@/components/debug/PhantomDebug";
import { debugAllowed } from "@/lib/debug-phantom";
import { isTestMode } from "@/lib/server/env";

// Private test page (not linked anywhere): builds Phantom transaction variants and asks the wallet
// to sign them only. TEST_MODE only.
export const metadata: Metadata = {
  title: "Phantom debug",
  robots: { index: false, follow: false, nocache: true },
};

export default function PhantomDebugPage() {
  return (
    <section className="panel panel-dark panel-first grain">
      <div className="inner">
        <Suspense fallback={<p className="body-dark">Loading…</p>}>
          <Gate />
        </Suspense>
      </div>
    </section>
  );
}

async function Gate() {
  await connection();
  if (!debugAllowed(isTestMode())) return <p className="body-dark">Not available.</p>;
  return <PhantomDebug />;
}
