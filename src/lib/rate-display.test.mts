import { test } from "node:test";
import assert from "node:assert/strict";
import { CATALOGUE } from "./catalogue.ts";
import { boostCovered, displayRate } from "./rate-display.ts";

test("pool has budget (or not loaded yet): tiles show the full rate", () => {
  assert.deepEqual(displayRate("gta-6", true), { rate: 0.05, paused: false });
  assert.deepEqual(displayRate("nike", true), { rate: 0.03, paused: false });
  assert.deepEqual(displayRate("apple", undefined), { rate: 0.02, paused: false });
});

test("pool cannot cover the boost: tiles show the base rate, boost paused", () => {
  assert.deepEqual(displayRate("gta-6", false), { rate: 0.01, paused: true });
  assert.deepEqual(displayRate("nike", false), { rate: 0.01, paused: true });
});

test("coverage per brand: a 4% boost can pause while a 1% boost still fits; never partial", () => {
  // $0.0005 left, TEST MODE charge $0.02: 4% boost = $0.0008 (no), 2% = $0.0004 (yes), 1% = $0.0002 (yes).
  assert.equal(boostCovered(0.0005, 0.02, 0.04), false);
  assert.equal(boostCovered(0.0005, 0.02, 0.02), true);
  assert.equal(boostCovered(0.0005, 0.02, 0.01), true);
  assert.equal(boostCovered(0.0008, 0.02, 0.04), true, "exactly enough");
  assert.equal(boostCovered(0, 0.02, 0.01), false, "empty pool");
});

test("the Highest rate sort uses the rate shown: paused brands drop to the base rate", () => {
  const covered = (id: string) => !["gta-6", "lululemon", "krispy-kreme", "1-800-flowers", "amc-theatres"].includes(id);
  const shown = (id: string) => displayRate(id, covered(id)).rate;
  const sorted = [...CATALOGUE].sort((a, b) => shown(b.id) - shown(a.id)).map((i) => i.id);
  assert.deepEqual(sorted.slice(0, 5), ["meta-quest", "gamestop", "roblox", "nike", "southwest"]);
  assert.ok(sorted.slice(-5).every((id) => shown(id) === 0.01));
});
