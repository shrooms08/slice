import { Suspense } from "react";
import Link from "next/link";
import { Logo } from "@/components/brand/Logo";
import { HeaderWallet } from "@/components/wallet/HeaderWallet";
import { NavLinkList, NavLinks } from "./NavLinks";

/** Floating glass pill nav, sticky at the top, over the first panel. */
export function SiteHeader() {
  return (
    <div className="nav-wrap site-header">
      <header className="nav grain">
        <Link href="/" aria-label="Slice home" className="nav-logo">
          <Logo navTarget />
        </Link>
        <Suspense fallback={<NavLinkList path={null} />}>
          <NavLinks />
        </Suspense>
        <div className="flex-1" />
        <Suspense fallback={<div className="h-11 w-11" aria-hidden />}>
          <HeaderWallet />
        </Suspense>
      </header>
    </div>
  );
}
