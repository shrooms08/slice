import { LAMPORTS_PER_SOL } from "@solana/web3.js";

export function shortenAddress(address: string, chars = 4): string {
  return address.length <= chars * 2 + 3 ? address : `${address.slice(0, chars)}...${address.slice(-chars)}`;
}

export function formatSol(lamports: number, maxDecimals = 4): string {
  return (lamports / LAMPORTS_PER_SOL).toLocaleString("en-US", { maximumFractionDigits: maxDecimals });
}
