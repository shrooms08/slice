// Loads Slice's own address lookup table (SLICE_LOOKUP_TABLE_ADDRESS), cached for a few minutes.
// Optional: without it, or if it cannot be read or is deactivated, payments are built without it.
import "server-only";
import { type AddressLookupTableAccount, PublicKey } from "@solana/web3.js";
import { sliceLookupTableAddress } from "@/lib/server/env";
import { rpc } from "@/lib/server/solana-balances";

const TTL_MS = 10 * 60_000;
const RETRY_MS = 60_000;
const g = globalThis as typeof globalThis & { __sliceAlt?: { address: string; table: AddressLookupTableAccount | null; until: number } };

export async function sliceLookupTable(): Promise<AddressLookupTableAccount | null> {
  const address = sliceLookupTableAddress();
  if (!address) return null;
  const cached = g.__sliceAlt;
  if (cached && cached.address === address && cached.until > Date.now()) return cached.table;
  let table: AddressLookupTableAccount | null = null;
  try {
    const res = await rpc().getAddressLookupTable(new PublicKey(address), { commitment: "confirmed" });
    table = res.value && res.value.isActive() ? res.value : null;
    if (!table) console.error("[slice-alt] SLICE_LOOKUP_TABLE_ADDRESS is not an active lookup table; building without it.");
  } catch (e) {
    console.error(`[slice-alt] could not read the lookup table; building without it: ${e instanceof Error ? e.message : e}`);
  }
  g.__sliceAlt = { address, table, until: Date.now() + (table ? TTL_MS : RETRY_MS) };
  return table;
}
