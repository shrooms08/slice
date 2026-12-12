import { test } from "node:test";
import assert from "node:assert/strict";
import { iconUrl, tokenInitials } from "./token-icon.ts";

test("keeps CoinGecko image URLs, including their cache-busting query", () => {
  const u = "https://coin-images.coingecko.com/coins/images/4128/large/solana.png?1718769756";
  assert.equal(iconUrl(u), u);
  assert.equal(iconUrl("https://assets.geckoterminal.com/o6djbxjg7ne8k1swjpybmdvtu11s"), "https://assets.geckoterminal.com/o6djbxjg7ne8k1swjpybmdvtu11s");
});

test("falls back when there is no usable image", () => {
  for (const bad of [null, undefined, "", "   ", 42, "missing.png", "not a url"]) assert.equal(iconUrl(bad), null);
  // CoinGecko's placeholder for tokens without an image.
  assert.equal(iconUrl("https://assets.geckoterminal.com/missing.png"), null);
  assert.equal(iconUrl("https://coin-images.coingecko.com/coins/images/missing_large.png"), null);
  // Only https, only CoinGecko's hosts.
  assert.equal(iconUrl("http://coin-images.coingecko.com/coins/images/1/large/x.png"), null);
  assert.equal(iconUrl("https://example.com/logo.png"), null);
  assert.equal(iconUrl("https://coin-images.coingecko.com.evil.test/x.png"), null);
});

test("fallback badge shows the token's first letters", () => {
  assert.equal(tokenInitials("TTWO"), "TT");
  assert.equal(tokenInitials("NFLXx"), "NF");
  assert.equal(tokenInitials("bonk"), "BO");
  assert.equal(tokenInitials("$WIF"), "WI");
  assert.equal(tokenInitials("J"), "J");
  assert.equal(tokenInitials(""), "?");
  assert.equal(tokenInitials(null), "?");
});
