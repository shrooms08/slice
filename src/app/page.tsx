import { Suspense } from "react";
import { WalletPanel } from "@/components/wallet/WalletPanel";

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-8 px-6 py-24 text-center">
      <header className="flex flex-col gap-3">
        <h1 className="text-5xl font-semibold tracking-tight">Slice</h1>
        <p className="max-w-md text-lg text-foreground/70">
          Buy what you love with any token. Get a slice of the company behind it.
        </p>
      </header>
      <Suspense fallback={<div className="h-12" aria-hidden />}>
        <WalletPanel />
      </Suspense>
    </main>
  );
}
