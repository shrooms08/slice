import { Suspense } from "react";
import Link from "next/link";
import { HeaderWallet } from "@/components/wallet/HeaderWallet";

export function SiteHeader() {
  return (
    <header className="site-header flex items-center justify-between border-b border-foreground/10 px-6 py-4">
      <Link href="/" className="text-xl font-semibold">
        Slice
      </Link>
      <Suspense fallback={<div className="h-12" aria-hidden />}>
        <HeaderWallet />
      </Suspense>
    </header>
  );
}
