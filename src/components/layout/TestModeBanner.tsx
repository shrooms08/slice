import { connection } from "next/server";
import { TEST_PRICE_USD } from "@/lib/payment";
import { formatMoney } from "@/lib/format";
import { isTestMode } from "@/lib/server/env";

// Reads TEST_MODE per request (not at build time), so the banner always matches what is charged.
export async function TestModeBanner() {
  await connection();
  if (!isTestMode()) return null;
  return (
    <div role="status" className="test-mode-banner border-b border-foreground/20 px-6 py-2 text-center text-sm font-semibold">
      TEST MODE · every card is charged {formatMoney(TEST_PRICE_USD, "USD", { cents: true })} of your token
    </div>
  );
}
