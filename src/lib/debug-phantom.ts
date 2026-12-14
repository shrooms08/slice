// /debug/phantom: transaction variants for checking what Phantom's approval screen shows. Portable
// (shared by the API route, the page and the tests). The page only ever asks the wallet to SIGN;
// it never sends or broadcasts anything, and the debug route creates no quote, hold or order.

export const DEBUG_VARIANTS = [
  { id: "A", label: "A. Production (control)", description: "The current production payment transaction, unchanged." },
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
    label: "F. Production, previous limits",
    description: "Same as A, without SetLoadedAccountsDataSizeLimit and with the previous compute limit (used x 1.2 + 1,000).",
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
