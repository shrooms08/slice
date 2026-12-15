import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  budgetOf,
  DEBUG_VARIANTS,
  debugAllowed,
  diffInstructions,
  formatLog,
  instructionBytes,
  isDebugVariant,
  isPickableVenue,
  logEntryFrom,
  pickerVenues,
  type DebugVariantResult,
  type IxFingerprint,
} from "./debug-phantom.ts";
import { PREFERRED_VENUES, VENUE_KINDS } from "./swap-routing.ts";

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

test("variants A, V and B to G, each with a label and a description; v1 is reported, not faked", () => {
  assert.deepEqual(DEBUG_VARIANTS.map((v) => v.id), ["A", "V", "B", "C", "D", "E", "F", "G"]);
  for (const v of DEBUG_VARIANTS) assert.ok(v.label.length > 3 && v.description.length > 20, v.id);
  assert.equal(isDebugVariant("B"), true);
  assert.equal(isDebugVariant("P1"), false);
  assert.equal(isDebugVariant("Z"), false);
  assert.match(code("lib/server/debug-phantom.ts"), /if \(variant === "B"\) return \{ \.\.\.base, buildable: false, reason: V1_UNAVAILABLE \}/);
});

test("variant A is built by the production builder itself (it cannot drift from checkout); V forces one venue through it", () => {
  const builder = code("lib/server/debug-phantom.ts");
  assert.match(builder, /if \(variant === "A" \|\| variant === "V" \|\| variant === "E" \|\| variant === "F"\) \{[\s\S]*?await buildPaymentTransaction\(/);
  assert.match(code("lib/server/pay.ts"), /await buildPaymentTransaction\(\{ mint, payer, usdDue, usdcDueRaw, refId \}\)/);
  // A uses production routing (the tiers); only V forces a venue.
  assert.match(builder, /const routing: SwapRouting = variant === "V" \? \{ venue: venue! \} : \{ tiers: "auto" \};/);
  assert.match(builder, /buildPaymentTransaction\(\{ mint, payer, usdDue: TEST_PRICE_USD, usdcDueRaw, refId: newReferenceId\(\), routing \}\)/);
  // The route accepts only Jupiter's venue labels for V.
  assert.match(code("app/api/debug/phantom/route.ts"), /if \(!isPickableVenue\(body\.venue\)\) return jsonError\(400, "invalid_venue"/);
});

test("the venue picker lists the venues measured on your tokens first, then every other Jupiter venue", () => {
  const groups = pickerVenues();
  assert.equal(groups[0].group, "Routes your tokens");
  const all = groups.flatMap((g) => g.venues.map((v) => v.label));
  assert.equal(new Set(all).size, all.length);
  for (const v of [...PREFERRED_VENUES, "Meteora DLMM", "Raydium CLMM", "Whirlpool", "Perps"]) assert.ok(groups[0].venues.some((x) => x.label === v), v);
  assert.deepEqual([...all].sort(), Object.keys(VENUE_KINDS).sort());
  assert.ok(groups[0].venues.find((v) => v.label === "Raydium")!.preferred);
  assert.equal(isPickableVenue("Meteora DLMM"), true);
  assert.equal(isPickableVenue("meteora dlmm"), false);
  assert.equal(isPickableVenue("constructor"), false);
});

test("bytes per instruction: program index, account indexes, data, with compact lengths", () => {
  assert.equal(instructionBytes(0, 5), 8); // SetComputeUnitLimit
  assert.equal(instructionBytes(0, 9), 12); // SetComputeUnitPrice
  assert.equal(instructionBytes(0, 22), 25); // the 22-byte memo
  assert.equal(instructionBytes(6, 1), 10); // CreateIdempotent
  assert.equal(instructionBytes(0, 128), 132); // the data length takes 2 bytes from 128
});

test("the page offers verdict buttons, a copyable log and a five-in-a-row run", () => {
  const page = code("components/debug/PhantomDebug.tsx");
  for (const text of ["Phantom was clean", "Phantom blocked it", "Copy log", "Build {QUEUE_SIZE} in a row", "<WalletChanges", "<RouteDetails"]) assert.ok(page.includes(text), text);
  assert.match(page, /const QUEUE_SIZE = 5;/);
  assert.match(page, /navigator\.clipboard\.writeText\(formatLog\(log\)\)/);
});

test("the log row and its plain-text copy", () => {
  const result: DebugVariantResult = {
    variant: "A",
    label: "A. Production",
    description: "",
    buildable: true,
    bytes: 702,
    simulation: { ok: true, err: null, unitsConsumed: 81_234, logs: [] },
    route: {
      kind: "swap",
      tier: 1,
      tierLabel: "preferred venues",
      mayWarnInPhantom: false,
      jupiterQuotes: 1,
      amounts: { in: "150000", out: "20480" },
      hops: [{ label: "Raydium CLMM", pool: "8sLb", inputMint: "So11", outputMint: "EPjF", percent: 100 }],
      accounts: { total: 38, static: 12, viaLookup: 26 },
      wrapsSol: true,
      unwrapsSol: true,
      creates: ["your wrapped SOL account (if missing)"],
      closes: ["your wrapped SOL account"],
    },
    size: { bytes: 702, staticKeys: 11, lookupKeys: 10, lookupTables: 1, instructionBytes: [8, 12, 8, 10, 17, 5, 10, 64, 7, 25] },
  };
  const e = logEntryFrom(result, "SOL", "signed", "blocked", new Date("2026-12-15T10:11:12Z"));
  assert.deepEqual(e, {
    at: "10:11:12",
    variant: "A",
    token: "SOL",
    routing: "tier 1",
    route: "Raydium CLMM",
    accounts: 38,
    staticKeys: 11,
    lookupKeys: 10,
    wrapsSol: "wraps+unwraps",
    createsCloses: "+your wrapped SOL account (if missing); -your wrapped SOL account",
    bytes: 702,
    instructionBytes: "8,12,8,10,17,5,10,64,7,25",
    computeUsed: 81_234,
    signed: "signed",
    verdict: "blocked",
  });
  const fallback = logEntryFrom(
    { ...result, variant: "V", venue: "Meteora DLMM", size: undefined, route: { ...result.route!, tier: "venue", mayWarnInPhantom: true, hops: [{ ...result.route!.hops[0], label: "Meteora DLMM", percent: 52.79 }, { ...result.route!.hops[0], label: "Perps", percent: 47.21 }], wrapsSol: false, unwrapsSol: false, creates: [], closes: [] } },
    "SOL",
    "cancelled",
    "clean",
    new Date("2026-12-15T10:12:00Z"),
  );
  assert.equal(fallback.routing, "venue Meteora DLMM");
  assert.equal(fallback.route, "Meteora DLMM 52.79% > Perps 47.21%");
  assert.equal(fallback.createsCloses, "none");
  const text = formatLog([e, fallback]);
  assert.equal(
    text,
    [
      "time (UTC) | variant | pay token | routing | route | accounts | static keys | lookup keys | wraps SOL | creates/closes accounts | size | bytes per instruction | compute used | wallet | verdict",
      "10:11:12 | A | SOL | tier 1 | Raydium CLMM | 38 | 11 | 10 | wraps+unwraps | +your wrapped SOL account (if missing); -your wrapped SOL account | 702 | 8,12,8,10,17,5,10,64,7,25 | 81234 | signed | blocked",
      "10:12:00 | V | SOL | venue Meteora DLMM | Meteora DLMM 52.79% > Perps 47.21% | 38 | - | - | no | none | 702 | - | 81234 | cancelled | clean",
      "2 entries: 1 clean, 1 blocked",
    ].join("\n"),
  );
});

const CB = "ComputeBudget111111111111111111111111111111";
const cuLimit = (n: number) => ({ program: CB, data: "02" + Buffer.from(Uint32Array.of(n).buffer).toString("hex"), accounts: 0 });
const loaded = (n: number) => ({ program: CB, data: "04" + Buffer.from(Uint32Array.of(n).buffer).toString("hex"), accounts: 0 });
const price = { program: CB, data: "03" + "a086010000000000", accounts: 0 }; // 100,000 micro-lamports
const swap = { program: "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4", data: "e517cb977ae3ad2a", accounts: 26 };
const memo = { program: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", data: "736c696365", accounts: 0 };

test("what the wallet changed: nothing, an added guard instruction, a raised compute limit", () => {
  const ours: IxFingerprint[] = [cuLimit(272_888), price, loaded(16_777_216), swap, memo];
  assert.deepEqual(budgetOf(ours), { computeUnitLimit: 272_888, computeUnitPrice: "100000", loadedAccountsDataLimit: 16_777_216 });

  const same = diffInstructions(ours, [...ours]);
  assert.deepEqual([same.added, same.removed, same.changed], [[], [], []]);

  const guard = { program: "L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95", data: "0a00", accounts: 3 };
  const theirs = [cuLimit(312_888), price, loaded(16_777_216), swap, memo, guard];
  const d = diffInstructions(ours, theirs);
  assert.deepEqual(d.added, [guard]);
  assert.deepEqual(d.removed, []);
  assert.equal(d.changed.length, 1);
  assert.equal(d.changed[0].program, CB);
  assert.equal(d.budget.before.computeUnitLimit, 272_888);
  assert.equal(d.budget.after.computeUnitLimit, 312_888);
});
