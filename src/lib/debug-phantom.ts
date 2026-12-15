// /debug/phantom: transaction variants for checking what Phantom's approval screen shows. Portable
// (shared by the API route, the page and the tests). The page only ever asks the wallet to SIGN;
// it never sends or broadcasts anything, and the debug route creates no quote, hold or order.

export const DEBUG_VARIANTS = [
  { id: "A", label: "A. Production (control)", description: "Built by the production builder itself (buildPaymentTransaction): always what checkout sends." },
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
  simulation?: { ok: boolean; err: string | null; unitsConsumed: number | null; logs: string[] };
};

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
