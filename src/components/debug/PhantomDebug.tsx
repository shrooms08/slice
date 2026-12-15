"use client";

// /debug/phantom: build each transaction variant, ask the wallet to SIGN it, read what Phantom's
// approval screen shows, then cancel. The signed result is discarded on the spot: this component
// has no way to put anything on chain (it only talks to /api/debug/phantom and /api/wallet-tokens).
// After each signing attempt the tester records Phantom's verdict; the running log is kept in this
// browser (localStorage) and copied out as plain text.
import { use, useEffect, useState } from "react";
import { browser } from "react-dom";
import { VersionedTransaction } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import type { WalletTokensResponse } from "@/lib/api-types";
import {
  DEBUG_VARIANTS,
  diffInstructions,
  formatLog,
  logEntryFrom,
  pickerVenues,
  type DebugVariantId,
  type DebugVariantResult,
  type IxFingerprint,
  type LogEntry,
  type RouteDiagnostics,
  type SizeDiagnostics,
  type Verdict,
  type WalletDiff,
} from "@/lib/debug-phantom";
import { ConnectWalletButton } from "@/components/wallet/ConnectWalletButton";
import { BLOCKED_KINDS, PREFERRED_VENUES, type VenueKind } from "@/lib/swap-routing";

const isBlockedKind = (kind: VenueKind | null) => kind != null && BLOCKED_KINDS.includes(kind);

const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const LOG_KEY = "slice:debug-phantom:log";
const QUEUE_SIZE = 5;

type Changes = { diff: WalletDiff; bytes: [number, number]; blockhashChanged: boolean; lookups: [number, number]; signatures: [number, number] };
type Outcome = { kind: "signed"; changes: Changes } | { kind: "cancelled" } | { kind: "error"; message: string };

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
/** Instructions of a v0 transaction by program id and data (program ids are always static keys). */
function fingerprint(tx: VersionedTransaction): IxFingerprint[] {
  const keys = tx.message.staticAccountKeys;
  return tx.message.compiledInstructions.map((ix) => ({ program: keys[ix.programIdIndex].toBase58(), data: hex(ix.data), accounts: ix.accountKeyIndexes.length }));
}
const signedCount = (tx: VersionedTransaction) => tx.signatures.filter((sig) => sig.some((b) => b !== 0)).length;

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
  const [verdicts, setVerdicts] = useState<Partial<Record<DebugVariantId, Verdict>>>({});
  const [log, setLog] = useState<LogEntry[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(LOG_KEY) ?? "[]") as LogEntry[];
    } catch {
      return [];
    }
  });
  /** "Build 5 in a row": which variant, and which build of the five is current (1-based). */
  const [queue, setQueue] = useState<{ variant: DebugVariantId; at: number } | null>(null);
  const [copied, setCopied] = useState(false);
  /** Variant V's venue. */
  const [venue, setVenue] = useState<string>(PREFERRED_VENUES[0]);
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

  useEffect(() => {
    localStorage.setItem(LOG_KEY, JSON.stringify(log));
  }, [log]);

  const symbolOf = (m: string) => tokens?.tokens.find((t) => t.mint === m)?.symbol ?? `${m.slice(0, 4)}…`;

  const build = async (variant: DebugVariantId) => {
    if (!address || !mint) return;
    setBusy(variant);
    // The previous transaction goes away at once, so it cannot be signed or rated again by mistake.
    setResults((s) => ({ ...s, [variant]: undefined }));
    setOutcomes((o) => ({ ...o, [variant]: undefined }));
    setVerdicts((v) => ({ ...v, [variant]: undefined }));
    try {
      const r = await fetch("/api/debug/phantom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ variant, mint, payer: address, ...(variant === "V" ? { venue } : {}) }),
      });
      const body = await r.json();
      setResults((s) => ({ ...s, [variant]: r.ok ? (body as DebugVariantResult) : { error: body?.error?.message ?? `HTTP ${r.status}` } }));
    } catch (e) {
      setResults((s) => ({ ...s, [variant]: { error: e instanceof Error ? e.message : String(e) } }));
    } finally {
      setBusy(null);
    }
  };

  /**
   * Asks the wallet to sign, compares what it returns with what we built (locally), then throws the
   * signed transaction away.
   */
  const signOnly = async (variant: DebugVariantId, base64: string) => {
    if (!signTransaction) return setOutcomes((o) => ({ ...o, [variant]: { kind: "error", message: "This wallet cannot sign transactions on their own." } }));
    try {
      const ours = VersionedTransaction.deserialize(fromBase64(base64));
      const theirs = await signTransaction(VersionedTransaction.deserialize(fromBase64(base64)));
      const changes: Changes = {
        diff: diffInstructions(fingerprint(ours), fingerprint(theirs)),
        bytes: [ours.serialize().length, theirs.serialize().length],
        blockhashChanged: ours.message.recentBlockhash !== theirs.message.recentBlockhash,
        lookups: [ours.message.addressTableLookups.length, theirs.message.addressTableLookups.length],
        signatures: [signedCount(ours), signedCount(theirs)],
      };
      setOutcomes((o) => ({ ...o, [variant]: { kind: "signed", changes } }));
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const cancelled = /reject|denied|declin|cancel|closed/i.test(message);
      setOutcomes((o) => ({ ...o, [variant]: cancelled ? { kind: "cancelled" } : { kind: "error", message } }));
    }
  };

  /** Records Phantom's verdict for the current build; in a "5 in a row" run, builds the next one fresh. */
  const recordVerdict = (variant: DebugVariantId, verdict: Verdict) => {
    const r = results[variant];
    const outcome = outcomes[variant];
    if (!r || "error" in r || !outcome || verdicts[variant] || busy !== null) return;
    const signed = outcome.kind === "signed" ? "signed" : outcome.kind === "cancelled" ? "cancelled" : "error";
    setLog((l) => [...l, logEntryFrom(r, symbolOf(mint), signed, verdict, new Date())]);
    setVerdicts((v) => ({ ...v, [variant]: verdict }));
    if (queue?.variant === variant) {
      if (queue.at < QUEUE_SIZE) {
        setQueue({ variant, at: queue.at + 1 });
        void build(variant);
      } else setQueue(null);
    }
  };

  const startQueue = (variant: DebugVariantId) => {
    setQueue({ variant, at: 1 });
    void build(variant);
  };

  const copyLog = async () => {
    await navigator.clipboard.writeText(formatLog(log));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="t-h2">Phantom transaction variants</h1>
        <p className="body-dark max-w-[60ch] text-[15px]">
          Each button builds a $0.02 Nike test payment with one thing changed. Sign it, read Phantom&apos;s approval screen, then cancel or sign,
          and record what Phantom showed. <strong className="text-[var(--off-white)]">Nothing is ever broadcast from this page:</strong> a signed
          transaction is discarded immediately.
        </p>
        <p className="body-dark max-w-[60ch] text-[13px]">
          &ldquo;Build 5 in a row&rdquo; builds the next transaction as soon as you record a verdict, so each one reaches Phantom with a fresh
          blockhash and a fresh Jupiter route.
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
                  {v.id === "V" && (
                    <label className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="label-dark">Venue</span>
                      <select
                        value={venue}
                        onChange={(e) => setVenue(e.target.value)}
                        disabled={queue !== null || busy !== null}
                        className="rounded-full border border-white/20 bg-transparent px-3 py-2 text-[var(--off-white)]"
                      >
                        {pickerVenues().map((g) => (
                          <optgroup key={g.group} label={g.group} className="text-black">
                            {g.venues.map((x) => (
                              <option key={x.label} value={x.label} className="text-black">
                                {x.label} ({x.kind ?? "unclassified"}
                                {x.preferred ? ", preferred" : isBlockedKind(x.kind) ? ", blocked kind" : ""})
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {queue?.variant === v.id && (
                    <span className="label-dark tnum">
                      Build {queue.at} of {QUEUE_SIZE}
                    </span>
                  )}
                  <button type="button" className="btn btn-sm btn-light" disabled={!address || !mint || busy !== null || queue !== null} onClick={() => build(v.id)}>
                    {busy === v.id ? "Building…" : "Build"}
                  </button>
                  {v.id !== "B" &&
                    (queue?.variant === v.id ? (
                      <button type="button" className="btn btn-sm btn-light" onClick={() => setQueue(null)}>
                        Stop the run
                      </button>
                    ) : (
                      <button type="button" className="btn btn-sm btn-light" disabled={!address || !mint || busy !== null || queue !== null} onClick={() => startQueue(v.id)}>
                        Build {QUEUE_SIZE} in a row
                      </button>
                    ))}
                </div>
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
                      {r.size && <SizeDetails size={r.size} />}
                      {r.route && <RouteDetails route={r.route} />}
                      <ol className="body-dark list-decimal pl-5 font-mono text-[12.5px]">
                        {r.instructions?.map((ix, i) => (
                          <li key={i}>
                            {ix}
                            {r.size && <span className="text-[var(--grey-200)]"> · {r.size.instructionBytes[i]} B</span>}
                          </li>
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
                  {outcome && r.buildable && (
                    <div className="flex flex-wrap items-center gap-3">
                      {verdicts[v.id] ? (
                        <span className="text-[var(--off-white)]">Recorded: Phantom {verdicts[v.id] === "clean" ? "was clean" : "blocked it"}.</span>
                      ) : (
                        <>
                          <button type="button" className="btn btn-sm btn-light" onClick={() => recordVerdict(v.id, "clean")}>
                            Phantom was clean
                          </button>
                          <button type="button" className="btn btn-sm btn-light" onClick={() => recordVerdict(v.id, "blocked")}>
                            Phantom blocked it
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {outcome?.kind === "signed" && <WalletChanges changes={outcome.changes} />}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <LogTable log={log} onCopy={copyLog} copied={copied} onClear={() => setLog([])} />
    </div>
  );
}

const shortAddr = (a: string) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "?");

/** The route a build took: routing mode, each hop with its pool, accounts and token-account effects. */
function RouteDetails({ route: d }: { route: RouteDiagnostics }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-white/10 p-3 text-[13px]">
      <p className="font-semibold text-[var(--off-white)]">
        Route: {d.kind === "transfer" ? "direct USDC transfer, no swap" : d.tier === "venue" ? "one forced venue" : `tier ${d.tier}, ${d.tierLabel}`}
        {d.jupiterQuotes != null && (
          <span className="body-dark tnum font-normal">
            {" "}
            · {d.jupiterQuotes} Jupiter quote{d.jupiterQuotes === 1 ? "" : "s"}
          </span>
        )}
      </p>
      {d.mayWarnInPhantom && <p className="text-[var(--off-white)]">May warn in Phantom: {d.tier === 3 ? "unrestricted routing" : "a hop is on a venue of a blocked kind"}.</p>}
      {d.hops.length > 0 && (
        <ol className="body-dark list-decimal pl-5 font-mono text-[12.5px]">
          {d.hops.map((h, i) => (
            <li key={i}>
              {h.label} · pool {shortAddr(h.pool)} · {h.percent}% · {shortAddr(h.inputMint)} → {shortAddr(h.outputMint)}
            </li>
          ))}
        </ol>
      )}
      <p className="body-dark tnum">
        Accounts: {d.accounts.total} ({d.accounts.static} static, {d.accounts.viaLookup} via lookup tables) · wraps SOL: {d.wrapsSol ? "yes" : "no"} · unwraps SOL:{" "}
        {d.unwrapsSol ? "yes" : "no"}
      </p>
      <p className="body-dark">Creates: {d.creates.length ? d.creates.join("; ") : "no token accounts"}</p>
      <p className="body-dark">Closes: {d.closes.length ? d.closes.join("; ") : "no token accounts"}</p>
    </div>
  );
}

/** Where the transaction's bytes go. */
function SizeDetails({ size: z }: { size: SizeDiagnostics }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-white/10 p-3 text-[13px]">
      <p className="font-semibold text-[var(--off-white)] tnum">Size: {z.bytes} bytes</p>
      <p className="body-dark tnum">
        Static keys: {z.staticKeys} ({z.staticKeys * 32} bytes) · keys from lookup tables: {z.lookupKeys} in {z.lookupTables} table{z.lookupTables === 1 ? "" : "s"} ·
        instructions: {z.instructionBytes.reduce((a, b) => a + b, 0)} bytes
      </p>
    </div>
  );
}

/** The running log of verdicts, newest last, with a plain-text copy. */
function LogTable({ log, onCopy, copied, onClear }: { log: LogEntry[]; onCopy: () => void; copied: boolean; onClear: () => void }) {
  const clean = log.filter((e) => e.verdict === "clean").length;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[18px] font-semibold text-[var(--off-white)]">
          Log <span className="body-dark tnum text-[14px] font-normal">({log.length} entries: {clean} clean, {log.length - clean} blocked)</span>
        </h2>
        <div className="flex gap-2">
          <button type="button" className="btn btn-sm btn-light" disabled={!log.length} onClick={onCopy}>
            {copied ? "Copied" : "Copy log"}
          </button>
          <button type="button" className="btn btn-sm btn-light" disabled={!log.length} onClick={onClear}>
            Clear log
          </button>
        </div>
      </div>
      {log.length === 0 ? (
        <p className="body-dark text-[14px]">No verdicts yet. Build a variant, sign it, then record what Phantom showed.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="body-dark w-full text-left text-[12.5px] tnum">
            <thead className="text-[var(--off-white)]">
              <tr>
                {["Time", "Variant", "Pay token", "Routing", "Route", "Accounts", "Static keys", "Lookup keys", "Wraps SOL", "Creates / closes", "Size", "Bytes per instruction", "Compute used", "Wallet", "Verdict"].map((h) => (
                  <th key={h} className="border-b border-white/15 px-2 py-1 font-semibold whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {log.map((e, i) => (
                <tr key={i} className="align-top">
                  <td className="border-b border-white/8 px-2 py-1">{e.at}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.variant}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.token}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.routing}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.route}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.accounts ?? "-"}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.staticKeys ?? "-"}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.lookupKeys ?? "-"}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.wrapsSol}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.createsCloses}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.bytes ?? "-"}</td>
                  <td className="border-b border-white/8 px-2 py-1 font-mono">{e.instructionBytes}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.computeUsed?.toLocaleString("en-US") ?? "-"}</td>
                  <td className="border-b border-white/8 px-2 py-1">{e.signed}</td>
                  <td className={`border-b border-white/8 px-2 py-1 font-semibold ${e.verdict === "clean" ? "text-[var(--off-white)]" : ""}`}>{e.verdict}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const n = (v: number | string | null) => (v == null ? "not set" : typeof v === "number" ? v.toLocaleString("en-US") : Number(v).toLocaleString("en-US"));
const short = (program: string) => `${program.slice(0, 6)}…${program.slice(-4)}`;

/** What the wallet changed between the transaction we built and the one it signed. */
function WalletChanges({ changes: c }: { changes: Changes }) {
  const { diff } = c;
  const b = diff.budget;
  const untouched = !diff.added.length && !diff.removed.length && !diff.changed.length && c.bytes[0] === c.bytes[1] && !c.blockhashChanged;
  return (
    <div className="mt-1 flex flex-col gap-1 rounded-2xl border border-white/10 p-3 text-[13px]">
      <p className="font-semibold text-[var(--off-white)]">What the wallet changed</p>
      {untouched ? (
        <p className="body-dark">Nothing: the wallet returned our transaction unchanged and only added its signature.</p>
      ) : (
        <>
          <p className="body-dark tnum">
            Size {c.bytes[0]} → {c.bytes[1]} bytes · blockhash {c.blockhashChanged ? "replaced" : "unchanged"} · lookup tables {c.lookups[0]} → {c.lookups[1]} · signatures {c.signatures[0]} → {c.signatures[1]}
          </p>
          <p className="body-dark tnum">
            Compute limit {n(b.before.computeUnitLimit)} → {n(b.after.computeUnitLimit)} · price {n(b.before.computeUnitPrice)} → {n(b.after.computeUnitPrice)} micro-lamports · loaded data limit{" "}
            {n(b.before.loadedAccountsDataLimit)} → {n(b.after.loadedAccountsDataLimit)} bytes
          </p>
          {diff.added.map((ix, i) => (
            <p key={`a${i}`} className="body-dark font-mono break-all">
              + added: {ix.program} ({ix.accounts} accounts, data {ix.data.slice(0, 24)}
              {ix.data.length > 24 ? "…" : ""})
            </p>
          ))}
          {diff.changed.map((ix, i) => (
            <p key={`c${i}`} className="body-dark font-mono break-all">
              ~ changed: {short(ix.program)} data {ix.before.slice(0, 24)} → {ix.after.slice(0, 24)}
            </p>
          ))}
          {diff.removed.map((ix, i) => (
            <p key={`r${i}`} className="body-dark font-mono break-all">
              − removed: {ix.program} (data {ix.data.slice(0, 24)})
            </p>
          ))}
        </>
      )}
    </div>
  );
}
