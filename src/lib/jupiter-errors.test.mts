import { test } from "node:test";
import assert from "node:assert/strict";
import { isNoRouteResponse } from "./jupiter-errors.ts";

test("Jupiter's live 'No routes found' answer is a no-route error", () => {
  // Exact body returned by GET /swap/v2/build for an input with no route.
  const body = JSON.parse('{"error":"No routes found"}') as { error: string };
  assert.equal(isNoRouteResponse(400, body.error), true);
});

test("other Jupiter errors are not treated as no route", () => {
  assert.equal(isNoRouteResponse(400, "Invalid taker"), false);
  assert.equal(isNoRouteResponse(429, "Rate limit exceeded"), false);
  assert.equal(isNoRouteResponse(500, "No routes found"), false);
});
