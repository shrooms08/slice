// Shared treasury helpers for treasury:buy, treasury:fund-all and treasury:status.
// Buys a dollar value of a catalogue stock token for the Slice wallet through Jupiter, paying
// with USDC, USDG or SOL. Never prints secret values.
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { LAMPORTS_PER_SIGNATURE, PRIORITY_FEE_CAP_LAMPORTS, SAFETY_MARGIN_LAMPORTS } from "../../src/lib/fee-requirement.ts";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  ata,
  buildAndSign,
  readMint,
  sendAndConfirm,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  tokenBalanceRaw,
  USDC_MINT,
} from "../../src/lib/orders/onchain.ts";
import { isNoRouteResponse } from "../../src/lib/jupiter-errors.ts";
import {
  checkBuy,
  grossUpForFee,
  TOKEN_ACCOUNT_SIZE,
  transferFeeAt,
  transferFeeOn,
  usdToRaw,
  USDG_COIN_ID,
  USDG_MINT,
  WRAPPED_SOL_MINT,
} from "../../src/lib/treasury-plan.ts";

/** Base fee plus the priority fee cap that buildAndSign never exceeds. */
export const FEE_LAMPORTS = LAMPORTS_PER_SIGNATURE + PRIORITY_FEE_CAP_LAMPORTS;
const CU_LIMIT_MAX = 1_400_000;
const PROBE_BLOCKHASH = "11111111111111111111111111111111";

export const sol = (lamports) => (Number(lamports) / 1e9).toLocaleString("en-US", { maximumFractionDigits: 9 });
export const usd = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })}`;

// ---------- CoinGecko ----------

async function cg(path) {
  const key = process.env.COINGECKO_API_KEY?.trim();
  if (!key) throw new Error("COINGECKO_API_KEY is missing in .env.");
  const res = await fetch(`https://pro-api.coingecko.com/api/v3${path}`, { headers: { "x-cg-pro-api-key": key }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`CoinGecko ${path.split("?")[0]} answered ${res.status}.`);
  return res.json();
}

async function cgPrice(id) {
  const price = (await cg(`/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=usd`))?.[id]?.usd;
  if (!(price > 0)) throw new Error(`CoinGecko has no price for ${id}.`);
  return price;
}

/** Stops unless CoinGecko lists USDG_MINT as Global Dollar's Solana contract. */
async function verifyUsdgMint() {
  const coin = await cg(`/coins/${USDG_COIN_ID}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`);
  const listed = coin?.platforms?.solana ?? coin?.detail_platforms?.solana?.contract_address;
  if (listed !== USDG_MINT) {
    throw new Error(`CoinGecko lists Global Dollar's Solana mint as ${listed ?? "none"}, not ${USDG_MINT}. Not using it.`);
  }
}

// ---------- the pay token ----------

/**
 * What a buy pays with: its mint, token program, decimals, scaled UI multiplier, transfer fee and
 * dollar price. USDC counts as $1 (as everywhere in Slice); USDG and SOL are priced by CoinGecko.
 */
export async function payToken(conn, pay) {
  if (pay === "sol") {
    return { pay, label: "SOL", mint: new PublicKey(WRAPPED_SOL_MINT), isSol: true, decimals: 9, uiMultiplier: 1, fee: { basisPoints: 0, maximumFee: 0n }, priceUsd: await cgPrice("solana") };
  }
  const mintAddress = pay === "usdg" ? USDG_MINT : USDC_MINT.toBase58();
  if (pay === "usdg") await verifyUsdgMint();
  const mint = await readMint(conn, new PublicKey(mintAddress));
  if (mint.paused) throw new Error(`${pay.toUpperCase()} transfers are paused by its issuer.`);
  // Token-2022 transfer fee in force this epoch (USDG has the extension; today its fee is 0).
  const parsed = await conn.getParsedAccountInfo(mint.mint, "confirmed");
  const feeConfig = parsed.value?.data?.parsed?.info?.extensions?.find((e) => e.extension === "transferFeeConfig")?.state ?? null;
  const { epoch } = await conn.getEpochInfo("confirmed");
  let priceUsd = 1;
  if (pay === "usdg") {
    priceUsd = await cgPrice(USDG_COIN_ID);
    if (priceUsd < 0.98 || priceUsd > 1.02) throw new Error(`USDG is priced at $${priceUsd}, off its $1 peg. Not using it.`);
  }
  return {
    pay,
    label: pay.toUpperCase(),
    mint: mint.mint,
    tokenProgram: mint.tokenProgram,
    isSol: false,
    decimals: mint.decimals,
    uiMultiplier: mint.uiMultiplier,
    fee: transferFeeAt(feeConfig, epoch),
    priceUsd,
  };
}

/** The wallet's balance of the pay token, raw (lamports for SOL). */
export async function payBalance(conn, wallet, token) {
  if (token.isSol) return BigInt(await conn.getBalance(wallet, "confirmed"));
  return tokenBalanceRaw(conn, ata(wallet, token.mint, token.tokenProgram));
}

export const payUi = (raw, token) => (Number(raw) * token.uiMultiplier) / 10 ** token.decimals;

/** SOL the wallet keeps after any buy: its rent-exempt minimum plus the safety margin. */
export async function reserveLamports(conn) {
  return (await conn.getMinimumBalanceForRentExemption(0)) + SAFETY_MARGIN_LAMPORTS;
}

/**
 * The input of one buy and its estimated cost, before asking Jupiter: the stock account rent
 * when it does not exist yet, the fee at the priority cap, and (paying with SOL) a temporary
 * wrapped SOL account. Token amounts are grossed up for any transfer fee.
 */
export async function estimateBuy(conn, wallet, item, token, dollars) {
  const mint = await readMint(conn, new PublicKey(item.stock.solanaMint));
  const stockAccount = ata(wallet, mint.mint, mint.tokenProgram);
  const stockExists = !!(await conn.getAccountInfo(stockAccount, "confirmed"));
  const net = usdToRaw(dollars, token.priceUsd, token.uiMultiplier, token.decimals);
  const payRaw = grossUpForFee(net, token.fee);
  const wsolExists = token.isSol && !!(await conn.getAccountInfo(ata(wallet, token.mint, TOKEN_PROGRAM_ID), "confirmed"));
  return {
    item,
    mint,
    stockAccount,
    payRaw,
    transferFeeRaw: transferFeeOn(payRaw, token.fee),
    cost: {
      payRaw,
      payIsSol: token.isSol,
      feeLamports: FEE_LAMPORTS,
      newAccountRent: stockExists ? 0 : await conn.getMinimumBalanceForRentExemption(mint.tokenAccountSize),
      tempAccountRent: token.isSol && !wsolExists ? await conn.getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SIZE) : 0,
    },
  };
}

// ---------- Jupiter ----------

/** Jupiter Swap API V2 /build (ExactIn), output to the Slice wallet. { build } or { noRoute, message }. */
export async function jupiterBuild(wallet, token, outputMint, amountRaw) {
  const key = process.env.JUPITER_API_KEY?.trim();
  const query = new URLSearchParams({
    inputMint: token.mint.toBase58(),
    outputMint,
    amount: amountRaw.toString(),
    taker: wallet.toBase58(),
    slippageBps: "100",
    wrapAndUnwrapSol: "true",
    computeUnitPricePercentile: "veryHigh",
  });
  const res = await fetch(`https://api.jup.ag/swap/v2/build?${query}`, { headers: key ? { "x-api-key": key } : {}, signal: AbortSignal.timeout(20_000) });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {}
  if (!res.ok) {
    const message = typeof body?.error === "string" ? body.error : text.slice(0, 200);
    return { noRoute: isNoRouteResponse(res.status, message), message: `Jupiter ${res.status}: ${message}` };
  }
  if (!body?.swapInstruction) return { noRoute: false, message: "Jupiter returned an incomplete swap." };
  return { build: body };
}

const toIx = (ix) =>
  new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data, "base64"),
  });

export function swapParts(build) {
  const alts = Object.entries(build.addressesByLookupTableAddress ?? {}).map(
    ([k, addresses]) =>
      new AddressLookupTableAccount({
        key: new PublicKey(k),
        state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: addresses.map((a) => new PublicKey(a)) },
      }),
  );
  let price = 0;
  for (const ix of build.computeBudgetInstructions ?? []) {
    const d = Buffer.from(ix.data, "base64");
    if (d[0] === 3 && d.length >= 9) price = Number(d.readBigUInt64LE(1));
  }
  const setup = (build.setupInstructions ?? []).map(toIx);
  const cleanup = build.cleanupInstruction ? [toIx(build.cleanupInstruction)] : [];
  const instructions = [...setup, toIx(build.swapInstruction), ...cleanup, ...(build.otherInstructions ?? []).map(toIx)];
  return { instructions, setup, cleanup, alts, price };
}

/**
 * Rent for the accounts a Jupiter swap creates: associated token accounts and system accounts in
 * its setup. One the cleanup closes (temporary wrapped SOL) is "temp"; the rest are "new".
 */
export async function createdAccountRent(conn, setup, cleanup) {
  const closed = new Set(cleanup.flatMap((ix) => (ix.programId.equals(TOKEN_PROGRAM_ID) || ix.programId.equals(TOKEN_2022_PROGRAM_ID)) && ix.data[0] === 9 ? [ix.keys[0].pubkey.toBase58()] : []));
  let newRent = 0;
  let tempRent = 0;
  for (const ix of setup) {
    let account = null;
    let lamports = 0;
    if (ix.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID)) {
      account = ix.keys[1].pubkey;
      if (await conn.getAccountInfo(account, "confirmed")) continue;
      const program = ix.keys[5]?.pubkey ?? TOKEN_PROGRAM_ID;
      const size = program.equals(TOKEN_2022_PROGRAM_ID) ? (await readMint(conn, ix.keys[3].pubkey)).tokenAccountSize : TOKEN_ACCOUNT_SIZE;
      lamports = await conn.getMinimumBalanceForRentExemption(size);
    } else if (ix.programId.equals(SystemProgram.programId) && ix.data.length >= 12 && (ix.data.readUInt32LE(0) === 0 || ix.data.readUInt32LE(0) === 3)) {
      // createAccount (0): lamports at byte 4. createAccountWithSeed (3): after base, seed, so read it from the end.
      const kind = ix.data.readUInt32LE(0);
      account = ix.keys[1].pubkey;
      lamports = Number(kind === 0 ? ix.data.readBigUInt64LE(4) : ix.data.readBigUInt64LE(ix.data.length - 48));
    } else continue;
    if (closed.has(account.toBase58())) tempRent += lamports;
    else newRent += lamports;
  }
  return { newRent, tempRent };
}

/** Simulates the swap without signing (no key needed). */
export async function simulateUnsigned(conn, payer, instructions, alts, price) {
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: PROBE_BLOCKHASH,
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: CU_LIMIT_MAX }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: Math.min(price, Math.floor((PRIORITY_FEE_CAP_LAMPORTS * 1e6) / CU_LIMIT_MAX)) }),
      ...instructions,
    ],
  }).compileToV0Message(alts);
  const sim = await conn.simulateTransaction(new VersionedTransaction(message), { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  return { err: sim.value.err, units: sim.value.unitsConsumed ?? 0, logs: sim.value.logs ?? [] };
}

/**
 * One buy, start to finish. mode "simulate": build and simulate, never sign. mode "send": also
 * sign with `signer` and send. Returns { status, message, ... }; status is one of
 * sent | simulated | unaffordable | no_route | failed.
 */
export async function buyStock({ conn, wallet, signer = null, item, token, dollars, mode, log = () => {} }) {
  const est = await estimateBuy(conn, wallet, item, token, dollars);
  const reserve = await reserveLamports(conn);
  const funds = { solLamports: BigInt(await conn.getBalance(wallet, "confirmed")), payRaw: await payBalance(conn, wallet, token) };
  const before = checkBuy(funds, est.cost, reserve);
  if (!before.ok) return { status: "unaffordable", message: describeBuyShortfall(before, token, funds, reserve) };

  const jup = await jupiterBuild(wallet, token, item.stock.solanaMint, est.payRaw);
  if (!jup.build) return { status: jup.noRoute ? "no_route" : "failed", message: jup.message };
  const parts = swapParts(jup.build);
  // Re-check with the accounts this exact route creates (at least the estimate).
  const created = await createdAccountRent(conn, parts.setup, parts.cleanup);
  const cost = { ...est.cost, newAccountRent: Math.max(est.cost.newAccountRent, created.newRent), tempAccountRent: Math.max(est.cost.tempAccountRent, created.tempRent) };
  const after = checkBuy(funds, cost, reserve);
  if (!after.ok) return { status: "unaffordable", message: describeBuyShortfall(after, token, funds, reserve) };

  const outUi = (Number(jup.build.outAmount) * est.mint.uiMultiplier) / 10 ** est.mint.decimals;
  const minUi = (Number(jup.build.otherAmountThreshold) * est.mint.uiMultiplier) / 10 ** est.mint.decimals;
  const spent = `${payUi(est.payRaw, token)} ${token.label} (${usd(dollars)}${est.transferFeeRaw > 0n ? `, incl. ${payUi(est.transferFeeRaw, token)} transfer fee` : ""})`;
  const summary = { payRaw: est.payRaw, spent, outUi, minUi, cost, solAfter: after.solAfter, reserve };

  if (mode === "simulate") {
    const sim = await simulateUnsigned(conn, wallet, parts.instructions, parts.alts, parts.price);
    if (sim.err) return { status: "failed", message: `Simulation failed: ${JSON.stringify(sim.err)}`, logs: sim.logs.slice(-8), ...summary };
    return { status: "simulated", message: `Simulation OK, ${sim.units} compute units.`, units: sim.units, ...summary };
  }

  log(`Swapping ${spent} for about ${outUi} ${item.stock.symbol} (minimum ${minUi}).`);
  const signed = await buildAndSign(conn, signer, parts.instructions, { priceSuggestions: [parts.price], alts: parts.alts });
  if ("simulationError" in signed) return { status: "failed", message: `The swap failed in simulation: ${signed.simulationError}. Nothing was sent.`, ...summary };
  log(`Priority fee ${signed.priorityFeeLamports} lamports. Sending ${signed.signature}…`);
  const stockBefore = await tokenBalanceRaw(conn, est.stockAccount);
  const outcome = await sendAndConfirm(conn, signed, (line) => log(`  ${line}`));
  if (outcome.status !== "confirmed") return { status: "failed", message: `The swap did not complete (${outcome.status}${outcome.error ? `: ${outcome.error}` : ""}).`, signature: signed.signature, ...summary };
  const stockAfter = await tokenBalanceRaw(conn, est.stockAccount);
  const got = (Number(stockAfter - stockBefore) * est.mint.uiMultiplier) / 10 ** est.mint.decimals;
  return { status: "sent", message: `+${got} ${item.stock.symbol}`, signature: signed.signature, got, ...summary };
}

function describeBuyShortfall(check, token, funds, reserve) {
  if (check.reason === "pay_token") {
    return `The Slice wallet holds ${payUi(funds.payRaw, token)} ${token.label}; this buy needs ${payUi(check.payNeeded, token)} ${token.label}. Nothing was done.`;
  }
  return (
    `The Slice wallet holds ${sol(funds.solLamports)} SOL; this buy needs ${sol(check.solNeeded)} SOL up front ` +
    `(${token.isSol ? "the SOL paid in, " : ""}the fee with the priority fee cap, new token account rent, any temporary wrapped SOL account, ` +
    `and the ${sol(reserve)} SOL kept in the wallet). Nothing was done.`
  );
}
