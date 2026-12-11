// Paying a Bitrefill "usdc_solana" invoice from the Slice wallet (real purchases only).
// Bitrefill's docs (Crypto Payments): send exactly payment.price of payment.currency to
// payment.address. The docs do not say whether the address is a wallet or a USDC token account,
// so both are handled: a USDC token account is paid directly; a wallet is paid at its USDC
// associated token account (created idempotently, Slice pays the rent). Anything else is refused.
// UNPROVEN: built and simulated only; never executed until the operator funds and enables it.
import { type Connection, type Keypair, PublicKey, SystemProgram, type TransactionInstruction } from "@solana/web3.js";
import { usdcInvoiceAmount, type BitrefillInvoice } from "./bitrefill.ts";
import {
  ata,
  buildAndSign,
  createAtaIdempotentIx,
  memoIx,
  orderMemo,
  sendAndConfirm,
  TOKEN_PROGRAM_ID,
  tokenBalanceRaw,
  transferCheckedIx,
  USDC_MINT,
  walletRequirement,
} from "./onchain.ts";

export async function invoicePaymentInstructions(
  connection: Connection,
  from: PublicKey,
  invoice: Pick<BitrefillInvoice, "payment">,
  memo: string,
): Promise<{ instructions: TransactionInstruction[]; baseUnits: bigint; createsAccount: boolean; destination: PublicKey }> {
  const { address, baseUnits } = usdcInvoiceAmount(invoice.payment);
  const target = new PublicKey(address);
  const info = await connection.getAccountInfo(target, "confirmed");
  let destination: PublicKey;
  const instructions: TransactionInstruction[] = [];
  let createsAccount = false;
  if (info && info.owner.equals(TOKEN_PROGRAM_ID)) {
    // A token account: it must be a USDC account (mint at offset 0).
    if (info.data.length < 64 || !new PublicKey(info.data.subarray(0, 32)).equals(USDC_MINT)) {
      throw new Error("The invoice address is a token account for a different mint.");
    }
    destination = target;
  } else if (!info || info.owner.equals(SystemProgram.programId)) {
    destination = ata(target, USDC_MINT, TOKEN_PROGRAM_ID);
    createsAccount = !(await connection.getAccountInfo(destination, "confirmed"));
    instructions.push(createAtaIdempotentIx(from, destination, target, USDC_MINT, TOKEN_PROGRAM_ID));
  } else {
    throw new Error(`The invoice address is owned by ${info.owner.toBase58()}, not a wallet or a USDC account.`);
  }
  instructions.push(
    transferCheckedIx(ata(from, USDC_MINT, TOKEN_PROGRAM_ID), USDC_MINT, destination, from, baseUnits, 6, TOKEN_PROGRAM_ID),
    memoIx(memo),
  );
  return { instructions, baseUnits, createsAccount, destination };
}

export type InvoicePaymentDeps = {
  connection: Connection;
  slice: Keypair;
  /** Records the signature before broadcasting. */
  persist: (signature: string, lastValidBlockHeight: number) => Promise<void>;
  /** Extends the processing lock and takes a one-shot send claim; false means do not send. */
  beforeBroadcast: (signature: string) => Promise<boolean>;
  /** The most Slice will pay, in USDC base units: what the customer paid. */
  maxBaseUnits: bigint;
  /** The invoice this order created: the invoice paid must be that one. */
  expectedInvoiceId: string;
  log?: (line: string) => void;
};

/** Thrown after a payment was broadcast: its outcome must be checked, never refunded blindly. */
export class InvoicePaymentInFlight extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvoicePaymentInFlight";
  }
}

/**
 * Pays the invoice. Returns the signature once confirmed. Throws a plain Error when nothing was
 * sent (the order can be refunded), or InvoicePaymentInFlight when a payment was broadcast but
 * its outcome is not known yet (the order must wait, never be refunded straight away).
 */
export async function payInvoiceUsdc(invoice: BitrefillInvoice, orderId: string, deps: InvoicePaymentDeps): Promise<string> {
  // Checks that need no network come first.
  if (invoice.id !== deps.expectedInvoiceId) throw new Error("The invoice does not belong to this order.");
  const asked = usdcInvoiceAmount(invoice.payment).baseUnits;
  if (asked > deps.maxBaseUnits) {
    throw new Error(`The card costs ${Number(asked) / 1e6} USDC, more than the ${Number(deps.maxBaseUnits) / 1e6} USDC the customer paid.`);
  }
  const { instructions, baseUnits, createsAccount } = await invoicePaymentInstructions(
    deps.connection,
    deps.slice.publicKey,
    invoice,
    orderMemo("invoice", orderId),
  );
  const [usdc, sol, requirement] = await Promise.all([
    tokenBalanceRaw(deps.connection, ata(deps.slice.publicKey, USDC_MINT, TOKEN_PROGRAM_ID)),
    deps.connection.getBalance(deps.slice.publicKey, "confirmed"),
    walletRequirement(deps.connection, createsAccount ? [165] : []),
  ]);
  if (usdc < baseUnits) throw new Error("Slice's wallet does not hold enough USDC to pay for the card.");
  if (sol < requirement) throw new Error("Slice's wallet does not have enough SOL for the network fee.");
  const signed = await buildAndSign(deps.connection, deps.slice, instructions);
  if ("simulationError" in signed) throw new Error(`The invoice payment failed in simulation: ${signed.simulationError}`);
  await deps.persist(signed.signature, signed.lastValidBlockHeight);
  if (!(await deps.beforeBroadcast(signed.signature))) throw new InvoicePaymentInFlight("Another worker is paying this invoice.");
  try {
    const outcome = await sendAndConfirm(deps.connection, signed, deps.log);
    if (outcome.status === "confirmed") return signed.signature;
    if (outcome.status === "failed") throw new Error(`The invoice payment failed (${outcome.error ?? "rejected"}).`);
    throw new InvoicePaymentInFlight("The invoice payment did not confirm in time; its outcome will be checked.");
  } catch (e) {
    if (e instanceof InvoicePaymentInFlight || (e instanceof Error && /invoice payment failed/.test(e.message))) throw e;
    // Network or RPC trouble after broadcasting: the payment may still land.
    throw new InvoicePaymentInFlight(`The invoice payment outcome is unknown: ${e instanceof Error ? e.message : e}`);
  }
}
