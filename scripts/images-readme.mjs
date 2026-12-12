#!/usr/bin/env node
// Writes the "Product images" section of README.md from the manifest (src/lib/product-images.ts).
//   npm run images:readme
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCT_IMAGES } from "../src/lib/product-images.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readme = join(root, "README.md");
const START = "<!-- product-images:start -->";
const END = "<!-- product-images:end -->";

const lines = [
  START,
  "## Product images",
  "",
  "Generated from `src/lib/product-images.ts` by `npm run images:readme`; checked by `npm run images:check`.",
  "Each photo is shown in greyscale in the ticket image slot. Items without a photo show their dotted object.",
  "",
];
if (PRODUCT_IMAGES.length === 0) {
  lines.push("No product photos yet: every item shows its dotted object.");
} else {
  lines.push("| Item | Photo | Author | Source | Licence |", "| --- | --- | --- | --- | --- |");
  for (const e of PRODUCT_IMAGES) {
    lines.push(`| ${e.itemId} | ${e.alt} | ${e.author} | [source](${e.sourceUrl}) | [${e.licence}](${e.licenceUrl}) |`);
  }
  lines.push("", ...PRODUCT_IMAGES.map((e) => `- ${e.credit}`));
}
lines.push(END);
const block = lines.join("\n");

let text = readFileSync(readme, "utf8");
if (text.includes(START) && text.includes(END)) {
  text = text.slice(0, text.indexOf(START)) + block + text.slice(text.indexOf(END) + END.length);
} else {
  text = `${text.trimEnd()}\n\n${block}\n`;
}
writeFileSync(readme, text);
console.log(`README.md: Product images section written (${PRODUCT_IMAGES.length} photo(s)).`);
