import { Suspense } from "react";
import Link from "next/link";
import { HeaderWallet } from "@/components/wallet/HeaderWallet";

export function SiteHeader() {
  return (
    <header className="site-header flex flex-wrap items-center justify-between gap-3 border-b border-foreground/10 px-4 py-3 sm:px-6">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <Link href="/" className="text-xl font-semibold">
          Slice
        </Link>
        <nav aria-label="Main" className="site-nav flex gap-4 text-sm">
          <Link href="/" className="hover:underline">
            Shop
          </Link>
          <Link href="/slices" className="hover:underline">
            My Slices
          </Link>
          <Link href="/demo" className="hover:underline">
            Demo
          </Link>
        </nav>
      </div>
      <Suspense fallback={<div className="h-12" aria-hidden />}>
        <HeaderWallet />
      </Suspense>
    </header>
  );
}
