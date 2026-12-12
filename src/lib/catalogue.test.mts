import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOGUE, CATEGORIES, FEATURED_IDS } from "./catalogue.ts";
import { headline } from "./slices.ts";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

test("every catalogue item has a coin id, mint, decimals, token program, region and category", () => {
  for (const item of CATALOGUE) {
    const where = `item "${item.id}"`;
    assert.ok(item.stock.coingeckoId.trim(), `${where}: coin id`);
    assert.match(item.stock.solanaMint, BASE58, `${where}: Solana mint`);
    assert.ok(Number.isInteger(item.stock.decimals) && item.stock.decimals >= 0 && item.stock.decimals <= 18, `${where}: decimals`);
    assert.ok(["token", "token-2022"].includes(item.stock.tokenProgram), `${where}: token program`);
    assert.ok(item.region.trim(), `${where}: region`);
    assert.ok((CATEGORIES as readonly string[]).includes(item.category), `${where}: category`);
    assert.ok(item.bitrefill.productId.trim() && item.bitrefill.packages.length > 0, `${where}: Bitrefill product and denominations`);
  }
});

test("catalogue stays within the cap, ids are unique, the featured five come first", () => {
  assert.ok(CATALOGUE.length <= 24);
  assert.equal(new Set(CATALOGUE.map((i) => i.id)).size, CATALOGUE.length);
  assert.deepEqual(CATALOGUE.slice(0, 5).map((i) => i.id), [...FEATURED_IDS]);
  // One item per company, except that Take-Two (GTA 6) and Microsoft share the Xbox card.
  const companies = CATALOGUE.map((i) => i.stock.company);
  assert.equal(new Set(companies).size, companies.length);
});

test("new items show the card's denominations, never an invented plan price", () => {
  const nike = CATALOGUE.find((i) => i.id === "nike")!;
  assert.equal(nike.slice.kind, "card");
  // EUR 1.20 is 12% of the smallest Nike card (EUR 10).
  assert.equal(headline(nike, { usd: 1.3, eur: 1.2 }).text, "Your Nike slice is worth 12.0% of a €10 Nike card");
  assert.equal(headline(nike, { usd: 1.3, eur: 1.2 }).basis, null);
});
