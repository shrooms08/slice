import "server-only";
import { Redis } from "@upstash/redis";
import { BoostLedger, boostConfigFrom } from "@/lib/orders/boost";
import { kvConfig } from "@/lib/server/env";

let ledger: BoostLedger | null = null;

/**
 * The launch boost ledger (Redis), with LAUNCH_POOL_USD and BOOST_CAP_USD_PER_WALLET read at
 * runtime (defaults 0.25 and 5).
 */
export function boostLedger(): BoostLedger {
  return (ledger ??= new BoostLedger(
    new Redis(kvConfig()),
    boostConfigFrom({ LAUNCH_POOL_USD: process.env.LAUNCH_POOL_USD, BOOST_CAP_USD_PER_WALLET: process.env.BOOST_CAP_USD_PER_WALLET }),
  ));
}
