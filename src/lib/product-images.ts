// Product photos for the ticket image slot. Portable: used by the app, the tests and
// scripts/images-check.mjs. Photos live in public/products/, one per item, named by item id.
// An item shows its photo only when its entry below is complete (and the file loads);
// otherwise the slot keeps the item's dotted object.

/** Sources and licences a product photo may come from. Nothing else is accepted. */
export const ALLOWED_SOURCES = ["unsplash.com", "pexels.com", "commons.wikimedia.org"] as const;
export const ALLOWED_LICENCES = ["Unsplash License", "Pexels License", "Public domain", "CC0 1.0", "CC BY 2.0", "CC BY 3.0", "CC BY 4.0", "CC BY-SA 2.0", "CC BY-SA 3.0", "CC BY-SA 4.0"] as const;

export type ProductImage = {
  /** Catalogue item id; the file is named after it (e.g. "netflix.jpg"). */
  itemId: string;
  /** File name in public/products/. */
  file: string;
  alt: string;
  /** The photo's own page, where its licence was read. */
  sourceUrl: string;
  author: string;
  licence: (typeof ALLOWED_LICENCES)[number] | string;
  licenceUrl: string;
  /** Credit line as shown in the README, e.g. "Photo by Jane Doe on Unsplash". */
  credit: string;
  /** Optional focal point for the crop (CSS object-position), when the subject is off centre. */
  position?: string;
};

/**
 * Approved photos. Each was approved before being added; its licence was read on its own page.
 * Changes made: resized to 800px on the long edge; shown in greyscale with raised contrast (CSS).
 */
export const PRODUCT_IMAGES: ProductImage[] = [
  {
    itemId: "gta-6",
    file: "gta-6.jpg",
    alt: "A game console standing on a desk shelf with its controller in front of it",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Xbox_Series_X_mit_Controller.jpg",
    author: "Der. Bellemer",
    licence: "CC BY-SA 4.0",
    licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
    credit: "Photo by Der. Bellemer, via Wikimedia Commons, CC BY-SA 4.0 (resized, shown in greyscale; this version is also CC BY-SA 4.0)",
    position: "50% 78%",
  },
  {
    itemId: "netflix",
    file: "netflix.jpg",
    alt: "A living room television showing the Netflix start screen",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Netflix_Streaming_(40845736773).jpg",
    author: "Ajay Suresh",
    licence: "CC BY 2.0",
    licenceUrl: "https://creativecommons.org/licenses/by/2.0/",
    credit: "Photo by Ajay Suresh, via Wikimedia Commons, CC BY 2.0 (resized, shown in greyscale)",
    position: "18% 28%",
  },
  {
    itemId: "apple",
    file: "apple.jpg",
    alt: "An iPhone lying on paper, its home screen showing the App Store and other apps",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:IPhone_Home_Screen_(23724266304).jpg",
    author: "freestocks.org",
    licence: "CC0 1.0",
    licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    credit: "Photo by freestocks.org, via Wikimedia Commons, CC0 1.0 (resized, shown in greyscale)",
  },
];

const REQUIRED: (keyof ProductImage)[] = ["itemId", "file", "alt", "sourceUrl", "author", "licence", "licenceUrl", "credit"];

/** What is wrong with an entry; empty when it is complete and allowed. */
export function entryProblems(e: Partial<ProductImage>): string[] {
  const problems: string[] = [];
  for (const k of REQUIRED) if (typeof e[k] !== "string" || !String(e[k]).trim()) problems.push(`missing ${k}`);
  if (e.licence && !(ALLOWED_LICENCES as readonly string[]).includes(e.licence)) problems.push(`licence not allowed: ${e.licence}`);
  if (e.sourceUrl) {
    let host = "";
    try {
      host = new URL(e.sourceUrl).hostname.replace(/^www\./, "");
    } catch {
      problems.push("sourceUrl is not a URL");
    }
    if (host && !ALLOWED_SOURCES.some((s) => host === s || host.endsWith(`.${s}`))) problems.push(`source not allowed: ${host}`);
  }
  if (e.file && e.itemId && !e.file.startsWith(`${e.itemId}.`)) problems.push("file must be named by item id");
  if (e.file && !/\.(jpe?g|webp|png|avif)$/i.test(e.file)) problems.push("file must be an image");
  return problems;
}

/** The item's photo when its entry is complete, otherwise null (the slot shows the dotted object). */
export function productImageFor(itemId: string, manifest: readonly Partial<ProductImage>[] = PRODUCT_IMAGES): ProductImage | null {
  const e = manifest.find((m) => m.itemId === itemId);
  return e && entryProblems(e).length === 0 ? (e as ProductImage) : null;
}
