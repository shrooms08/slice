import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { DEBUG_VARIANTS, debugAllowed, isDebugVariant } from "./debug-phantom.ts";

const SRC = new URL("..", import.meta.url).pathname; // src/
const read = (p: string) => readFileSync(join(SRC, p), "utf8");
/** Code without comments, so the check looks at what runs, not at what the comments say. */
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const PAGE_FILES = ["components/debug/PhantomDebug.tsx", "app/debug/phantom/page.tsx"];
const SERVER_FILES = ["app/api/debug/phantom/route.ts", "lib/server/debug-phantom.ts"];

test("the debug route and page refuse to run when TEST_MODE is off", () => {
  assert.equal(debugAllowed(false), false);
  assert.equal(debugAllowed(true), true);
  // The route checks the guard before anything else (rate limit, body, building).
  const route = code("app/api/debug/phantom/route.ts");
  const body = route.slice(route.indexOf("export async function POST"));
  const firstStatement = body.split("\n").slice(1).find((l) => l.trim())!.trim();
  assert.match(firstStatement, /^if \(!debugAllowed\(isTestMode\(\)\)\) return jsonError\(404/);
  // The page renders nothing but "Not available." without TEST_MODE.
  assert.match(code("app/debug/phantom/page.tsx"), /if \(!debugAllowed\(isTestMode\(\)\)\) return <p[^>]*>Not available\.<\/p>;/);
});

test("the debug page code contains no send or broadcast call", () => {
  const forbidden = /sendTransaction|sendRawTransaction|signAndSend|sendAndConfirm|sendPayment|broadcast[A-Z(]|\/api\/pay\/|\/api\/order|requestAirdrop/;
  for (const f of [...PAGE_FILES, ...SERVER_FILES]) assert.doesNotMatch(code(f), forbidden, f);
  // The page only fetches the debug builder and the wallet's token list.
  const fetches = [...code("components/debug/PhantomDebug.tsx").matchAll(/fetch\(\s*[`"']([^`"'?$]+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(fetches)].sort(), ["/api/debug/phantom", "/api/wallet-tokens"]);
  // The only wallet call is signTransaction.
  assert.match(code("components/debug/PhantomDebug.tsx"), /await signTransaction\(/);
});

test("the debug builder creates no quote, hold or order", () => {
  const builder = code("lib/server/debug-phantom.ts");
  assert.doesNotMatch(builder, /boostLedger|quoteCashback|signReference|claimOrder|orderStore|preparePayment/);
});

test("the debug page is not linked from the site", () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(join(SRC, d))) {
      const p = join(d, f);
      if (statSync(join(SRC, p)).isDirectory()) walk(p);
      else if (/\.tsx?$/.test(f) && !p.includes("debug")) files.push(p);
    }
  };
  walk("components");
  walk("app");
  for (const f of files) assert.doesNotMatch(read(f), /["'`]\/debug/, f);
  assert.match(read("app/debug/phantom/page.tsx"), /robots: \{ index: false, follow: false/);
});

test("variants A to G, each with a label and a description; v1 is reported, not faked", () => {
  assert.deepEqual(DEBUG_VARIANTS.map((v) => v.id), ["A", "B", "C", "D", "E", "F", "G"]);
  for (const v of DEBUG_VARIANTS) assert.ok(v.label.length > 3 && v.description.length > 20, v.id);
  assert.equal(isDebugVariant("B"), true);
  assert.equal(isDebugVariant("Z"), false);
  assert.match(code("lib/server/debug-phantom.ts"), /if \(variant === "B"\) return \{ \.\.\.base, buildable: false, reason: V1_UNAVAILABLE \}/);
});
