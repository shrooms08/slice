// /debug/phantom: transaction variants for checking what Phantom's approval screen shows. Portable
// (shared by the API route, the page and the tests). The page only ever asks the wallet to SIGN;
// it never sends or broadcasts anything, and the debug route creates no quote, hold or order.
import type { RouteHop, RoutingMode } from "@/lib/swap-routing";

export const DEBUG_VARIANTS = [
  {
    id: "A",
    label: "A. Production",
    description: "Built by the production builder itself (buildPaymentTransaction): the smallest candidate within the cost margin, aiming at 650 bytes. Always what checkout sends.",
  },
  {
    id: "U",
    label: "U. Unrestricted routing only",
    description: "Same payment and builder as A, but every candidate uses unrestricted Jupiter routing (no allow-list).",
  },
  {
    id: "S",
    label: "S. Smallest possible",
    description: "The production builder asked for the smallest transaction it can make: keeps requesting smaller Jupiter swaps until none is left.",
  },
  {
    id: "P1",
    label: "P1. Smallest, padded to about 700 bytes",
    description: "Variant S with the memo padded so the whole transaction is about 700 bytes. Nothing else changes: the size test.",
  },
  {
    id: "P2",
    label: "P2. Smallest, padded to about 740 bytes",
    description: "Variant S with the memo padded so the whole transaction is about 740 bytes. Nothing else changes: the size test.",
  },
  {
    id: "B",
    label: "B. v1 transaction",
    description: "Phantom's first recommendation: a version 1 transaction with compute unit and loaded account data limits in the message config.",
  },
  { id: "C", label: "C. Direct USDC transfer", description: "USDC from your wallet straight to Slice, plus the memo. No swap. Needs USDC in the wallet." },
  {
    id: "D",
    label: "D. Swap to own USDC, then pay",
    description: "Jupiter swap into your own USDC account, then an SPL transfer of the USDC to Slice, in one transaction.",
  },
  { id: "E", label: "E. Production without memo", description: "Same as A, without the memo instruction." },
  {
    id: "F",
    label: "F. Production, tight limits (control)",
    description: "Same as A, without SetLoadedAccountsDataSizeLimit and with a tight compute limit (used x 1.2 + 1,000).",
  },
  { id: "G", label: "G. Plain swap, no payment", description: "A Jupiter swap into your own USDC account and nothing else: no payment to Slice, no memo." },
] as const;

export type DebugVariantId = (typeof DEBUG_VARIANTS)[number]["id"];

export function isDebugVariant(v: unknown): v is DebugVariantId {
  return typeof v === "string" && DEBUG_VARIANTS.some((d) => d.id === v);
}

/** The debug route and page run only in TEST_MODE. */
export function debugAllowed(testMode: boolean): boolean {
  return testMode === true;
}

/** What the debug route returns for one variant. */
export type DebugVariantResult = {
  variant: DebugVariantId;
  label: string;
  description: string;
  buildable: boolean;
  /** Why it could not be built (not buildable), or what failed. */
  reason?: string;
  /** Unsigned transaction, base64. Only for signing in the wallet; never sent. */
  transaction?: string;
  version?: 0 | 1 | "legacy";
  bytes?: number;
  signers?: number;
  feePayerIsUser?: boolean;
  lookupTables?: number;
  instructions?: string[];
  route?: RouteDiagnostics;
  size?: SizeDiagnostics;
  simulation?: { ok: boolean; err: string | null; unitsConsumed: number | null; logs: string[] };
};

/** The route a build took and what its transaction does to token accounts (instruction level). */
export type RouteDiagnostics = {
  kind: "swap" | "transfer";
  /** Conservative allow-list or unrestricted (null for a plain transfer). */
  routing: RoutingMode | null;
  /** Jupiter maxBytes the swap was built under. */
  maxBytes: number | null;
  /** Extra input over the cheapest candidate, in basis points (production builds). */
  extraCostBps: number | null;
  /** Candidates the production builder compared. */
  candidates: number | null;
  /** Raw input paid and USDC expected out, for comparing against other routes. */
  amounts: { in: string; out: string } | null;
  hops: RouteHop[];
  accounts: { total: number; static: number; viaLookup: number };
  wrapsSol: boolean;
  unwrapsSol: boolean;
  /** Token accounts the transaction creates or closes, described ("your wrapped SOL account"). */
  creates: string[];
  closes: string[];
};

/** Where a transaction's bytes go. */
export type SizeDiagnostics = {
  /** Serialized size, as the wallet receives it. */
  bytes: number;
  target: number;
  /** 32 bytes each. */
  staticKeys: number;
  /** 1 byte each, plus 34 bytes per lookup table. */
  lookupKeys: number;
  lookupTables: number;
  /** Whether Slice's own lookup table is one of them. */
  sliceLookupTable: boolean;
  /** Bytes of each instruction in the message, in order (program index, accounts, data). */
  instructionBytes: number[];
  /** Bytes the memo was padded by (variants P1 and P2). */
  memoPadding: number;
};

/** Bytes one compiled instruction takes in a message: program index, account indexes, data. */
export function instructionBytes(accounts: number, dataLength: number): number {
  const compact = (n: number) => (n < 0x80 ? 1 : n < 0x4000 ? 2 : 3);
  return 1 + compact(accounts) + accounts + compact(dataLength) + dataLength;
}

// ---------- the running log (kept in the page; copied out as plain text) ----------

export type Verdict = "clean" | "blocked";

export type LogEntry = {
  at: string;
  variant: DebugVariantId;
  token: string;
  routing: string;
  route: string;
  accounts: number | null;
  staticKeys: number | null;
  lookupKeys: number | null;
  wrapsSol: string;
  createsCloses: string;
  bytes: number | null;
  instructionBytes: string;
  computeUsed: number | null;
  signed: "signed" | "cancelled" | "error";
  verdict: Verdict;
};

/** One log row from a build and the verdict given for it. */
export function logEntryFrom(r: DebugVariantResult, token: string, signed: LogEntry["signed"], verdict: Verdict, at: Date): LogEntry {
  const route = r.route;
  return {
    at: at.toISOString().slice(11, 19),
    variant: r.variant,
    token,
    routing: route?.routing ? `${route.routing}${route.maxBytes ? ` @${route.maxBytes}` : ""}` : route?.kind === "transfer" ? "transfer" : "-",
    route: route ? (route.hops.length ? route.hops.map((h) => `${h.label}${h.percent !== 100 ? ` ${h.percent}%` : ""}`).join(" > ") : "USDC transfer") : "-",
    accounts: route?.accounts.total ?? null,
    staticKeys: r.size?.staticKeys ?? null,
    lookupKeys: r.size?.lookupKeys ?? null,
    wrapsSol: !route ? "-" : route.wrapsSol || route.unwrapsSol ? [route.wrapsSol && "wraps", route.unwrapsSol && "unwraps"].filter(Boolean).join("+") : "no",
    createsCloses: !route ? "-" : [...route.creates.map((c) => `+${c}`), ...route.closes.map((c) => `-${c}`)].join("; ") || "none",
    bytes: r.bytes ?? null,
    instructionBytes: r.size ? r.size.instructionBytes.join(",") : "-",
    computeUsed: r.simulation?.unitsConsumed ?? null,
    signed,
    verdict,
  };
}

const LOG_COLUMNS: [keyof LogEntry, string][] = [
  ["at", "time (UTC)"],
  ["variant", "variant"],
  ["token", "pay token"],
  ["routing", "routing"],
  ["route", "route"],
  ["accounts", "accounts"],
  ["staticKeys", "static keys"],
  ["lookupKeys", "lookup keys"],
  ["wrapsSol", "wraps SOL"],
  ["createsCloses", "creates/closes accounts"],
  ["bytes", "size"],
  ["instructionBytes", "bytes per instruction"],
  ["computeUsed", "compute used"],
  ["signed", "wallet"],
  ["verdict", "verdict"],
];

/** The log as plain text: a header line, then one " | "-separated line per entry. */
export function formatLog(entries: LogEntry[]): string {
  const cell = (v: LogEntry[keyof LogEntry]) => (v == null ? "-" : String(v));
  const lines = [LOG_COLUMNS.map(([, h]) => h).join(" | "), ...entries.map((e) => LOG_COLUMNS.map(([k]) => cell(e[k])).join(" | "))];
  const clean = entries.filter((e) => e.verdict === "clean").length;
  return [...lines, `${entries.length} entries: ${clean} clean, ${entries.length - clean} blocked`].join("\n");
}

// ---------- what the wallet changed (compared locally after signing; nothing is sent) ----------

/** One instruction, reduced to what a comparison needs: its program and its data (hex). */
export type IxFingerprint = { program: string; data: string; accounts: number };

export type BudgetLimits = { computeUnitLimit: number | null; computeUnitPrice: string | null; loadedAccountsDataLimit: number | null };

const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
const u32 = (hex: string, at: number) => parseInt((hex.slice(at * 2, at * 2 + 8).match(/../g) ?? []).reverse().join(""), 16);

/** The compute unit limit, price (micro-lamports) and loaded account data limit an instruction list sets. */
export function budgetOf(ixs: IxFingerprint[]): BudgetLimits {
  const out: BudgetLimits = { computeUnitLimit: null, computeUnitPrice: null, loadedAccountsDataLimit: null };
  for (const ix of ixs) {
    if (ix.program !== COMPUTE_BUDGET) continue;
    const op = parseInt(ix.data.slice(0, 2), 16);
    if (op === 2) out.computeUnitLimit = u32(ix.data, 1);
    if (op === 3) out.computeUnitPrice = BigInt("0x" + (ix.data.slice(2, 18).match(/../g) ?? []).reverse().join("")).toString();
    if (op === 4) out.loadedAccountsDataLimit = u32(ix.data, 1);
  }
  return out;
}

export type WalletDiff = {
  added: IxFingerprint[];
  removed: IxFingerprint[];
  /** Same program and same first data byte (instruction kind), different data. */
  changed: { program: string; before: string; after: string }[];
  budget: { before: BudgetLimits; after: BudgetLimits };
};

/** What the wallet added, removed or changed between the transaction we built and the one it returned. */
export function diffInstructions(before: IxFingerprint[], after: IxFingerprint[]): WalletDiff {
  const key = (ix: IxFingerprint) => `${ix.program}:${ix.data}`;
  const left = [...before];
  const added: IxFingerprint[] = [];
  for (const ix of after) {
    const i = left.findIndex((b) => key(b) === key(ix));
    if (i >= 0) left.splice(i, 1);
    else added.push(ix);
  }
  const removed = [...left];
  const changed: WalletDiff["changed"] = [];
  for (const a of [...added]) {
    const i = removed.findIndex((r) => r.program === a.program && r.data.slice(0, 2) === a.data.slice(0, 2));
    if (i < 0) continue;
    changed.push({ program: a.program, before: removed[i].data, after: a.data });
    removed.splice(i, 1);
    added.splice(added.indexOf(a), 1);
  }
  return { added, removed, changed, budget: { before: budgetOf(before), after: budgetOf(after) } };
}
