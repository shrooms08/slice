// The Slice catalogue. Plain data, no secrets: safe to import from server and client code.

/** Cashback paid in the stock of the company behind the purchase, as a fraction of the card price. */
export const CASHBACK_RATE = 0.05;

export type Currency = "USD" | "EUR";

export const CATEGORIES = ["Gaming", "Streaming", "Shopping", "Food and drink", "Travel", "Other"] as const;
export type Category = (typeof CATEGORIES)[number];

/** The original five, shown in the shop's "Featured" row (GTA 6 first). */
export const FEATURED_IDS = ["gta-6", "netflix", "apple", "amazon", "google-play"] as const;

export type CatalogueItem = {
  /** URL-safe id, used in /checkout/[item] and the API. */
  id: string;
  /** Name shown in the shop. */
  name: string;
  /** What the buyer actually receives. */
  cardLabel: string;
  featured: boolean;
  category: Category;
  /** Where the card redeems, as shown on its tile ("Germany", "Europe", "US"). */
  region: string;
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
    | { kind: "monthly"; service: string; plan: string; monthlyPrice: number; currency: Currency; priceCheck: "official" | "example" }
    /** The holding as a share of the card's smallest denomination. No invented plan prices. */
    | { kind: "card"; brand: string };
  stock: {
    company: string;
    /** Token symbol, as in the mint's metadata. */
    symbol: string;
    coingeckoId: string;
    solanaMint: string;
    /** Read from the mint on mainnet (scripts/catalogue-discover.mjs). */
    decimals: number;
    tokenProgram: "token" | "token-2022";
  };
};

export const CATALOGUE = [
  {
    id: "gta-6",
    name: "GTA 6",
    cardLabel: "Xbox gift card (US)",
    featured: true,
    category: "Gaming",
    region: "US",
    bitrefill: { productId: "xbox-live-usa", packages: [80], currency: "USD" },
    displayPrice: 79.99,
    checkoutNote: "GTA 6 is $79.99. You buy an $80 Xbox card.",
    slice: { kind: "product", product: "GTA 6", price: 79.99, currency: "USD" },
    stock: {
      company: "Take-Two",
      symbol: "TTWO",
      coingeckoId: "take-two-interactive-software-backpack-securities",
      solanaMint: "TTWofwAge91oFhZs7kpQdyrVRkmevgM88xijGvQFbKo",
      decimals: 6,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "netflix",
    name: "Netflix",
    cardLabel: "Netflix gift card (Europe)",
    featured: false,
    category: "Streaming",
    region: "Europe",
    bitrefill: { productId: "netflix-eu", packages: [25, 50], currency: "EUR" },
    // Not confirmed: netflix.com/de shows only the entry price; the help centre's table follows the visitor's location.
    slice: { kind: "monthly", service: "Netflix", plan: "Standard", monthlyPrice: 13.99, currency: "EUR", priceCheck: "example" },
    stock: {
      company: "Netflix",
      symbol: "NFLXx",
      coingeckoId: "netflix-xstock",
      solanaMint: "XsEH7wWfJJu2ZT3UCFeVfALnVA6CP5ur7Ee11KmzVpL",
      decimals: 8,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "apple",
    name: "Apple",
    cardLabel: "Apple gift card (Germany)",
    featured: false,
    category: "Shopping",
    region: "Germany",
    bitrefill: { productId: "itunes-germany", packages: [10, 20, 50], currency: "EUR" },
    // apple.com/de/apple-music, 12 Dec 2026: "11,99 €/Monat (Abo für Einzelpersonen)".
    slice: { kind: "monthly", service: "Apple Music", plan: "Individual", monthlyPrice: 11.99, currency: "EUR", priceCheck: "official" },
    stock: {
      company: "Apple",
      symbol: "AAPLx",
      coingeckoId: "apple-xstock",
      solanaMint: "XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp",
      decimals: 8,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "amazon",
    name: "Amazon",
    cardLabel: "Amazon.de gift card (Germany)",
    featured: false,
    category: "Shopping",
    region: "Germany",
    bitrefill: { productId: "amazon_de-germany", packages: [5, 10, 20, 50], currency: "EUR" },
    // amazon.de/amazonprime, 12 Dec 2026: "Danach kostet Prime nur 8,99 € pro Monat".
    slice: { kind: "monthly", service: "Amazon Prime", plan: "Prime", monthlyPrice: 8.99, currency: "EUR", priceCheck: "official" },
    stock: {
      company: "Amazon",
      symbol: "AMZNx",
      coingeckoId: "amazon-xstock",
      solanaMint: "Xs3eBt7uRfJX8QUs4suhyU8p2M6DoUDrJyWBa8LLZsg",
      decimals: 8,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "google-play",
    name: "Google Play",
    cardLabel: "Google Play gift card (Germany)",
    featured: false,
    category: "Other",
    region: "Germany",
    bitrefill: { productId: "google-play-germany", packages: [1, 5, 10, 20], currency: "EUR" },
    // Not confirmed: play.google/play-pass gives no price ("one low monthly price").
    slice: { kind: "monthly", service: "Google Play Pass", plan: "Play Pass", monthlyPrice: 4.99, currency: "EUR", priceCheck: "example" },
    stock: {
      company: "Alphabet",
      symbol: "GOOGLx",
      coingeckoId: "alphabet-xstock",
      solanaMint: "XsCPL9dNWBMvFtTmwcCA5v3xWPSMEBCszbQdiLLq6aN",
      decimals: 8,
      tokenProgram: "token-2022",
    },
  },
  // ---- Added by scripts/catalogue-discover.mjs: owned brand, in stock, priced, liquid, mint read on mainnet ----
  {
    id: "xbox-credit",
    name: "Xbox credit",
    cardLabel: "Xbox gift card (US)",
    featured: false,
    category: "Gaming",
    region: "US",
    bitrefill: { productId: "xbox-live-usa", packages: [10, 25, 50], currency: "USD" },
    slice: { kind: "card", brand: "Xbox" },
    stock: {
      company: "Microsoft",
      symbol: "MSFTx",
      coingeckoId: "microsoft-xstock",
      solanaMint: "XspzcW1PRtgf6Wj92HCiZdjzKCyFekVD8P5Ueh3dRMX",
      decimals: 8,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "meta-quest",
    name: "Meta Quest",
    cardLabel: "Meta Quest gift card (Germany)",
    featured: false,
    category: "Gaming",
    region: "Germany",
    bitrefill: { productId: "meta-quest-germany", packages: [15, 25, 50], currency: "EUR" },
    slice: { kind: "card", brand: "Meta Quest" },
    stock: {
      company: "Meta",
      symbol: "META",
      coingeckoId: "meta-platforms-backpack-securities",
      solanaMint: "METAaH6MMZZgy2CTEJq3QdNi7AFVTV3NxHFBfFgLEDd",
      decimals: 6,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "gamestop",
    name: "GameStop",
    cardLabel: "GameStop gift card (US)",
    featured: false,
    category: "Gaming",
    region: "US",
    bitrefill: { productId: "gamestop-usa", packages: [10, 20, 50], currency: "USD" },
    slice: { kind: "card", brand: "GameStop" },
    stock: {
      company: "GameStop",
      symbol: "GMEx",
      coingeckoId: "gamestop-xstock",
      solanaMint: "Xsf9mBktVB9BSU5kf4nHxPq5hCBJ2j2ui3ecFGxPRGc",
      decimals: 8,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "roblox",
    name: "Roblox",
    cardLabel: "Roblox gift card (Europe)",
    featured: false,
    category: "Gaming",
    region: "Europe",
    bitrefill: { productId: "roblox-european-union", packages: [10, 20, 40], currency: "EUR" },
    slice: { kind: "card", brand: "Roblox" },
    stock: {
      company: "Roblox",
      symbol: "RBLX",
      coingeckoId: "roblox-backpack-securities",
      solanaMint: "RBLXDGRD64AtRamHMFVcjqne3Ar7NLWtFtYNtsrf1cE",
      decimals: 6,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "nike",
    name: "Nike",
    cardLabel: "Nike gift card (Germany)",
    featured: false,
    category: "Shopping",
    region: "Germany",
    bitrefill: { productId: "nike-germany", packages: [10, 20, 50], currency: "EUR" },
    slice: { kind: "card", brand: "Nike" },
    stock: {
      company: "Nike",
      symbol: "NKE",
      coingeckoId: "nike-backpack-securities",
      solanaMint: "NKEda5nHhNGgjrE9nDdMvaEmkmJ96qqxzBVZEcKmjSg",
      decimals: 6,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "lululemon",
    name: "lululemon",
    cardLabel: "lululemon gift card (US)",
    featured: false,
    category: "Shopping",
    region: "US",
    bitrefill: { productId: "lululemon-usa", packages: [25, 50, 75], currency: "USD" },
    slice: { kind: "card", brand: "lululemon" },
    stock: {
      company: "lululemon",
      symbol: "LULU",
      coingeckoId: "lululemon-athletica-inc-backpack-securities",
      solanaMint: "LULUmT9VMttkfAJE236LXJcYJ2tTP7nunrSWR5G1BdS",
      decimals: 6,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "1-800-flowers",
    name: "1-800-Flowers",
    cardLabel: "1-800-Flowers.com gift card (US)",
    featured: false,
    category: "Shopping",
    region: "US",
    bitrefill: { productId: "1-800-flowers-com-usa", packages: [10, 20, 50], currency: "USD" },
    slice: { kind: "card", brand: "1-800-Flowers" },
    stock: {
      company: "1-800-Flowers",
      symbol: "FLWS",
      coingeckoId: "1-800-flowers-com-backpack-securities",
      solanaMint: "FLWSojG1gB5VStYR3Sb4nQFRt43UBYkqih1j2CpVLqgd",
      decimals: 6,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "krispy-kreme",
    name: "Krispy Kreme",
    cardLabel: "Krispy Kreme gift card (US)",
    featured: false,
    category: "Food and drink",
    region: "US",
    bitrefill: { productId: "krispy-kreme-usa", packages: [5, 10, 20], currency: "USD" },
    slice: { kind: "card", brand: "Krispy Kreme" },
    stock: {
      company: "Krispy Kreme",
      symbol: "DNUT",
      coingeckoId: "krispy-kreme-inc-common-stock-backpack-securities",
      solanaMint: "DNUTsCvKbKwu2RM72cUuW3TD9YpzArzACcqYQssjPLSk",
      decimals: 6,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "southwest",
    name: "Southwest Airlines",
    cardLabel: "Southwest Airlines gift card (US)",
    featured: false,
    category: "Travel",
    region: "US",
    bitrefill: { productId: "southwest-airlines-usa", packages: [50, 100], currency: "USD" },
    slice: { kind: "card", brand: "Southwest" },
    stock: {
      company: "Southwest Airlines",
      symbol: "LUV",
      coingeckoId: "southwest-airlines-co-backpack-securities",
      solanaMint: "LUV9GB51PNZNRyzzyYK3rtqFfvDvWtRiXZ34wVq2HrX",
      decimals: 6,
      tokenProgram: "token-2022",
    },
  },
  {
    id: "amc-theatres",
    name: "AMC Theatres",
    cardLabel: "AMC Theatres gift card (US)",
    featured: false,
    category: "Other",
    region: "US",
    bitrefill: { productId: "amc-theatres-usa", packages: [10, 20, 40], currency: "USD" },
    slice: { kind: "card", brand: "AMC Theatres" },
    stock: {
      company: "AMC Entertainment",
      symbol: "AMC",
      coingeckoId: "amc-entertainment-backpack-securities",
      solanaMint: "AMC1qwR9KhiyrQBRPrxnfo4JfMeMZqEBvt5tgTytNNoc",
      decimals: 6,
      tokenProgram: "token-2022",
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
