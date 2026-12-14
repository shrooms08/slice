"use client";

// /debug/phantom: build each transaction variant, ask the wallet to SIGN it, read what Phantom's
// approval screen shows, then cancel. The signed result is discarded on the spot: this component
// has no way to put anything on chain (it only talks to /api/debug/phantom and /api/wallet-tokens).
import { use, useEffect, useState } from "react";
import { browser } from "react-dom";
import { VersionedTransaction } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import type { WalletTokensResponse } from "@/lib/api-types";
import { DEBUG_VARIANTS, type DebugVariantId, type DebugVariantResult } from "@/lib/debug-phantom";
import { ConnectWalletButton } from "@/components/wallet/ConnectWalletButton";

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

type Outcome = { kind: "signed" } | { kind: "cancelled" } | { kind: "error"; message: string };

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function PhantomDebug() {
  use(browser("The wallet lives in the browser."));
  const { publicKey, signTransaction, wallet } = useWallet();
  const [tokens, setTokens] = useState<WalletTokensResponse | null>(null);
  const [mint, setMint] = useState<string>("");
  const [results, setResults] = useState<Partial<Record<DebugVariantId, DebugVariantResult | { error: string }>>>({});
  const [busy, setBusy] = useState<DebugVariantId | null>(null);
  const [outcomes, setOutcomes] = useState<Partial<Record<DebugVariantId, Outcome>>>({});
  const address = publicKey?.toBase58() ?? null;
  const versions = wallet?.adapter.supportedTransactionVersions ? [...wallet.adapter.supportedTransactionVersions].join(", ") : "unknown";

  useEffect(() => {
    if (!address) return;
    let live = true;
    fetch(`/api/wallet-tokens?address=${address}`)
      .then((r) => r.json() as Promise<WalletTokensResponse>)
      .then((d) => {
        if (!live || !d.tokens) return;
        setTokens(d);
        setMint((m) => m || d.tokens[0]?.mint || "");
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [address]);

  const build = async (variant: DebugVariantId) => {
    if (!address || !mint) return;
    setBusy(variant);
    setOutcomes((o) => ({ ...o, [variant]: undefined }));
    try {
      const r = await fetch("/api/debug/phantom", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ variant, mint, payer: address }) });
      const body = await r.json();
      setResults((s) => ({ ...s, [variant]: r.ok ? (body as DebugVariantResult) : { error: body?.error?.message ?? `HTTP ${r.status}` } }));
    } catch (e) {
      setResults((s) => ({ ...s, [variant]: { error: e instanceof Error ? e.message : String(e) } }));
    } finally {
      setBusy(null);
    }
  };

  /** Asks the wallet to sign, then throws the signed transaction away. */
  const signOnly = async (variant: DebugVariantId, base64: string) => {
    if (!signTransaction) return setOutcomes((o) => ({ ...o, [variant]: { kind: "error", message: "This wallet cannot sign transactions on their own." } }));
    try {
      await signTransaction(VersionedTransaction.deserialize(fromBase64(base64)));
      setOutcomes((o) => ({ ...o, [variant]: { kind: "signed" } }));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const cancelled = /reject|denied|declin|cancel|closed/i.test(message);
      setOutcomes((o) => ({ ...o, [variant]: cancelled ? { kind: "cancelled" } : { kind: "error", message } }));
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="t-h2">Phantom transaction variants</h1>
        <p className="body-dark max-w-[60ch] text-[15px]">
          Each button builds a $0.02 Nike test payment with one thing changed. Sign it, read Phantom&apos;s approval screen, then cancel or sign.
          <strong className="text-[var(--off-white)]"> Nothing is ever broadcast from this page:</strong> a signed transaction is discarded immediately.
        </p>
      </header>

      {!address ? (
        <ConnectWalletButton />
      ) : (
        <div className="flex flex-col gap-2 text-[14px]">
          <p className="body-dark">
            Wallet {address.slice(0, 4)}…{address.slice(-4)} ({wallet?.adapter.name ?? "?"}; transaction versions it signs: {versions})
          </p>
          <label className="flex flex-wrap items-center gap-2">
            <span className="label-dark">Pay token</span>
            <select value={mint} onChange={(e) => setMint(e.target.value)} className="rounded-full border border-white/20 bg-transparent px-3 py-2 text-[var(--off-white)]">
              {(tokens?.tokens ?? []).map((t) => (
                <option key={t.mint} value={t.mint} className="text-black">
                  {t.symbol} ({t.balance.toLocaleString("en-US", { maximumFractionDigits: 6 })})
                </option>
              ))}
            </select>
            {tokens && !tokens.tokens.some((t) => t.mint === USDC_MINT) && <span className="label-dark">No USDC in this wallet: variant C is unavailable.</span>}
          </label>
        </div>
      )}

      <ol className="flex flex-col gap-4">
        {DEBUG_VARIANTS.map((v) => {
          const r = results[v.id];
          const outcome = outcomes[v.id];
          return (
            <li key={v.id} className="rounded-3xl border border-white/12 p-4 text-[14px]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[16px] font-semibold text-[var(--off-white)]">{v.label}</p>
                  <p className="body-dark">{v.description}</p>
                </div>
                <button type="button" className="btn btn-sm btn-light" disabled={!address || !mint || busy !== null} onClick={() => build(v.id)}>
                  {busy === v.id ? "Building…" : "Build"}
                </button>
              </div>
              {r && "error" in r && <p className="mt-3 text-[var(--grey-200)]">Error: {r.error}</p>}
              {r && !("error" in r) && (
                <div className="mt-3 flex flex-col gap-2 break-words">
                  {r.reason && <p className="text-[var(--grey-200)]">{r.buildable ? "Note" : "Not built"}: {r.reason}</p>}
                  {r.buildable && (
                    <>
                      <p className="body-dark tnum">
                        Version {String(r.version)} · {r.bytes} bytes · {r.signers} signer{r.signers === 1 ? "" : "s"} · fee payer is you: {r.feePayerIsUser ? "yes" : "no"} · lookup tables: {r.lookupTables}
                      </p>
                      <ol className="body-dark list-decimal pl-5 font-mono text-[12.5px]">
                        {r.instructions?.map((ix, i) => (
                          <li key={i}>{ix}</li>
                        ))}
                      </ol>
                    </>
                  )}
                  {r.simulation && (
                    <p className="body-dark">
                      RPC simulation (sigVerify false): {r.simulation.ok ? `OK, ${r.simulation.unitsConsumed} compute units` : `FAILED ${r.simulation.err ?? ""}`}
                    </p>
                  )}
                  {r.buildable && r.transaction && (
                    <div className="flex flex-wrap items-center gap-3">
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => signOnly(v.id, r.transaction!)}>
                        Sign in wallet (not sent)
                      </button>
                      {outcome && (
                        <span className="text-[var(--off-white)]">
                          {outcome.kind === "signed" ? "Signed, not sent." : outcome.kind === "cancelled" ? "Cancelled in wallet." : `Wallet error: ${outcome.message}`} Nothing was broadcast.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
