"use client";

/**
 * Deep links that open the current page inside a wallet's in-app browser. Formats checked against
 * each wallet's current docs (Dec 2026):
 *   Phantom  https://phantom.com/ul/browse/<url>?ref=<ref>   (docs.phantom.com, "Browse")
 *   Solflare https://solflare.com/ul/v1/browse/<url>?ref=<ref> (docs.solflare.com, "Browse")
 * Both values URL-encoded: url = this page, ref = this site's origin.
 */
export function walletBrowseLinks(href: string, origin: string) {
  const url = encodeURIComponent(href);
  const ref = encodeURIComponent(origin);
  return {
    phantom: `https://phantom.com/ul/browse/${url}?ref=${ref}`,
    solflare: `https://solflare.com/ul/v1/browse/${url}?ref=${ref}`,
  };
}

/** Rendered only in the browser (inside the client-only checkout), so window is available. */
export function OpenInWallet() {
  const links = walletBrowseLinks(window.location.href, window.location.origin);
  return (
    <section className="pay grain open-in-wallet">
      <div className="flex flex-col gap-1.5 px-1.5 pt-1.5">
        <span className="text-[17px] font-semibold tracking-[-0.01em]">Open Slice in your wallet app</span>
        <span className="text-sm leading-[1.45] text-[var(--grey-200)]">
          Slice pays from a Solana wallet. Open this page in your wallet&apos;s browser to continue.
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <a href={links.phantom} className="btn btn-light text-[15px]">
          Open in Phantom
        </a>
        <a href={links.solflare} className="btn btn-light text-[15px]">
          Open in Solflare
        </a>
      </div>
    </section>
  );
}
