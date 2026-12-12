#!/usr/bin/env node
// Checks the product photos against their manifest (src/lib/product-images.ts). Fails when an
// entry is missing its file, source, author or licence (or uses a source or licence that is not
// allowed), or when a file in public/products/ has no entry.
//   npm run images:check
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCT_IMAGES, entryProblems } from "../src/lib/product-images.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "public", "products");
const files = existsSync(dir) ? readdirSync(dir).filter((f) => !f.startsWith(".")) : [];
const problems = [];

for (const e of PRODUCT_IMAGES) {
  for (const p of entryProblems(e)) problems.push(`${e.itemId || "(no item id)"}: ${p}`);
  if (e.file && !files.includes(e.file)) problems.push(`${e.itemId}: file public/products/${e.file} is missing`);
}
const ids = PRODUCT_IMAGES.map((e) => e.itemId);
for (const id of new Set(ids)) if (ids.filter((x) => x === id).length > 1) problems.push(`${id}: more than one entry`);
for (const f of files) if (!PRODUCT_IMAGES.some((e) => e.file === f)) problems.push(`public/products/${f} has no manifest entry`);

if (problems.length) {
  console.error(`images:check failed (${problems.length}):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`images:check ok: ${PRODUCT_IMAGES.length} photo(s), every entry complete, every file listed.`);
