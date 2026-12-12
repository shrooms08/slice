// The Slice catalogue. Plain data, no secrets: safe to import from server and client code.

/** Cashback paid in the stock of the company behind the purchase, as a fraction of the card price. */
export const CASHBACK_RATE = 0.05;

export type Currency = "USD" | "EUR";

export type CatalogueItem = {
  /** URL-safe id, used in /checkout/[item] and the API. */
  id: string;
  /** Name shown in the shop. */
  name: string;
  /** What the buyer actually receives. */
  cardLabel: string;
  featured: boolean;
  bitrefill: {
    productId: string;
    /** Face values Bitrefill sells, in `currency`. */
    packages: readonly number[];
    currency: Currency;
  };
  /** Optional marketing price shown in the shop instead of the package value. */
  displayPrice?: number;
  /** Optional line shown on checkout, e.g. to explain the display price. */
  checkoutNote?: string;
  /**
   * The My Slices headline. "product": the holding as a share of one purchase ("X% of a copy of
   * GTA 6"). "monthly": the holding in months of a subscription at a monthly plan price (Germany).
   * priceCheck: "official" when the price was confirmed on the service's own page (date noted),
   * "example" when it could not be, and the headline then calls it an example plan price.
   */
  slice:
    | { kind: "product"; product: string; price: number; currency: Currency }
    | { kind: "monthly"; service: string; plan: string; monthlyPrice: number; currency: Currency; priceCheck: "official" | "example" };
  stock: {
    company: string;
    /** Token symbol, as in the mint's metadata. */
    symbol: string;
    coingeckoId: string;
    solanaMint: string;
  };
};

export const CATALOGUE = [
  {
    id: "gta-6",
    name: "GTA 6",
    cardLabel: "Xbox gift card (US)",
    featured: true,
    bitrefill: { productId: "xbox-live-usa", packages: [80], currency: "USD" },
    displayPrice: 79.99,
    checkoutNote: "GTA 6 is $79.99. You buy an $80 Xbox card.",
    slice: { kind: "product", product: "GTA 6", price: 79.99, currency: "USD" },
    stock: {
      company: "Take-Two",
      symbol: "TTWO",
      coingeckoId: "take-two-interactive-software-backpack-securities",
      solanaMint: "TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo",
    },
  },
  {
    id: "netflix",
    name: "Netflix",
    cardLabel: "Netflix gift card (Europe)",
    featured: false,
    bitrefill: { productId: "netflix-eu", packages: [25, 50], currency: "EUR" },
    // Not confirmed: netflix.com/de shows only the entry price; the help centre's table follows the visitor's location.
    slice: { kind: "monthly", service: "Netflix", plan: "Standard", monthlyPrice: 13.99, currency: "EUR", priceCheck: "example" },
    stock: {
      company: "Netflix",
      symbol: "NFLXx",
      coingeckoId: "netflix-xstock",
      solanaMint: "XsEH7wWfJJu2ZT3UCFeVfALnVA6CP5ur7Ee11KmzVpL",
    },
  },
  {
    id: "apple",
    name: "Apple",
    cardLabel: "Apple gift card (Germany)",
    featured: false,
    bitrefill: { productId: "itunes-germany", packages: [10, 20, 50], currency: "EUR" },
    // apple.com/de/apple-music, 12 Dec 2026: "11,99 €/Monat (Abo für Einzelpersonen)".
    slice: { kind: "monthly", service: "Apple Music", plan: "Individual", monthlyPrice: 11.99, currency: "EUR", priceCheck: "official" },
    stock: {
      company: "Apple",
      symbol: "AAPLx",
      coingeckoId: "apple-xstock",
      solanaMint: "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
    },
  },
  {
    id: "amazon",
    name: "Amazon",
    cardLabel: "Amazon.de gift card (Germany)",
    featured: false,
    bitrefill: { productId: "amazon_de-germany", packages: [5, 10, 20, 50], currency: "EUR" },
    // amazon.de/amazonprime, 12 Dec 2026: "Danach kostet Prime nur 8,99 € pro Monat".
    slice: { kind: "monthly", service: "Amazon Prime", plan: "Prime", monthlyPrice: 8.99, currency: "EUR", priceCheck: "official" },
    stock: {
      company: "Amazon",
      symbol: "AMZNx",
      coingeckoId: "amazon-xstock",
      solanaMint: "Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg",
    },
  },
  {
    id: "google-play",
    name: "Google Play",
    cardLabel: "Google Play gift card (Germany)",
    featured: false,
    bitrefill: { productId: "google-play-germany", packages: [1, 5, 10, 20], currency: "EUR" },
    // Not confirmed: play.google/play-pass gives no price ("one low monthly price").
    slice: { kind: "monthly", service: "Google Play Pass", plan: "Play Pass", monthlyPrice: 4.99, currency: "EUR", priceCheck: "example" },
    stock: {
      company: "Alphabet",
      symbol: "GOOGLx",
      coingeckoId: "alphabet-xstock",
      solanaMint: "XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN",
    },
  },
] as const satisfies readonly CatalogueItem[];

export type ItemId = (typeof CATALOGUE)[number]["id"];

export function findItem(id: string): CatalogueItem | undefined {
  return CATALOGUE.find((item) => item.id === id);
}

export function isItemPackage(item: CatalogueItem, value: number): boolean {
  return item.bitrefill.packages.includes(value);
}
