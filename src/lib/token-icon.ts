// Token icons. Portable: used by the server (to vet CoinGecko's image URLs) and the browser.
// Icons only ever come from CoinGecko's API responses; anything else falls back to a badge.

/** Hosts CoinGecko serves token images from (the same list is allowed in next.config). */
export const ICON_HOSTS = ["coin-images.coingecko.com", "assets.geckoterminal.com"] as const;

/**
 * The icon URL if it is a usable CoinGecko image: https, on a CoinGecko image host, and not the
 * "missing" placeholder CoinGecko returns for tokens without an image. Otherwise null.
 */
export function iconUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (!(ICON_HOSTS as readonly string[]).includes(url.hostname)) return null;
  if (/missing(_\w+)?\.png$/i.test(url.pathname)) return null;
  return url.toString();
}

/** The fallback badge text: the token's first two letters or digits, upper case ("TT", "SO"). */
export function tokenInitials(symbol: string | null | undefined): string {
  const letters = (symbol ?? "").replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase();
  return letters || "?";
}
