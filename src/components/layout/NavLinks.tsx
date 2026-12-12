"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Shop", match: (p: string) => p === "/" || p.startsWith("/checkout") },
  { href: "/slices", label: "My Slices", match: (p: string) => p.startsWith("/slices") || p.startsWith("/orders") },
  { href: "/demo", label: "Demo", match: (p: string) => p.startsWith("/demo") },
];

/** The links with the current page marked. Reads the URL, so it renders inside a Suspense boundary. */
export function NavLinks() {
  return <NavLinkList path={usePathname() ?? null} />;
}

/** The same links with nothing marked: the fallback while the URL is not known yet. */
export function NavLinkList({ path }: { path: string | null }) {
  return (
    <nav aria-label="Main" className="site-nav flex gap-0.5">
      {LINKS.map((l) => (
        <Link key={l.href} href={l.href} className="nav-link" aria-current={path != null && l.match(path) ? "page" : undefined}>
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
