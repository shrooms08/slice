"use client";

import { useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { formatSol, shortenAddress } from "@/lib/format";

// Result is tagged with the address it belongs to, so a stale or missing result reads as "loading".
type BalanceResult = { address: string; lamports: number } | { address: string; error: string };

export function WalletSummary() {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [result, setResult] = useState<BalanceResult | null>(null);

  useEffect(() => {
    if (!publicKey) return;
    const address = publicKey.toBase58();
    let cancelled = false;
    connection
      .getBalance(publicKey)
      .then((lamports) => {
        if (!cancelled) setResult({ address, lamports });
      })
      .catch((e: unknown) => {
        if (!cancelled) setResult({ address, error: e instanceof Error ? e.message : String(e) });
      });
    const sub = connection.onAccountChange(publicKey, (info) => setResult({ address, lamports: info.lamports }));
    return () => {
      cancelled = true;
      void connection.removeAccountChangeListener(sub);
    };
  }, [connection, publicKey]);

  if (!publicKey) return null;
  const address = publicKey.toBase58();
  const current = result?.address === address ? result : null;

  return (
    <dl className="wallet-summary grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-foreground/60">Wallet</dt>
      <dd className="font-mono" title={address}>
        {shortenAddress(address)}
      </dd>
      <dt className="text-foreground/60">Balance</dt>
      <dd className="font-mono">
        {!current && "Loading..."}
        {current && "lamports" in current && `${formatSol(current.lamports)} SOL`}
        {current && "error" in current && <span title={current.error}>Could not load balance</span>}
      </dd>
    </dl>
  );
}
